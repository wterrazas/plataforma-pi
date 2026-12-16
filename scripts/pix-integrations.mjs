import { randomUUID } from 'node:crypto';
import { elasticClient } from './pix-elastic.mjs';

const snapshots = new Map();
const snapshotKey = (period,kind) => kind+'/'+period.start+'/'+period.end;
const statusCode = value => /^[1-5]\d{2}$/.test(String(value)) ? Number(value) : null;
const duration = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const elapsed = (from,to) => duration(Date.parse(to)-Date.parse(from));
const timeout = value => /time.?out|deadlineexceeded/i.test(value ?? '');
const collator = new Intl.Collator('pt-BR');
const waitBand = ms => ms < 60_000 ? 'Menos de 1 minuto' : ms < 300_000 ? '1 a menos de 5 minutos' :
  ms < 900_000 ? '5 a menos de 15 minutos' : '15 minutos ou mais';

function endpoint(raw) {
  const value = String(raw ?? '');
  if (!value.startsWith('/') && !/^https?:\/\//i.test(value)) return 'Destino não registrado';
  try {
    const parsed = new URL(value,'http://local.invalid');
    const pathname = parsed.pathname.replace(/(\/jdpi\/dict\/api\/v\d+\/)[^/]+(?=\/?$)/i,'$1{chave}');
    const path = pathname.split('/').map(part =>
      /^(?:\d+|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[ED]\d{22}[A-Z0-9]{9,12})$/i.test(part) ? '{id}' : part).join('/');
    return (parsed.hostname === 'local.invalid' ? '' : parsed.host) + path;
  } catch {
    return 'Destino não registrado';
  }
}

async function outbound(groups, period, connection) {
  const elastic = elasticClient({signal:AbortSignal.timeout(120_000),...connection});
  const calls = [];
  const windows = [...groups].map(async ([index,requests]) => {
    let page;
    try {
      if (requests.size > 65_536) throw Error('Limite de identificadores');
      page = await elastic('/'+index+'/_search?scroll=1m', {
        size:1000,sort:['_doc'],timeout:'20s',
        _source:['@timestamp','RequestId','messageTemplate','Uri','RequestPath','ElapsedMilliseconds','RequestMethod',
          'HttpMethod','StatusCode','Exception.Type','Context.Request.Method','Context.Request.Scheme',
          'Context.Request.Host','Context.Request.Path','Context.Response.StatusCode','Context.Response.ElapsedMilliseconds'],
        query:{bool:{filter:[
          {range:{'@timestamp':{gte:period.start,lt:period.end}}},
          {terms:{'RequestId.keyword':[...requests.keys()]}},
          {bool:{should:['HTTP Client','http client','Http Client'].map(value=>({prefix:{'messageTemplate.keyword':value}})),
            minimum_should_match:1}},
        ]}},
      });
      while (true) {
        if (page.timed_out || page._shards?.failed) throw Error('Consulta parcial');
        for (const {_source:log} of page.hits.hits) {
          const request = log.Context?.Request;
          const response = log.Context?.Response;
          const status = statusCode(response?.StatusCode ?? log.StatusCode);
          const ms = duration(response?.ElapsedMilliseconds ?? log.ElapsedMilliseconds);
          const timedOut = timeout(log.Exception?.Type) || timeout(log.messageTemplate);
          if (status === null && ms === null && !timedOut) continue;
          const linked = requests.get(log.RequestId);
          if (!linked) continue;
          const raw = log.Uri || (request?.Host ? (request.Scheme || 'https')+'://'+request.Host+(request.Path || '/') : log.RequestPath);
          calls.push({...linked, route:integrationName('Saída',request?.Method ?? log.RequestMethod ?? log.HttpMethod,raw),
            at:log['@timestamp'],status,ms,timedOut,missing:status === null});
        }
        if (page.hits.hits.length < 1000) break;
        page = await elastic('/_search/scroll',{scroll:'1m',scroll_id:page._scroll_id});
      }
    } finally {
      if (page?._scroll_id) await elastic('/_search/scroll',{scroll_id:[page._scroll_id]},'DELETE').catch(()=>{});
    }
  });
  const results = await Promise.allSettled(windows);
  return {calls,partial:results.some(result=>result.status==='rejected')};
}

function integrationName(direction,method,route) {
  return [direction, /^[A-Z]{3,10}$/.test(method ?? '') ? method : '',endpoint(route)].filter(Boolean).join(' · ');
}

function chart(title,description,unit = 'count') {
  const groups = new Map();
  return {title,description,unit,groups,add(label,evidence) {
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label).push(evidence);
  }};
}

export async function integrationReport(result,period,kind,connection,activity) {
  const isPayment = kind === 'pagamento';
  const isAsync = kind === 'secundario';
  const latency = chart('Tempo de resposta por integração','Compare a média e o P95 das chamadas com duração registrada.','ms');
  const codes = chart('Respostas HTTP por integração','Compare as famílias de status e abra um segmento para ver os códigos exatos.','http');
  const stages = isPayment ? chart('Repetição das consultas de situação','Veja quantas ordens tiveram uma ou mais consultas à JD ou ao autorizador.') :
    chart(isAsync ? 'Tempo entre etapas do canal secundário' : 'Tempo entre validação e crédito',
      'Compare a média e o P95 dos intervalos observados entre as etapas correlacionadas.','ms');
  const exceptions = isPayment ? chart('Falhas técnicas por integração','Localize respostas de erro, timeouts identificados e chamadas sem resposta observada.') :
    chart(isAsync ? 'Itens pendentes por etapa e espera' : 'Validações positivas sem crédito observado',
      'Localize a etapa e a faixa de espera. O tempo é medido até o fim do período consultado.');
  const groups = new Map();
  const inbound = new Map();
  const start = Date.parse(period.start);
  const end = Date.parse(period.end);
  for (const row of result.records) {
    for (const event of row.events) {
      if (!event.requestId) continue;
      const key = (event.indexPattern ?? event.service)+'#'+event.requestId;
      const at = Date.parse(event.startedAt);
      if (!inbound.has(key) && at >= start && at < end) {
        const status = statusCode(event.httpStatus);
        inbound.set(key,{id:row.id,requestId:event.documentId ? null : event.requestId,at:event.startedAt,
          route:integrationName(event.documentId ? 'Saída' : 'Entrada',event.method,event.url ?? event.service),
          status,ms:duration(event.loggedDurationMs),timedOut:timeout(event.diagnostic?.exception),
          missing:status === null && !(event.responseRecorded ?? false)});
      }
      if (!event.documentId && event.indexPattern && /^[\w.-]+\*?$/.test(event.indexPattern)) {
        if (!groups.has(event.indexPattern)) groups.set(event.indexPattern,new Map());
        if (!groups.get(event.indexPattern).has(event.requestId)) {
          groups.get(event.indexPattern).set(event.requestId,{id:row.id,requestId:event.requestId});
        }
      }
    }
    const operation = {id:row.id,at:row.initiatedAt ?? row.startedAt,batch:row.batchId,batchSize:row.batchSize};
    if (isPayment) {
      for (const [stage,label] of [[3,'JD'],[4,'Autorizador']]) {
        const requests = new Set(row.events.filter(event=>event.stage===stage).map(event=>event.requestId).filter(Boolean));
        if (requests.size) stages.add(label+' · '+(requests.size>=4 ? '4 ou mais' : requests.size)+' '+(requests.size===1 ? 'consulta' : 'consultas'),
          {...operation,attempts:requests.size});
      }
      continue;
    }
    const validated = String(row.validationResult) === '1';
    const type = row.type === 'devolucao' ? 'Devolução recebida' : 'Crédito Pix';
    const measure = (label,from,to) => {
      const ms = elapsed(from,to);
      if (ms !== null) stages.add(label,{...operation,ms});
    };
    if (isAsync) {
      measure('Entrada → notificação aceita pela JD', row.initiatedAt,row.notificationAt);
      measure('Notificação aceita → registro de crédito',row.notificationAt,row.creditedAt);
    } else if (validated) {
      measure(type,row.validatedAt,row.creditedAt);
    }
    if (isAsync && row.status === 'Validação negativa') exceptions.add('Validação negativa',operation);
    if (row.creditedAt || row.status === 'Validação negativa' || !row.initiatedAt || (!isAsync && !validated)) continue;
    const waitingFrom = row.notificationAt ?? row.initiatedAt;
    const wait = end-Date.parse(waitingFrom);
    const band = wait >= 0 ? waitBand(wait) : 'Confirmação em janela complementar';
    const label = isAsync ? row.notificationAt ? 'Notificada sem crédito' : 'Sem notificação aceita' :
      row.status === 'Aguardando confirmação' ? 'Aguardando confirmação' : type;
    exceptions.add(label+' · '+band,{...operation,ms:wait >= 0 ? wait : null});
  }
  activity('Consultando chamadas HTTP no Elasticsearch');
  const outgoing = await outbound(groups,period,connection);
  activity('Calculando indicadores das integrações');
  for (const call of [...inbound.values(),...outgoing.calls]) {
    if (call.ms !== null) latency.add(call.route,call);
    codes.add(call.route,call);
    if (!isPayment) continue;
    if (call.status >= 400) exceptions.add(call.route+' · HTTP '+call.status,call);
    if (call.timedOut) exceptions.add(call.route+' · Timeout',call);
    if (call.missing) exceptions.add(call.route+' · Sem resposta observada',call);
  }
  const details = new Map();
  const step = Math.max(1,Math.ceil((end-start)/60_000/30))*60_000;
  const windows = Array.from({length:Math.ceil((end-start)/step)},(_,i)=>({
    start:new Date(start+i*step).toISOString(),end:new Date(Math.min(end,start+(i+1)*step)).toISOString(),
  }));
  function series(id,entries,measureLatency) {
    const buckets = windows.map(()=>[]);
    for (const entry of entries) {
      const bucket = buckets[Math.floor((Date.parse(entry.at)-start)/step)];
      if (bucket) bucket.push(entry);
    }
    return buckets.map((bucket,i)=>{
      const pointId = id+'-t'+i;
      if (bucket.length) details.set(pointId,bucket);
      if (!measureLatency) return {id:pointId,count:bucket.length};
      const times = bucket.map(entry=>entry.ms).sort((a,b)=>a-b);
      return {id:pointId,count:times.length,mean:times.length ? times.reduce((sum,ms)=>sum+ms,0)/times.length : null,
        p95:times.length ? times[Math.ceil(times.length*.95)-1] : null};
    });
  }
  const panels = [latency,codes,stages,exceptions].map(({title,description,unit,groups},index) => {
    const rows = [...groups].map(([label,entries],position) => {
      const id = index+'-'+position;
      details.set(id,entries);
      if (unit === 'http') {
        const families = new Map();
        for (const entry of entries) {
          const family = entry.status === null ? 'Sem código' : Math.floor(entry.status/100)+'xx';
          if (!families.has(family)) families.set(family,[]);
          families.get(family).push(entry);
        }
        return {id,label,count:entries.length,...(isPayment && {points:series(id,entries,false)}),
          segments:[...families].sort(([a],[b])=>collator.compare(a,b)).map(([family,sample],offset)=>{
          const key = id+'-'+offset;
          details.set(key,sample);
          return {id:key,label:family,count:sample.length,...(isPayment && {points:series(key,sample,false)})};
        })};
      }
      const times = entries.map(entry=>entry.ms).filter(ms=>ms != null).sort((a,b)=>a-b);
      const batches = isAsync && index === 3 ? new Set(entries.map(entry=>entry.batch).filter(Boolean)).size : undefined;
      return {id,label,count:entries.length,batches,...(isPayment && index===0 && {points:series(id,entries,true)}),...(unit === 'ms' && {
        mean:times.reduce((total,ms)=>total+ms,0)/times.length,p95:times[Math.ceil(times.length*.95)-1],
      })};
    }).sort((a,b)=>(b.p95??b.count)-(a.p95??a.count) || collator.compare(a.label,b.label));
    return {title,description,unit,rows};
  });
  return {panels,details,windows,issues:[...result.issues],outboundPartial:outgoing.partial};
}

export async function integrationResponse(result,period,kind,connection) {
  if (!result.integrationJob) {
    const job = {activity:'Preparando metadados das chamadas'};
    job.promise = integrationReport(result,period,kind,connection,value=>{job.activity=value;}).catch(error=>{
      delete result.integrationJob;
      throw error;
    });
    result.integrationJob = job;
  }
  const report = await result.integrationJob.promise;
  const {details,...publicReport} = report;
  const token = result.integrationJob.token ??= randomUUID();
  if (!snapshots.has(token)) {
    if (snapshots.size >= 6) snapshots.delete(snapshots.keys().next().value);
    snapshots.set(token,{details,key:snapshotKey(period,kind),expires:Date.now()+15*60_000});
  }
  return {...publicReport,snapshot:token};
}

export function integrationDetails(period,kind,params) {
  const snapshot = snapshots.get(params.get('snapshot'));
  if (!snapshot || snapshot.key!==snapshotKey(period,kind) || snapshot.expires<=Date.now()) return null;
  const entries = snapshot.details.get(params.get('grupo'));
  if (!entries) return null;
  const page = Math.max(0,Number.parseInt(params.get('pagina') ?? '',10)||0);
  const statuses = {};
  for (const entry of entries) {
    if (!entry.route) continue;
    const code = entry.status ?? 'Sem código';
    statuses[code] = (statuses[code] ?? 0)+1;
  }
  return {entries:entries.slice(page*100,page*100+100),total:entries.length,statuses};
}
