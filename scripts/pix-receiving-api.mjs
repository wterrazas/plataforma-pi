import { periodFrom, previousPeriod, queryReceiving, receivingExchange, stagesPerQuery } from './pix-receiving.mjs';
import { receivingDashboard, receivingIntelligence, receivingList } from './pix-receiving-dashboard.mjs';
import { fraudRecords } from './pix-fraud-records.mjs';
import { integrationDetails, integrationResponse } from './pix-integrations.mjs';

const periodKey = ({start,end}) => start+'/'+end;
const ttl = 5*60_000;
const budget = {principal:15,secundario:1440};

export function createReceivingHandler({env,maxDocuments,discover,send,archiveFetch=()=>fetch}) {
  const caches = {principal:new Map(),secundario:new Map()};
  const connection = {base:env.PIX_ELASTIC_URL,credentials:env.PIX_ELASTIC_AUTH};
  function jobFor(channel,period) {
    const job = caches[channel].get(periodKey(period));
    return job && job.expires>Date.now() ? job : undefined;
  }
  async function load(channel,period,res) {
    const cache = caches[channel];
    const key = periodKey(period);
    for (const [entry,job] of cache) if (job.expires<=Date.now()) cache.delete(entry);
    let job = cache.get(key);
    if (!job) {
      if ([...cache.values()].filter(entry=>entry.pending).length>=2) throw Error('busy');
      if (cache.size>=3) {
        const finished=[...cache].find(([,entry])=>!entry.pending);
        if (finished) cache.delete(finished[0]);
      }
      const controller = new AbortController();
      job={controller,pending:true,expires:Infinity,clients:0,completed:0,activity:'Preparando consulta'};
      cache.set(key,job);
      const configured=Number(env[channel==='principal'?'PIX_RECEIVING_MAIN_LOOKBACK_MINUTES':'PIX_RECEIVING_ASYNC_LOOKBACK_MINUTES']);
      const lookbackMinutes=Number.isInteger(configured) && configured>=0 && configured<=10080 ? configured : budget[channel];
      const observedAt=Date.now();
      const lifetime=channel==='principal'&&observedAt<Date.parse(period.end)+120_000?5_000:ttl;
      job.promise=queryReceiving({channel,period,lookbackMinutes,observedAt,limit:maxDocuments,signal:controller.signal,...connection,
        fetcher:archiveFetch(channel),
        onProgress:(completed,activity)=>Object.assign(job,{completed,activity}),
      }).then(result=>{
        job.completed=stagesPerQuery;
        job.result=result;
        job.activity='Resumo disponível';
        return result;
      }).catch(error=>{
        if (cache.get(key)===job) cache.delete(key);
        throw error;
      }).finally(()=>{
        job.pending=false;job.expires=Date.now()+lifetime;
        setTimeout(()=>{if(cache.get(key)===job) cache.delete(key);},lifetime).unref();
      });
    }
    job.clients++;
    res.once('close',()=>{
      if (--job.clients===0 && job.pending && cache.get(key)===job) {
        cache.delete(key);job.controller.abort();
      }
    });
    return job.promise;
  }

  return async (url,res)=>{
    const matched=/^\/api\/pix\/recebimentos\/(principal|secundario)\/(resumo|analise|transacoes|detalhe|corpos|progresso)$/.exec(url.pathname);
    if (!matched) return send(res,404,{error:'Rota indisponível.'});
    const [,channel,path]=matched;
    const period=periodFrom(url.searchParams);
    if (!period) return send(res,400,{error:'Informe início e fim ISO 8601 com fuso.'});
    if (path==='analise' && url.searchParams.get('integracoes')==='1' && url.searchParams.has('grupo')) {
      const details = integrationDetails(period,channel,url.searchParams);
      return details ? send(res,200,details) : send(res,404,{error:'Consulta expirada.'});
    }
    const compare=url.searchParams.get('comparar')==='1';
    const prior=compare?previousPeriod(period):null;
    if (path==='progresso') {
      const jobs=(prior?[period,prior]:[period]).map(window=>jobFor(channel,window));
      const steps=jobs.reduce((sum,job)=>sum+(job?.completed??0),0);
      if (url.searchParams.get('integracoes')==='1') {
        return send(res,200,{percent:Math.floor(100*steps/(stagesPerQuery+1)),
          activity:jobs[0]?.result?.integrationJob?.activity ?? jobs[0]?.activity ?? 'Preparando consulta'});
      }
      const activities=jobs.map(job=>job?.activity ?? 'Preparando consulta');
      const [current,earlier]=activities;
      const activity=jobs.every(job=>job?.completed===stagesPerQuery)?'Preparando os indicadores':
        earlier && earlier!==current ? current+' (período atual) · '+earlier+' (período anterior)' : current;
      return send(res,200,{percent:Math.floor(100*steps/(jobs.length*stagesPerQuery+1)),activity});
    }
    if (!connection.base||!connection.credentials) return send(res,503,{error:'Fonte Elasticsearch indisponível.'});
    try {
      if (path==='resumo') {
        const [actual,earlier]=await Promise.allSettled([load(channel,period,res),prior?load(channel,prior,res):null]);
        if (actual.status==='rejected') throw actual.reason;
        if (earlier.status==='rejected' && earlier.reason.message==='busy') throw earlier.reason;
        return send(res,200,receivingDashboard(actual.value,earlier.status==='fulfilled'?earlier.value:null,channel));
      }
      const result=await load(channel,period,res);
      if (path==='analise') {
        if (url.searchParams.get('integracoes')==='1') {
          return send(res,200,await integrationResponse(result,period,channel,{...connection,fetcher:archiveFetch(channel)}));
        }
        if (url.searchParams.get('observacao')==='1') return send(res,200,fraudRecords(result,channel));
        return send(res,200,result.intelligence ??= receivingIntelligence(result,channel));
      }
      if (path==='transacoes') return send(res,200,receivingList(result,url.searchParams,channel));
      const id=url.searchParams.get('id');
      const row=result.records.find(item=>item.id===id);
      if (!row) return send(res,404,{error:'Recebimento não encontrado no período.'});
      if (path==='detalhe') return send(res,200,{row,discover,issues:result.issues});
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      const exchange=await receivingExchange(result,id,url.searchParams.get('eventId'),{...connection,signal:controller.signal,fetcher:archiveFetch(channel)});
      return exchange?send(res,200,exchange):send(res,404,{error:'Etapa não encontrada.'});
    } catch (error) {
      if (error.message==='busy') return send(res,429,{error:'Canal ocupado. Aguarde a consulta atual.'});
      return send(res,503,{error:'Não foi possível consultar os recebimentos no Elasticsearch.'});
    }
  };
}
