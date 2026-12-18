import { randomUUID, timingSafeEqual } from 'node:crypto';
import { elasticClient } from './pix-elastic.mjs';

export const sources = {
  pagamento:['pix-chave-enderecamento*','pix-iniciacao*','pix-pagamento-instantaneo*','pix-autorizador*'],
  principal:['pix-validacao-api*','pix-registra*'],
  secundario:['pix-validacao-api*','pix-validacao-robo*','pix-registra*'],
};
const fields = ['@timestamp','RequestId','TraceId','traceparent','RequestPath','SourceContext','Uri','Method','HttpMethod',
  'RequestMethod','StatusCode','ElapsedMilliseconds','Duration','EventId.Id','messageTemplate','level','ExceptionDetail.Type',
  'Exception.Type','Body','Context.Request.Method','Context.Request.Scheme','Context.Request.Host','Context.Request.Path',
  'Context.Request.Body','Context.Request.BodyString','Context.Response.StatusCode','Context.Response.ElapsedMilliseconds',
  'Context.Response.Body','Context.Response.BodyString'];
const iso = value => new Date(value).toISOString();
const secret = /^(authorization|proxy.authorization|cookie|set.cookie|password|senha|token|access.token|refresh.token|client.secret|api.key|chaveautenticacao)$/i;

function cleanBody(value, authentication) {
  if (value == null) return value;
  const hide = key => secret.test(key) || (authentication && /^chave$/i.test(key));
  if (typeof value === 'object') return JSON.stringify(value,(key,item)=>hide(key)?'[Oculto]':item);
  if (typeof value !== 'string') return value;
  try {
    return JSON.stringify(JSON.parse(value),(key,item)=>hide(key)?'[Oculto]':item);
  } catch {
    if (authentication) return '[Oculto]';
    return value.replace(/(<(?:[\w.-]+:)?([\w.-]+)(?:\s[^>]*)?>)[\s\S]*?(<\/\s*(?:[\w.-]+:)?\2\s*>)/gi,
      (whole,open,name,close)=>hide(name)?open+'[Oculto]'+close:whole.replace(
        /(<(?:[\w.-]+:)?(authorization|password|senha|token|accessToken|refreshToken|clientSecret|apiKey)\b[^>]*>)[\s\S]*?(<\/[^>]+>)/gi,'$1[Oculto]$3'));
  }
}

function prepareLog(hit) {
  const source = structuredClone(hit._source);
  const request = source.Context?.Request;
  const response = source.Context?.Response;
  const authentication = /autenticar|\/oauth(?:\/|$)|\/token(?:[/?]|$)/i.test([source.Uri,source.RequestPath,request?.Path].join(' '));
  if (source.Uri) source.Uri = source.Uri.replace(/^(https?:\/\/)[^/]*@/i,'$1').split(/[?#]/)[0];
  for (const object of [source,request,response]) {
    if (!object) continue;
    for (const key of ['Body','BodyString']) if (key in object) object[key] = cleanBody(object[key],authentication);
  }
  const body = {
    root:source.Body,request:request?.Body,requestString:request?.BodyString,
    response:response?.Body,responseString:response?.BodyString,
  };
  delete source.Body;
  for (const object of [request,response]) if (object) { delete object.Body; delete object.BodyString; }
  return {index:hit._index,id:hit._id,at:source['@timestamp'],source,body};
}

export function uncovered(start,end,coverage) {
  const gaps = [];
  let cursor = start;
  for (const span of [...coverage].sort((a,b)=>a.start-b.start)) {
    if (span.end <= cursor || span.start >= end) continue;
    if (cursor < span.start) gaps.push({start:cursor,end:span.start});
    cursor = Math.max(cursor,span.end);
  }
  if (cursor < end) gaps.push({start:cursor,end});
  return gaps;
}

export function coverageMetrics(flow,history,asOf,spans) {
  const day = 86_400_000;
  const historyStart = Date.parse(history);
  const recentStart = Math.min(asOf,Math.max(asOf-day,Number.isFinite(historyStart)?historyStart:asOf-day));
  const historyEnd = recentStart;
  function measure(start,end) {
    if (!Number.isFinite(start) || start>=end) return null;
    const missing = sources[flow].flatMap(source=>uncovered(start,end,spans
      .filter(span=>span.fonte===source)
      .map(span=>({start:Date.parse(span.inicio),end:Date.parse(span.fim)}))));
    const covered = uncovered(start,end,missing).reduce((total,span)=>total+span.end-span.start,0);
    return {totalMs:end-start,coveredMs:covered};
  }
  return {history:measure(historyStart,historyEnd),recent:measure(recentStart,asOf)};
}

async function scan(elastic,path,body,limit,consume) {
  let page = await elastic(path,body);
  let count = 0;
  try {
    for (;;) {
      if (page.timed_out || page._shards?.failed) throw Error('Fonte retornou uma leitura parcial.');
      const hits = page.hits.hits;
      if (count+hits.length > limit) throw Error('Limite de documentos da janela atingido.');
      if (hits.length) await consume(hits);
      count += hits.length;
      if (!page._scroll_id || hits.length < body.size) break;
      page = await elastic('/_search/scroll',{scroll:'1m',scroll_id:page._scroll_id});
    }
    return count;
  } finally {
    if (page._scroll_id) await elastic('/_search/scroll',{scroll_id:[page._scroll_id]},'DELETE').catch(()=>{});
  }
}

function sameToken(expected,actual) {
  if (!expected || !actual) return false;
  const a = Buffer.from(expected), b = Buffer.from(actual);
  return a.length===b.length && timingSafeEqual(a,b);
}

export function createArchive({store, env, now = Date.now, fetcher = fetch}) {
  const preview = Object.keys(sources).map(codigo=>({codigo,habilitado:false,intervalo_consulta_segundos:120,janela_consulta_minutos:15}));
  const limit = Number(env.PIX_INGEST_MAX_DOCUMENTS || 100_000);
  if (!Number.isSafeInteger(limit) || limit<1) throw Error('PIX_INGEST_MAX_DOCUMENTS inválido.');

  async function collect(flow,source,start,end,mode,token) {
    if (!await store.enabled(flow,token)) return;
    const elastic=elasticClient({base:env.PIX_ELASTIC_URL,credentials:env.PIX_ELASTIC_AUTH,
      signal:AbortSignal.timeout(240_000),fetcher});
    const run = await store.begin(flow,source,iso(start),iso(end),mode,token);
    let read = 0, inserted = 0;
    try {
      await scan(elastic,'/'+source+'/_search?scroll=1m&allow_no_indices=false',{
        size:1000,sort:['_doc'],timeout:'20s',_source:fields,
        query:{range:{'@timestamp':{gte:iso(start),lt:iso(end)}}},
      },limit,async hits=>{
        inserted += await store.write(flow,token,hits.map(prepareLog),run);
        read += hits.length;
      });
      await store.finish(flow,token,run,'concluida',read,inserted,null);
    } catch (error) {
      const limited=/^Limite de documentos/.test(error.message);
      await store.finish(flow,token,run,read?'parcial':'falha',read,inserted,
        limited?error.message:'Falha ao ler ou persistir a janela.');
      if (limited && end-start>60_000) {
        const middle=Math.floor((start+end)/2);
        await collect(flow,source,start,middle,mode,token);
        await collect(flow,source,middle,end,mode,token);
      }
    }
  }

  async function tick() {
    if (!store || !env.PIX_ELASTIC_URL || !env.PIX_ELASTIC_AUTH) return;
    const failures = [];
    for (const flow of await store.controls()) {
      const token = randomUUID();
      const end = now();
      if (!flow.habilitado || !await store.claim(flow.codigo,token)) continue;
      try {
        const start = end-flow.janela_consulta_minutos*60_000;
        for (const source of sources[flow.codigo]) {
          if (!await store.enabled(flow.codigo,token)) break;
          await collect(flow.codigo,source,start,end,'continua',token);
          if (flow.historico_desde && await store.enabled(flow.codigo,token)) {
            const since = Date.parse(flow.historico_desde);
            const [gap] = uncovered(since,start,await store.coverage(flow.codigo,source,iso(since),iso(start)));
            if (gap && gap.start < gap.end) await collect(flow.codigo,source,gap.start,Math.min(gap.end,gap.start+900_000),'historica',token);
          }
        }
      } catch (error) {
        failures.push(error);
      } finally {
        await store.release(flow.codigo,token,iso(end+flow.intervalo_consulta_segundos*1000))
          .catch(error=>failures.push(error));
      }
    }
    if (failures.length) throw new AggregateError(failures,'Falha no ciclo de ingestão.');
  }

  async function handle(req,res,path,send) {
    try {
      const match = /^\/api\/pix\/ingestao(?:\/(pagamento|principal|secundario)\/(retomar|pausar))?$/.exec(path);
      if (!match) return send(res,404,{error:'Rota indisponível.'});
      const [,flow,action] = match;
      if (!action && req.method==='GET') {
        if (!store) return send(res,200,{mode:'demo',flows:preview,runs:[]});
        const [flows,runs,spans]=await Promise.all([store.controls(),store.recent(),store.coverageSpans()]);
        const asOf=now();
        return send(res,200,{mode:'sql',flows:flows.map(item=>({
          ...item,coverage:coverageMetrics(item.codigo,item.historico_desde,asOf,spans.filter(span=>span.codigo===item.codigo)),
        })),runs});
      }
      if (!action || req.method!=='POST') return send(res,405,{error:'Método indisponível.'});
      if (!store) return send(res,409,{error:'Configure o SQL Server para controlar a coleta real.'});
      if (!sameToken(env.PIX_INGEST_CONTROL_TOKEN,req.headers.authorization?.replace(/^Bearer /,''))) {
        return send(res,403,{error:'Chave de controle inválida.'});
      }
      if (action==='retomar' && (!env.PIX_ELASTIC_URL || !env.PIX_ELASTIC_AUTH)) {
        return send(res,409,{error:'Configure o Elasticsearch para retomar a coleta.'});
      }
      const params = new URL(req.url,'http://localhost').searchParams;
      const from = params.get('desde');
      if (from && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(from) ||
          !Number.isFinite(Date.parse(from)) || Date.parse(from)>=now())) return send(res,400,{error:'Início histórico inválido.'});
      await store.toggle(flow,action==='retomar',from);
      return send(res,200,{ok:true});
    } catch {
      return send(res,503,{error:'Não foi possível acessar o controle de ingestão.'});
    }
  }
  return {tick,handle};
}
