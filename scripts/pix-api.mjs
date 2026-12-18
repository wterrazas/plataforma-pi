import { createServer } from 'node:http';
import { createStageLogCache, queryPix, queryPixSteps, readHttpClientLogs } from './pix-elastic.mjs';
import { createReceivingHandler } from './pix-receiving-api.mjs';
import { fraudRecords } from './pix-fraud-records.mjs';
import { integrationDetails, integrationResponse } from './pix-integrations.mjs';
import { createArchive } from './pix-archive.mjs';
import { sqlArchive } from './pix-archive-sql.mjs';
import { hybridFetch } from './pix-archive-read.mjs';
import { analyze, institutionRanking, listPage, outcome, paymentIntelligence, periodFrom, previousPeriod, summarize, transactionDiagnostics } from './pix-period.mjs';

const env = process.env;
const archiveStore = sqlArchive(env);
const archive = createArchive({store:archiveStore,env});
const archiveFetch = flow => hybridFetch(archiveStore,flow,env);
const maxDocuments = Number(env.PIX_MAX_LOG_DOCUMENTS ?? 750_000);
if (!Number.isSafeInteger(maxDocuments) || maxDocuments < 1) throw Error('PIX_MAX_LOG_DOCUMENTS deve ser um inteiro positivo.');
const timeZone = 'America/Belem';
const coverage = periodFrom(new URLSearchParams({de:env.PIX_COVERAGE_FROM ?? '',ate:env.PIX_COVERAGE_TO ?? ''}));
const discover = env.PIX_KIBANA_DISCOVER_URL && env.PIX_KIBANA_INDEX_PATTERN_ID
  ? {url:env.PIX_KIBANA_DISCOVER_URL,indexPatternId:env.PIX_KIBANA_INDEX_PATTERN_ID} : undefined;
const cache = new Map();
const stageCache = createStageLogCache();
const ttl = 5 * 60_000;
let active = 0;
const periodKey = period => period.start + '/' + period.end;
const summarySteps = queryPixSteps + 1; // Inclui a agregação do resumo na API.

function load(period, response) {
  const key = periodKey(period);
  for (const [entry, job] of cache) if (job.expires < Date.now()) cache.delete(entry);
  let job = cache.get(key);
  if (!job) {
    if (active >= 2) throw Error('busy');
    if (cache.size >= 2) {
      const idle = [...cache].find(([, entry]) => !entry.pending);
      if (!idle) throw Error('busy');
      cache.delete(idle[0]);
    }
    const controller = new AbortController();
    job = {controller,pending:true,clients:0,expires:Infinity,completed:0,activity:'Preparando consulta'};
    cache.set(key,job);
    active++;
    const observedAt = Date.now();
    const lifetime = observedAt < Date.parse(period.end)+120_000 ? 5_000 : ttl;
    job.promise = queryPix({
      ...period, observedAt, timeZone, base:env.PIX_ELASTIC_URL,credentials:env.PIX_ELASTIC_AUTH,
      signal:controller.signal,maxDocuments,stageCache,
      fetcher:archiveFetch('pagamento'),
      onProgress: (completed, activity) => {
        job.completed = completed;
        job.activity = activity;
      },
    }).then(result => {
      job.activity = 'Calculando os indicadores e as séries dos gráficos';
      const summary = summarize(result.records,period,result.issues,coverage);
      job.completed = queryPixSteps + 1;
      job.activity = 'Resumo calculado';
      job.result = {...result,summary};
      return job.result;
    })
      .catch(error => {if(cache.get(key)===job) cache.delete(key);throw error;})
      .finally(() => {
        active--;
        job.pending = false;
        job.expires = Date.now()+lifetime;
        setTimeout(() => { if (cache.get(key) === job) cache.delete(key); },lifetime).unref();
      });
  }
  job.clients++;
  response.once('close', () => {
    if (--job.clients === 0 && job.pending && cache.get(key) === job) {
      cache.delete(key);
      job.controller.abort();
    }
  });
  return job.promise;
}

function send(res, code, data) {
  if (res.destroyed) return;
  res.writeHead(code, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}

const handleReceiving = createReceivingHandler({env,maxDocuments,discover,send,archiveFetch});
createServer(async (req,res) => {
  const url = new URL(req.url,'http://localhost');
  if (url.pathname.startsWith('/api/pix/ingestao')) return archive.handle(req,res,url.pathname,send);
  if (req.method !== 'GET') return send(res,405,{error:'Método indisponível.'});
  const path = url.pathname;
  if (path.startsWith('/api/pix/recebimentos/')) return handleReceiving(url,res);
  if(path === '/api/pix/config') return send(res,200,{timeZone});
  if(!['/api/pix/resumo','/api/pix/progresso','/api/pix/analise','/api/pix/transacoes','/api/pix/detalhe','/api/pix/corpos'].includes(path)) return send(res,404,{error:'Rota indisponível.'});
  const period = periodFrom(url.searchParams);
  if(!period) return send(res,400,{error:'Informe início e fim ISO 8601 com fuso. O início deve anteceder o fim.'});
  if (path.endsWith('/analise') && url.searchParams.get('integracoes')==='1' && url.searchParams.has('grupo')) {
    const details = integrationDetails(period,'pagamento',url.searchParams);
    return details ? send(res,200,details) : send(res,404,{error:'Consulta expirada.'});
  }
  const compare = url.searchParams.get('comparar') === '1';
  const previous = compare ? previousPeriod(period) : null;
  if (path.endsWith('/progresso')) {
    const periods = previous ? [period, previous] : [period];
    const jobs = periods.map(window => {
      const job = cache.get(periodKey(window));
      return job && job.expires > Date.now() ? job : null;
    });
    const completed = jobs.reduce((sum, job) => sum + (job?.completed ?? 0),0);
    if (url.searchParams.get('integracoes') === '1') {
      return send(res,200,{percent:Math.floor(100*completed/(summarySteps+1)),
        activity:jobs[0]?.result?.integrationJob?.activity ?? jobs[0]?.activity ?? 'Preparando consulta'});
    }
    const activities = jobs.map(job => job?.activity ?? 'Preparando consulta');
    const [current, prior] = activities;
    const rankingReady = compare && jobs.every(job => job?.completed === summarySteps) && jobs[0].rankingReady;
    const activity = completed === periods.length * summarySteps
      ? compare && !rankingReady ? 'Preparando o ranking e o diagnóstico das transações' : 'Recebendo indicadores' :
      !prior || current === prior ? current : `${current} (período atual) · ${prior} (período anterior)`;
    const totalSteps = periods.length * summarySteps + (compare ? 2 : 1);
    return send(res,200,{percent:Math.floor(100 * (completed + Number(Boolean(rankingReady))) / totalSteps),activity});
  }
  if(!env.PIX_ELASTIC_URL || !env.PIX_ELASTIC_AUTH) return send(res,503,{error:'Fonte Elasticsearch indisponível.'});
  try {
    if (path.endsWith('/resumo') && previous) {
      const [current, prior] = await Promise.allSettled(
        [period, previous].map(async window => load(window,res)),
      );
      if (current.status === 'rejected') throw current.reason;
      if (prior.status === 'rejected' && prior.reason.message === 'busy') throw prior.reason;
      const earlier = prior.status === 'fulfilled' ? prior.value : null;
      const institutions = institutionRanking(current.value,earlier);
      const diagnostics = current.value.diagnostics ??= transactionDiagnostics(current.value.records);
      const job = cache.get(periodKey(period));
      if (job) job.rankingReady = true;
      return send(res,200,{...current.value.summary, previous:earlier?.summary ?? null, institutions, diagnostics});
    }
    const result = await load(period,res);
    if(path.endsWith('/resumo')) {
      if (url.searchParams.get('painel') !== '1') return send(res,200,result.summary);
      const diagnostics = result.diagnostics ??= transactionDiagnostics(result.records);
      return send(res,200,{...result.summary,previous:null,institutions:[],diagnostics});
    }
    if(path.endsWith('/analise')) {
      if (url.searchParams.get('integracoes') === '1') {
        return send(res,200,await integrationResponse(result,period,'pagamento',
          {base:env.PIX_ELASTIC_URL,credentials:env.PIX_ELASTIC_AUTH,fetcher:archiveFetch('pagamento')}));
      }
      if (url.searchParams.get('observacao') === '1') return send(res,200,fraudRecords({...result,period},'pagamento'));
      if (url.searchParams.get('inteligencia') === '1') {
        return send(res,200,result.intelligence ??= paymentIntelligence(result.records,result.issues));
      }
      return send(res,200,{...result.summary,...(result.analysis ??= analyze(result.records))});
    }
    if(path.endsWith('/transacoes')) {
      const {issues} = result;
      return send(res,200,{...listPage(result.records,url.searchParams),issues});
    }
    const row = result.records.find(row => row.id === url.searchParams.get('id'));
    if(!row) return send(res,404,{error:'Operação não encontrada no período.'});
    if(path.endsWith('/detalhe')) return send(res,200,{row:{...row,status:outcome(row)},discover,issues:result.issues});
    const event = row.events.find(event => event.requestId === url.searchParams.get('requestId') && event.service === url.searchParams.get('service'));
    if (!event) return send(res,404,{error:'Requisição não encontrada na operação.'});
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    const calls = await readHttpClientLogs({
      ...period, end:result.confirmation.end, event, base:env.PIX_ELASTIC_URL, credentials:env.PIX_ELASTIC_AUTH, signal:controller.signal,
      fetcher:archiveFetch('pagamento'),
    });
    return send(res,200,{...result.payloads[event.service+'#'+event.requestId], calls});
  } catch (error) {
    if (error.message === 'busy') return send(res,429,{error:'Limite de consultas simultâneas atingido.'});
    send(res,503,{error:'Fonte Elasticsearch indisponível.'});
  }
}).listen(Number(env.PIX_API_PORT) || 4301,'127.0.0.1');
