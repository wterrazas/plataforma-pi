import { elasticClient, readHttpClientLogs } from './pix-elastic.mjs';
import { confirmationWindow, periodFrom, previousPeriod } from './pix-period.mjs';

const validationIndex = 'pix-validacao-api*';
const robotIndex = 'pix-validacao-robo*';
const creditIndex = 'pix-registra*';
const validationPath = '/validacao-api/v1/credito/validar';
const creditPath = '/registra-credito-api/v1/credito/credito';
const returnPath = '/registra-credito-api/v1/credito/devolucao';
const robotPath = '/spi-api/jdpi/spi/api/v2/credito-pagamento/validacao';
const requestTemplates = ['RequestBody: {Body}', 'RequestBody: {Body}{Status}'];
const responseTemplate = 'ResponseBody: {Body}';
const bodies = [...requestTemplates, responseTemplate];
const templates = [...bodies, '{HttpResponseLog:l}', '{HttpLog:l}', '{HttpRequestLog:l}',
  'Duration: {Duration}ms', 'Request finished {Protocol} {Method} {Scheme}://{Host}{PathBase}{Path}{QueryString} - {StatusCode} {ContentLength} {ContentType} {ElapsedMilliseconds}ms'];
const terms = (field, values) => ({terms:{[field]:values}});
const endpoint = (...paths) => terms('RequestPath.keyword', paths.flatMap(path => [path,path+'/']));
const iso = value => new Date(value).toISOString();
const minutes = 60_000;
const stagesPerQuery = 5;

function json(value) {
  if (value && typeof value === 'object') return value;
  try { return JSON.parse(value ?? 'null'); } catch { return null; }
}

function ispb(value) {
  const text = String(value ?? '');
  return /^\d{1,8}$/.test(text) ? text.padStart(8,'0') : '';
}

function party(value) {
  if (!value) return undefined;
  return {nome:value.nome,documentoFiscal:value.cpfCnpj,tipoPessoa:value.tpPessoa,
    nomeISPB:value.nomeISPB,ispb:ispb(value.ispb),numeroAgencia:value.nrAgencia,
    tipoConta:value.tpConta,numeroConta:value.nrConta};
}

function normalizedId(value) {
  return typeof value === 'string' && /^[a-z\d]{20,40}$/i.test(value) ? value.toUpperCase() : '';
}

const privateKey = /token|authorization|senha|password|secret|cookie|api.?key|credential/i;
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,privateKey.test(key) ? '[oculto]' : redact(item)]));
  }
  return value;
}
function safeBody(value) {
  if (value == null) return undefined;
  const body = json(value);
  if (body !== null) return JSON.stringify(redact(body));
  if (typeof value !== 'string') return undefined;
  return value.replace(/(<([\w:.-]*(?:token|authorization|senha|password|secret|cookie|credential)[\w:.-]*)(?:\s[^>]*)?>)[\s\S]*?(<\/\2>)/gi,'$1[oculto]$3')
    .replace(/\b(Bearer|Basic)\s+[\w.+/=:-]+/gi,'$1 [oculto]');
}
function safeUrl(value) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    url.username = '';
    url.password = '';
    for (const key of url.searchParams.keys()) if (privateKey.test(key)) url.searchParams.set(key,'[oculto]');
    return url.href;
  } catch { return value.split('?')[0]; }
}

export async function queryReceiving({channel, period, lookbackMinutes, limit = 750000, observedAt, onProgress = () => {}, ...connection}) {
  const elastic = elasticClient(connection);
  const begin = Date.parse(period.start);
  const end = Date.parse(period.end);
  const from = begin - lookbackMinutes * minutes;
  const confirmation = confirmationWindow(period.end,channel === 'principal' ? observedAt : null);
  const range = {range:{'@timestamp':{gte:iso(from),lt:confirmation.end}}};
  const issues = new Set();
  let examined = 0;
  let successes = 0;

  async function scan(index, filters, fields, receive) {
    let cursor;
    try {
      let page = await elastic('/'+index+'/_search?scroll=2m&allow_no_indices=false', {
        size:2000,sort:['_doc'],track_total_hits:true,timeout:'20s',_source:fields,
        query:{bool:{filter:[range,...filters]}},
      });
      cursor = page._scroll_id;
      successes++;
      const total = page.hits.total.value;
      let seen = 0;
      for (;;) {
        if (page.timed_out || page._shards?.failed) issues.add('fonte-parcial');
        for (const hit of page.hits.hits) {
          if (examined >= limit) {
            issues.add('limite-de-processamento');
            return;
          }
          examined++; seen++; receive(hit);
        }
        if (seen >= total || !page.hits.hits.length) break;
        if (examined >= limit) { issues.add('limite-de-processamento'); break; }
        page = await elastic('/_search/scroll',{scroll:'2m',scroll_id:cursor});
        cursor = page._scroll_id ?? cursor;
      }
      if (seen < total && examined < limit) issues.add('fonte-parcial');
    } catch (error) {
      if (connection.signal.aborted) throw error;
      issues.add('fonte-parcial');
    } finally {
      if (cursor) await elastic('/_search/scroll',{scroll_id:[cursor]},'DELETE').catch(()=>{});
    }
  }

  const sourceFields = ['@timestamp','RequestId','RequestPath','messageTemplate','Body','Method','StatusCode',
    'Duration','ElapsedMilliseconds','level','TraceId'];
  function collect(groups, index, hit) {
    const doc = hit._source;
    const time = Date.parse(doc['@timestamp']);
    if (!doc.RequestId || !Number.isFinite(time)) return;
    const key = doc.RequestId+'#'+doc.RequestPath?.replace(/\/$/,'');
    const row = groups.get(key) ?? {requestId:doc.RequestId,service:doc.RequestPath?.replace(/\/$/,''),indexPattern:index,
      indices:new Set(),first:Infinity,last:-Infinity,diagnostic:{warnings:0,errors:0}};
    groups.set(key,row);
    row.indices.add(hit._index);
    row.first = Math.min(row.first,time);
    row.last = Math.max(row.last,time);
    const template = doc.messageTemplate;
    if (requestTemplates.includes(template) && time >= (row.requestAt ?? -Infinity)) {
      row.request = doc.Body; row.requestAt = time;
    }
    if (template === responseTemplate && time >= (row.responseAt ?? -Infinity)) {
      row.response = doc.Body; row.responseAt = time;
    }
    if (Number.isInteger(doc.StatusCode) && time >= (row.httpAt ?? -Infinity)) {
      row.httpStatus = doc.StatusCode; row.httpAt = time;
    }
    if (doc.Method) row.method = doc.Method;
    const duration = doc.Duration ?? doc.ElapsedMilliseconds;
    if (Number.isFinite(duration)) row.loggedDurationMs = duration;
    if (doc.TraceId) row.traceId = doc.TraceId;
    if (doc.level === 'Error' || doc.level === 'Fatal') row.diagnostic.errors++;
    if (doc.level === 'Warning') row.diagnostic.warnings++;
  }
  const selectedLogs = {bool:{should:[terms('messageTemplate.keyword',templates),terms('level.keyword',['Warning','Error','Fatal'])],minimum_should_match:1}};
  const validations = new Map(), credits = new Map(), robots = [];
  const operations = new Map();
  function add(rawId, rawOriginal, type, body, validation, batchSize = 0) {
    const id = normalizedId(rawId), original = normalizedId(rawOriginal);
    if (!id || (type === 'devolucao' && !original)) return;
    const row = operations.get(id) ?? {id,original,endToEnd:rawId,originalEndToEnd:rawOriginal,type,validations:[],robots:[],credits:[],batchSize};
    if (row.original !== original || row.type !== type) return;
    operations.set(id,row);
    row.validations.push(validation);
    row.batchSize = Math.max(batchSize,row.batchSize);
    row.body = body;
  }

  onProgress(0,'Consultando validações de conta');
  await scan(validationIndex,[endpoint(channel === 'principal' ? validationPath : validationPath+'/async'),selectedLogs],
    sourceFields,hit=>collect(validations,validationIndex,hit));
  for (const row of validations.values()) {
    const body = json(row.request);
    if (!body) continue;
    const response = json(row.response);
    if (channel === 'principal') {
      const refund = body.creditoDevolucao;
      add(refund?.endToEndIdDevolucao ?? body.creditoOrdemPagamento?.endToEndId,
        refund?.endToEndIdOriginal,refund ? 'devolucao' : 'credito',body,
        {...row,result:response?.resultado,reason:response?.motivo});
    } else {
      const items = Array.isArray(body.creditos) ? body.creditos : [];
      for (const item of items) add(item.creditoOrdemPagamento?.endToEndId,'','credito',item,
        {...row,validationId:response?.idValidacaoSgct},items.length);
    }
  }

  if (channel === 'secundario') {
    onProgress(1,'Consultando notificações do robô à JD');
    await scan(robotIndex,[{prefix:{'messageTemplate.keyword':'HTTP Client'}},terms('Context.Request.Path.keyword',[robotPath])],
      ['@timestamp','Context.Request.Scheme','Context.Request.Host','Context.Request.Path','Context.Request.QueryString',
        'Context.Request.Method','Context.Request.Body','Context.Request.BodyString','Context.Response.StatusCode',
        'Context.Response.ElapsedMilliseconds','Context.Response.Body','Context.Response.BodyString','Uri'], (hit) => {
        const doc = hit._source;
        const req = doc.Context?.Request, res = doc.Context?.Response;
        const body = json(req?.BodyString ?? req?.Body);
        const id = normalizedId(body?.endToEndId);
        const validationId = body?.idValidacaoSgct == null ? '' : String(body.idValidacaoSgct);
        const last = Date.parse(doc['@timestamp']);
        if (!id || !validationId || !Number.isFinite(last)) return;
        const elapsed = Number.isFinite(res?.ElapsedMilliseconds) ? Math.max(0,res.ElapsedMilliseconds) : 0;
        robots.push({id,endToEnd:body.endToEndId,validationId,documentId:hit._id,requestId:hit._id,service:robotPath,indexPattern:robotIndex,
          indices:new Set([hit._index]),first:last-elapsed,last,httpStatus:res?.StatusCode,method:req?.Method,
          loggedDurationMs:Number.isFinite(res?.ElapsedMilliseconds) && res.ElapsedMilliseconds>=0 ? res.ElapsedMilliseconds : undefined,
          result:body.resultado,reason:body.motivo,reasonDetail:body.motivoComplemento,validationTime:body.dtHrValidacao,
          request:req?.BodyString ?? req?.Body,response:res?.BodyString ?? res?.Body,
          url:safeUrl(doc.Uri || (req?.Scheme && req.Host ? req.Scheme+'://'+req.Host+req.Path+(req.QueryString ?? '') : req?.Path))});
      });
    for (const rob of robots) {
      const row = operations.get(rob.id);
      if (row?.validations.some(v=>String(v.validationId ?? '') === rob.validationId && (v.requestAt ?? v.first) <= rob.first)) {
        row.robots.push(rob);
      } else if (!row) {
        operations.set(rob.id,{id:rob.id,endToEnd:rob.endToEnd,original:'',type:'credito',validations:[],robots:[rob],credits:[],batchSize:0});
      } else if (!row.validations.length) {
        row.robots.push(rob);
      }
    }
  }

  onProgress(2,'Consultando registros de crédito');
  if (channel === 'principal') {
    await scan(creditIndex,[endpoint(creditPath,returnPath),selectedLogs],sourceFields,hit=>collect(credits,creditIndex,hit));
  } else {
    // Body é analisado pelo Elasticsearch e indexa cada EndToEnd alfanumérico como token minúsculo.
    const ids = [...operations.keys()];
    const found = new Set();
    for (let offset=0; offset<ids.length && examined<limit; offset+=512) {
      await scan(creditIndex,[endpoint(creditPath),terms('messageTemplate.keyword',requestTemplates),
        terms('Body',ids.slice(offset,offset+512).map(id=>id.toLowerCase()))],sourceFields,hit=>{
        const id = normalizedId(json(hit._source.Body)?.endToEndId);
        if (!operations.has(id) || !hit._source.RequestId) return;
        collect(credits,creditIndex,hit);
        found.add(hit._source.RequestId);
      });
    }
    const requests = [...found];
    for (let offset=0; offset<requests.length && examined<limit; offset+=512) {
      await scan(creditIndex,[endpoint(creditPath),terms('RequestId.keyword',requests.slice(offset,offset+512)),
        {bool:{must_not:[terms('messageTemplate.keyword',requestTemplates)]}},selectedLogs],sourceFields,hit=>collect(credits,creditIndex,hit));
    }
    if (examined >= limit) issues.add('limite-de-processamento');
  }
  if (!successes) throw Error('Fonte Elasticsearch indisponível.');
  onProgress(3,'Correlacionando as etapas do recebimento');
  for (const c of credits.values()) {
    const body = json(c.request);
    if (!body) continue;
    const refund = c.service === returnPath;
    const id = normalizedId(refund ? body.endToEndIdDevolucao : body.endToEndId);
    const original = normalizedId(body.endToEndIdOriginal);
    const op = operations.get(id);
    if (!op || op.type !== (refund ? 'devolucao' : 'credito') || (refund && op.original !== original)) continue;
    const evidence = channel === 'principal' ? op.validations : op.robots;
    if (!evidence.some(event=>(event.responseAt ?? event.last) <= (c.requestAt ?? c.first))) continue;
    const response = json(c.response);
    const confirmed = Boolean(response?.idCreditoSgct && response.dtHrCreditoSgct &&
      (!response.idReqJdPi || !body.idReqJdPi || response.idReqJdPi === body.idReqJdPi));
    op.credits.push({...c,confirmed,creditBody:body,creditResponse:response});
  }
  const records = [], exchanges = new Map();
  for (const op of operations.values()) {
    const ordered = [...op.validations.map(event=>[1,event]),...op.robots.map(event=>[2,event]),
      ...op.credits.map(event=>[channel === 'principal' ? 2 : 3,event])].sort((a,b)=>a[1].first-b[1].first);
    const first = ordered[0][1].first;
    const last = Math.max(...ordered.map(([,event])=>event.last));
    const inside=time=>time>=begin&&time<end;
    if (!ordered.some(([,event])=>inside(event.first)||inside(event.last)||inside(event.responseAt))) continue;
    const credit = op.credits.filter(event=>event.confirmed).sort((a,b)=>a.last-b.last)[0];
    const latestValidation = [...(channel === 'principal' ? op.validations : op.robots)].sort((a,b)=>b.last-a.last)[0];
    const negative = !credit && latestValidation?.result != null && String(latestValidation.result) === '0';
    const initiated = op.validations.length ? Math.min(...op.validations.map(v=>v.first)) : null;
    const creditAttempt = credit ?? op.credits[0];
    const body = creditAttempt?.creditBody ?? op.body;
    const amount = typeof body?.valor === 'number' ? body.valor : typeof body?.valor === 'string' && body.valor.trim()
      ? Number(body.valor.replace(',','.')) : null;
    const attempts = new Map();
    const events = ordered.map(([stage,event])=>{
      const attempt = (attempts.get(stage) ?? 0)+1;
      attempts.set(stage,attempt);
      const eventId = stage+'#'+event.requestId;
      exchanges.set(op.id+'#'+eventId,event);
      const result = event.confirmed ? 'Crédito registrado' : event.creditBody ? 'Registro sem confirmação' :
        event.result != null ? 'Resultado de validação '+event.result : event.validationId ? 'Lote recebido' :
          event.response != null ? 'Resposta registrada' : 'Sem resposta registrada';
      return {eventId,stage,attempt,requestId:event.requestId,documentId:event.documentId,
        service:event.service,result,startedAt:iso(event.first),startMs:event.first-first,durationMs:event.last-event.first,
        loggedDurationMs:event.loggedDurationMs,httpStatus:event.httpStatus,method:event.method,url:event.url,traceId:event.traceId,
        responseRecorded:event.response != null || event.responseAt != null || event.httpStatus != null,
        indices:[...event.indices],indexPattern:event.indexPattern,diagnostic:event.diagnostic,
        correlation:{kind:'Confirmada',evidence:event.documentId ? 'Notificação com EndToEnd e ID de validação' : 'Vínculo pelo EndToEnd'}};
    });
    const notification = op.robots.filter(event=>event.httpStatus === 202).sort((a,b)=>a.last-b.last)[0];
    records.push({id:op.id,endToEnd:op.endToEnd,original:op.originalEndToEnd??op.original,type:op.type,status:credit?'Crédito registrado':negative?'Validação negativa':
      initiated!==null&&confirmation.awaits(initiated)?'Aguardando confirmação':'Sem confirmação observada',
      amount:Number.isFinite(amount)?amount:null,payer:party(body?.pagador),recipient:party(body?.recebedor),
      startedAt:iso(first),finishedAt:iso(last),initiatedAt:initiated===null?null:iso(initiated),
      notificationAt:notification?iso(notification.last):null,creditedAt:credit?iso(credit.responseAt??credit.last):null,
      validationId:latestValidation?.validationId ?? op.robots[0]?.validationId ?? op.validations[0]?.validationId,
      batchId:op.validations[0]?.requestId,batchSize:op.batchSize,
      jdpiId:creditAttempt?.creditBody?.idReqJdPi,creditId:credit?.creditResponse?.idCreditoSgct,creditTime:credit?.creditResponse?.dtHrCreditoSgct,
      refundCode:body?.codigoDevolucao??body?.creditoDevolucao?.codigoDevolucao,refundReason:body?.motivoDevolucao,
      validationResult:latestValidation?.result,
      validatedAt:latestValidation ? iso(latestValidation.responseAt ?? latestValidation.last) : null,
      validationReason:latestValidation?.reason,validationReasonDetail:latestValidation?.reasonDetail,
      validationTime:latestValidation?.validationTime,events});
  }
  onProgress(4,'Organizando operações e evidências');
  return {records,exchanges,issues:[...issues],period,searchFrom:iso(from),confirmation};
}

export async function receivingExchange(result, operationId, eventId, connection) {
  const event = result.exchanges.get(operationId+'#'+eventId);
  if (!event) return null;
  const calls = event.documentId ? [] : await readHttpClientLogs({
    ...connection,start:result.searchFrom,end:result.confirmation?.end ?? result.period.end,event,
  });
  return {request:safeBody(event.request),response:safeBody(event.response),
    calls:calls.filter(call=>!/(?:connect|oauth)\/token(?:[/?]|$)/i.test(call.url ?? '')).map(call=>({
      ...call,url:safeUrl(call.url),request:safeBody(call.request),response:safeBody(call.response),
    }))};
}

export { periodFrom, previousPeriod, stagesPerQuery };
