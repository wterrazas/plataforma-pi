import { randomUUID } from 'node:crypto';
import { uncovered } from './pix-archive.mjs';

const iso = value => new Date(value).toISOString();
const jsonResponse = data => Response.json(data);
const list = value => Array.isArray(value) ? value : value ? [value] : [];

export function compileFilters(filter,params) {
  function bind(value) {
    const key='v'+Object.keys(params).length;
    params[key]=String(value);
    return '@'+key;
  }
  function field(name) {
    if (name==='@timestamp') return 'l.evento_em';
    if (name==='RequestId.keyword') return 'l.request_id';
    if (name==='StatusCode') return "TRY_CONVERT(int,JSON_VALUE(l.metadados_json,'$.StatusCode'))";
    if (name==='Body') return 'b.root';
    const parts=name.replace(/\.keyword$/,'').split('.');
    if (!parts.every(part=>/^[a-zA-Z][a-zA-Z0-9]*$/.test(part))) throw Error('Campo de busca não suportado.');
    return "JSON_VALUE(l.metadados_json,'$."+parts.join('.')+"') COLLATE Latin1_General_100_BIN2";
  }
  function predicate(node) {
    if (!node || typeof node!=='object') throw Error('Filtro não suportado.');
    if (node.bool) {
      const {filter,must,must_not,should,minimum_should_match}=node.bool;
      const required=[...list(filter),...list(must)].map(predicate);
      for (const item of list(must_not)) required.push('NOT ('+predicate(item)+')');
      if (list(should).length && (minimum_should_match ?? (required.length?0:1))) {
        if (minimum_should_match>1) throw Error('Filtro de alternativas não suportado.');
        required.push('('+list(should).map(predicate).join(' OR ')+')');
      }
      return '('+(required.join(' AND ') || '1=1')+')';
    }
    if (node.exists) return field(node.exists.field)+' IS NOT NULL';
    for (const operation of ['term','terms','prefix','range']) {
      if (!node[operation]) continue;
      const [[name,value]]=Object.entries(node[operation]);
      const expression=field(name);
      if (operation==='range') return '('+Object.entries(value).map(([operator,bound])=>{
        const comparison={gte:'>=',gt:'>',lte:'<=',lt:'<'}[operator];
        if (!comparison) throw Error('Limite não suportado.');
        const parameter=bind(bound);
        return expression+comparison+(name==='@timestamp'?'CONVERT(datetime2(3),'+parameter+',127)':'CONVERT(int,'+parameter+')');
      }).join(' AND ')+')';
      if (operation==='prefix') {
        const text=typeof value==='object'?value.value:value;
        const parameter=bind(text);
        return 'CASE WHEN LEFT('+expression+',LEN('+parameter+'))='+parameter+' THEN 1 ELSE 0 END=1';
      }
      const parameter=bind(JSON.stringify(operation==='terms'?value:[value]));
      const values='OPENJSON('+parameter+')';
      return name==='Body'
        ? 'EXISTS(SELECT 1 FROM '+values+' p WHERE CHARINDEX(LOWER(p.value),LOWER(b.root))>0)'
        : 'EXISTS(SELECT 1 FROM '+values+' p WHERE p.value COLLATE Latin1_General_100_BIN2='+expression+')';
    }
    throw Error('Filtro não suportado.');
  }
  return predicate(filter);
}

function hydrate(row) {
  const source=JSON.parse(row.meta);
  if (row.body) {
    const body=JSON.parse(row.body);
    if (body.root!==undefined) source.Body=body.root;
    const request=source.Context?.Request;
    const response=source.Context?.Response;
    if (request && body.request!==undefined) request.Body=body.request;
    if (request && body.requestString!==undefined) request.BodyString=body.requestString;
    if (response && body.response!==undefined) response.Body=body.response;
    if (response && body.responseString!==undefined) response.BodyString=body.responseString;
  }
  return {_id:row.doc,_index:row.indice,_source:source};
}

export function hybridFetch(store,flow,env,fetcher=fetch) {
  if (!store) return fetcher;
  const scrolls=new Map();
  const maximum=Number(env.PIX_MAX_LOG_DOCUMENTS || 750_000);
  function page(id,entry) {
    const hits=entry.hits.slice(entry.offset,entry.offset+entry.size);
    entry.offset+=hits.length;
    if (entry.offset>=entry.hits.length) scrolls.delete(id);
    return jsonResponse({_scroll_id:id,_shards:{failed:entry.partial?1:0},hits:{total:{value:entry.hits.length},hits}});
  }
  return async (url,options)=>{
    const target=new URL(url);
    const body=JSON.parse(options.body);
    if (target.pathname.endsWith('/_search/scroll')) {
      const id=Array.isArray(body.scroll_id)?body.scroll_id[0]:body.scroll_id;
      if (!scrolls.has(id)) return id?.startsWith('sql-') ? jsonResponse({hits:{hits:[]}}) : fetcher(url,options);
      if (options.method==='DELETE') { scrolls.delete(id);return jsonResponse({succeeded:true}); }
      return page(id,scrolls.get(id));
    }
    const match=/\/([\w.-]+\*)\/_search$/.exec(target.pathname);
    const range=body.query?.bool?.filter?.find(item=>item.range?.['@timestamp'])?.range?.['@timestamp'];
    if (!match || !range?.gte || !range?.lt) return fetcher(url,options);
    const source=match[1];
    const start=Date.parse(range.gte), end=Date.parse(range.lt);
    let coverage;
    try { coverage=await store.coverage(flow,source,range.gte,range.lt); }
    catch { return fetcher(url,options); }
    if (!coverage.length) return fetcher(url,options);
    // A consulta de metadados do pagamento tem um caminho equivalente por eventos.
    if (body.aggs) return jsonResponse({hits:{total:{value:0},hits:[]}});
    const gaps=uncovered(start,end,coverage);
    const spans=uncovered(start,end,gaps);
    const hits=new Map();
    const needsPayload=JSON.stringify(body.query).includes('"Body"') ||
      (body._source ?? []).some(field=>/\.Body(?:String)?$|^Body$/.test(field));
    let partial=false;
    const add=hit=>{
      if (hits.size>=maximum) { partial=true; return; }
      hits.set(hit._index+'\0'+hit._id,hit);
    };
    for (const span of spans) {
      const params={cluster:env.PIX_ELASTIC_CLUSTER_ID || 'pix-elasticsearch',index:source.slice(0,-1),
        start:iso(span.start),end:iso(span.end),limit:String(maximum-hits.size+1)};
      const where=compileFilters(body.query,params);
      const rows=await store.query(`SELECT TOP (CONVERT(int,@limit))
        l.documento_id AS doc,f.indice,l.metadados_json AS meta,${needsPayload?'p.request_body':'NULL'} AS body
        FROM plataforma_pi.log_evento l JOIN plataforma_pi.fonte_indice f ON f.id=l.fonte_indice_id
        ${needsPayload?`LEFT JOIN plataforma_pi.log_payload p ON p.log_id=l.id AND p.expira_em>SYSUTCDATETIME()
        OUTER APPLY OPENJSON(p.request_body) WITH([root] nvarchar(max)) b`:''}
        WHERE f.cluster_id=@cluster AND LEFT(f.indice,LEN(@index))=@index
        AND l.evento_em>=CONVERT(datetime2(3),@start,127) AND l.evento_em<CONVERT(datetime2(3),@end,127)
        AND ${where} ORDER BY l.evento_em,l.id`,params);
      for (const row of rows) add(hydrate(row));
    }
    for (const gap of gaps) {
      if (partial) break;
      const search=structuredClone(body);
      search.query.bool.filter.find(item=>item.range?.['@timestamp']).range['@timestamp']={gte:iso(gap.start),lt:iso(gap.end)};
      target.searchParams.set('scroll','1m');
      let remote=await fetcher(target.href,{...options,body:JSON.stringify(search)}).then(async response=>{
        if (!response.ok) throw Error('Consulta parcial no Elasticsearch.');
        return response.json();
      }).catch(()=>null);
      if (!remote) { partial=true;break; }
      const scrollUrl=new URL('/_search/scroll',target).href;
      try {
        for (;;) {
          if (remote.timed_out || remote._shards?.failed) partial=true;
          for (const hit of remote.hits.hits) add(hit);
          if (partial || !remote._scroll_id || remote.hits.hits.length<search.size) break;
          const response=await fetcher(scrollUrl,{...options,body:JSON.stringify({scroll:'1m',scroll_id:remote._scroll_id})});
          if (!response.ok) { partial=true;break; }
          remote=await response.json();
        }
      } finally {
        if (remote._scroll_id) await fetcher(scrollUrl,{...options,method:'DELETE',
          body:JSON.stringify({scroll_id:[remote._scroll_id]}),signal:AbortSignal.timeout(3000)}).catch(()=>{});
      }
    }
    const id='sql-'+randomUUID();
    const entry={hits:[...hits.values()],size:body.size,offset:0,partial};
    scrolls.set(id,entry);
    setTimeout(()=>scrolls.delete(id),120_000).unref();
    return page(id,entry);
  };
}
