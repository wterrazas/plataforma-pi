import { createHash } from 'node:crypto';
import { barWindows } from './pix-period.mjs';
import strDirectory from './participantes-str.json' with { type:'json' };

const minute = 60_000;
const day = 24 * 60 * minute;
export const waitingBands = [
  {key:'0',label:'Até 5 min',from:0,to:5},
  {key:'5',label:'5 a 30 min',from:5,to:30},
  {key:'30',label:'30 min a 2 h',from:30,to:120},
  {key:'120',label:'2 a 24 h',from:120,to:1440},
  {key:'1440',label:'24 h ou mais',from:1440,to:Infinity},
];
const statusValues = ['','Crédito registrado','Validação negativa','Sem confirmação observada'];
const p95 = values => values.length ? [...values].sort((a,b)=>a-b)[Math.ceil(.95*values.length)-1] : null;
const t = value => Date.parse(value);
const money = value => Number.isFinite(value) ? Math.round(value*100) : 0;

function institutionLabel(payer) {
  const name = strDirectory.participants[payer?.ispb] || payer?.nomeISPB?.trim();
  return name || (payer?.ispb ? 'ISPB '+payer.ispb : 'Não identificada');
}

function waitState(row) {
  return row.status === 'Validação negativa' ? 'Validação negativa' :
    row.notificationAt ? 'Notificado sem crédito' : 'Sem notificação aceita';
}
function bandOf(row, end) {
  const started = t(row.initiatedAt);
  if (!Number.isFinite(started)) return 'unknown';
  return waitingBands.find(band => (end-started)/minute < band.to)?.key ?? '1440';
}
function lastStage(row) {
  return row.events.reduce((last,event) => !last || event.startMs+event.durationMs >= last.startMs+last.durationMs ? event : last,null)?.stage;
}
function evidence(row) {
  const values = [];
  if (row.events.some(event=>event.httpStatus>=400)) values.push(['http','Erro HTTP']);
  if (row.events.some(event=>event.diagnostic?.errors>0 || event.diagnostic?.warnings>0)) values.push(['log','Aviso ou erro no log']);
  if (row.status === 'Sem confirmação observada') values.push(['missing','Registro de crédito não confirmado']);
  return values;
}
function batch(row) {
  return row.batchSize ? row.batchSize === 1 ? ['single','1 item'] : row.batchSize <= 10 ? ['small','2 a 10 itens'] :
    row.batchSize <= 50 ? ['medium','11 a 50 itens'] : ['large','Mais de 50 itens'] : ['unknown','Lote não observado'];
}
function validationReason(row) {
  const code = String(row.validationReason ?? '').trim();
  if (!code) return String(row.validationResult) === '1'
    ? ['accepted','Validação positiva'] : ['unknown','Sem motivo informado'];
  const detail = typeof row.validationReasonDetail === 'string' ? row.validationReasonDetail.trim().replace(/\s+/g,' ') : '';
  if (code.toUpperCase() === 'DS04' && detail) {
    const key = createHash('sha256').update(detail.toLocaleLowerCase('pt-BR')).digest('hex');
    return ['ds04-'+key,detail];
  }
  return [code,code];
}
function categories(row, channel) {
  const stage = lastStage(row);
  const stageNames = channel === 'principal' ? ['Sem etapa registrada','Validação de conta','Registro de crédito'] :
    ['Sem etapa registrada','Validação assíncrona','Notificação à JD','Registro de crédito'];
  const common = {stage:[[String(stage ?? 0),stageNames[stage ?? 0]]],evidence:evidence(row)};
  return channel === 'principal' ? {
    type:[[row.type,row.type === 'devolucao' ? 'Devolução recebida' : 'Crédito Pix']], stage:common.stage,
    institution:[[row.payer?.ispb || 'unknown', institutionLabel(row.payer)]],
    evidence:common.evidence,
  } : {
    batch:[batch(row)],stage:common.stage,
    reason:[validationReason(row)],
    evidence:common.evidence,
  };
}

function windows({start,end}) {
  const startMs=t(start), endMs=t(end);
  const duration=endMs-startMs;
  const unit=duration <= 2*60*minute ? 5*minute : duration <= day ? 60*minute : day;
  const size=unit*Math.max(1,Math.ceil(duration/unit/32));
  return barWindows(startMs,endMs,size);
}
function bucketIndex(buckets, time) {
  return buckets.findIndex(bucket=>time>=t(bucket.start) && time<t(bucket.end));
}
function creditSeriesTime(row, period, channel) {
  const credited = t(row.creditedAt);
  if (channel === 'principal' && credited >= t(period.end)) {
    return Math.max(t(period.start),t(row.initiatedAt));
  }
  return credited;
}
function duration(from,to) {
  const value=t(to)-t(from);
  return Number.isFinite(value) && value>=0 ? value : null;
}

function collect(result, channel) {
  const {records,period} = result;
  const grid=windows(period);
  const rows=grid.map(bucket=>({...bucket,entries:0,notified:0,credited:0,creditCount:0,refundCount:0,creditValue:0,refundValue:0,
    cohort:0,confirmed:0,pre:[],post:[],full:[]}));
  const institutions = new Map();
  const cohortTotals={cohort:0,confirmed:0,pre:[],post:[],full:[]};
  const visible=(value)=>value>=t(period.start)&&value<t(period.end);
  for (const record of records) {
    const entry = rows[bucketIndex(grid,t(record.initiatedAt))];
    const notified = rows[bucketIndex(grid,t(record.notificationAt))];
    const creditIndex = bucketIndex(grid,creditSeriesTime(record,period,channel));
    const credited = rows[creditIndex];
    if (entry) entry.entries++;
    if (notified) notified.notified++;
    if (credited) {
      credited.credited++;
      const refund = record.type === 'devolucao';
      credited[refund?'refundCount':'creditCount']++;
      credited[refund?'refundValue':'creditValue']+=money(record.amount);
      const ispb=record.payer?.ispb;
      if (ispb && record.amount != null) {
        const current=institutions.get(ispb)??{key:ispb,name:institutionLabel(record.payer),
          all:Array(grid.length).fill(0),credito:Array(grid.length).fill(0),devolucao:Array(grid.length).fill(0)};
        current.all[creditIndex]+=money(record.amount); current[record.type][creditIndex]+=money(record.amount);
        institutions.set(ispb,current);
      }
    }
    if (entry) {
      const points={pre:duration(record.initiatedAt,record.notificationAt),post:duration(record.notificationAt,record.creditedAt),
        full:duration(record.initiatedAt,record.creditedAt)};
      for (const summary of [entry,cohortTotals]) {
        summary.cohort++;
        summary.confirmed+=Number(Boolean(credited));
        for (const [key,value] of Object.entries(points)) if (value !== null) summary[key].push(value);
      }
    }
  }
  const metrics=row=>({
    pre:p95(row.pre),post:p95(row.post),full:p95(row.full),rate:row.cohort?row.confirmed/row.cohort:null,
    preCount:row.pre.length,postCount:row.post.length,fullCount:row.full.length,rateCount:row.cohort,
  });
  const tabs = channel === 'principal' ? [...statusValues,'Aguardando confirmação'] : statusValues;
  const diagnostics = tabs.map(status=>{
    const filtered=records.filter(record=>!status||record.status===status);
    const blocks={};
    for(const record of filtered) for(const [key,entries] of Object.entries(categories(record,channel))) {
      const block=blocks[key]??=new Map();
      for(const [value,label] of entries) {
        const bar=block.get(value)??{key:value,label,count:0};
        bar.count++;block.set(value,bar);
      }
    }
    return {status,total:filtered.length,blocks:Object.fromEntries(Object.entries(blocks).map(([key,block])=>
      [key,[...block.values()].sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label,'pt-BR')).slice(0,key==='institution'?5:Infinity)]))};
  });
  const waiting = [...waitingBands,{key:'unknown',label:'Entrada não observada'}].map(({key,label})=>{
    const states = {};
    for(const record of records) if(record.status!=='Crédito registrado' && bandOf(record,t(period.end))===key) {
      const state=waitState(record);
      states[state]=(states[state]??0)+1;
    }
    return {key,label,states};
  });
  return {series:rows.map(({pre,post,full,...row},i)=>({...row,...metrics(rows[i]),creditValue:row.creditValue/100,refundValue:row.refundValue/100})),
    metrics:metrics(cohortTotals),institutions,diagnostics,waiting,total:records.length,
    batches:new Set(records.filter(row=>row.batchId&&visible(t(row.initiatedAt))).map(row=>row.batchId)).size,
    items:rows.reduce((sum,row)=>sum+row.entries,0),creditCount:rows.reduce((sum,row)=>sum+row.credited,0),
    creditValue:rows.reduce((sum,row)=>sum+row.creditValue+row.refundValue,0)/100};
}

export function receivingDashboard(current, previous, channel) {
  const {institutions,...summary}=current.dashboard??=collect(current,channel);
  const prior=previous?(previous.dashboard??=collect(previous,channel)):null;
  const ranking={};
  for(const type of ['all','credito','devolucao']) {
    const total=summary.series.reduce((sum,row)=>sum+(type==='devolucao'?row.refundValue:type==='credito'?row.creditValue:row.refundValue+row.creditValue),0);
    ranking[type]=[...institutions.values()].map(item=>({
      key:item.key,name:item.name,value:item[type].reduce((a,b)=>a+b,0)/100,current:item[type].map(cents=>cents/100),
      previous:prior ? (prior.institutions.get(item.key)?.[type]??prior.series.map(()=>0)).map(cents=>cents/100) : null,
    })).filter(item=>item.value>0).sort((a,b)=>b.value-a.value||a.key.localeCompare(b.key)).slice(0,5)
      .map(item=>({...item,share:total?item.value/total:0}));
  }
  return {...summary,issues:current.issues,ranking,
    previous:prior?{series:prior.series,metrics:prior.metrics,issues:previous.issues}:null};
}

export function receivingList(result, params, channel) {
  const lookup=key=>params.get(key)||'';
  const size=[25,50,100].includes(Number(lookup('size')))?Number(lookup('size')):100;
  const search=lookup('q').trim().toUpperCase();
  const status=lookup('status'),type=lookup('tipo'),dimension=lookup('dimensao'),category=lookup('categoria');
  const wait=lookup('espera'),state=lookup('situacao'),start=t(lookup('faixaDe')),end=t(lookup('faixaAte'));
  const axis=lookup('evento');
  const rows=result.records.filter(row=>{
    if(status && row.status!==status || type && row.type!==type) return false;
    if (dimension) {
      const values = analysisCategories(row,channel,result.period)[dimension];
      if (!Array.isArray(values) || !values.some(([key])=>key===category)) return false;
    }
    if(wait && (row.status==='Crédito registrado' || bandOf(row,t(result.period.end))!==wait || (state && waitState(row)!==state))) return false;
    if(Number.isFinite(start) && Number.isFinite(end)) {
      const time=axis==='credito'?creditSeriesTime(row,result.period,channel):t(axis==='notificacao'?row.notificationAt:row.initiatedAt);
      if(!(time>=start && time<end)) return false;
    }
    return !search || [row.id,row.original,row.batchId,row.validationId,...row.events.map(event=>event.requestId)]
      .some(value=>String(value??'').toUpperCase().includes(search));
  });
  const key=['id','amount','startedAt','status','type'].includes(lookup('sort'))?lookup('sort'):'startedAt';
  const direction=lookup('direction')==='desc'?-1:1;
  rows.sort((a,b)=>{
    const l=a[key],r=b[key];
    return direction*(typeof l==='number'&&typeof r==='number'?l-r:String(l??'').localeCompare(String(r??'')))||a.id.localeCompare(b.id);
  });
  const page=Math.min(Math.max(0,Number.parseInt(lookup('page'),10)||0),Math.max(0,Math.ceil(rows.length/size)-1));
  return {total:rows.length,page,size,issues:result.issues,rows:rows.slice(page*size,(page+1)*size)
    .map(({id,endToEnd,amount,startedAt,status,type,payer,recipient})=>({id,endToEnd,amount,startedAt,status,type,payer,recipient}))};
}

function analysisCategories(row, channel, period) {
  const existing = categories(row,channel);
  if (channel === 'principal') {
    const positive = String(row.validationResult) === '1';
    const negative = String(row.validationResult) === '0';
    const credited = creditSeriesTime(row,period,channel) >= t(period.start) && creditSeriesTime(row,period,channel) < t(period.end);
    const [ispb,name] = existing.institution[0];
    const states = [
      ...(positive ? [['positiva','Validação positiva']] : []),
      ...(negative ? [['negativa','Validação negativa']] : []),
      ...(positive && !credited ? [['sem-credito','Crédito não observado no período']] : []),
      ...(credited ? [['credito','Crédito registrado']] : []),
    ];
    return {...existing,validacao:states,origem:states.map(([key,label])=>[ispb+':'+key,name,label]),
      causa:negative ? [validationReason(row)] : []};
  }
  const pending = row.status !== 'Crédito registrado';
  return {...existing,pendencia:pending ? [[waitState(row),waitState(row)]] : [],
    lotePendente:pending ? [[row.batchId || 'unknown',row.batchId || 'Lote não observado']] : []};
}

export function receivingIntelligence(result, channel) {
  const byType = channel === 'principal' ? ['', 'credito', 'devolucao'] : [''];
  const reports = {};
  const end = t(result.period.end);
  const groups = (records,dimension,extra) => {
    const metrics = new Map();
    for (const row of records) for (const [key,label,detail] of analysisCategories(row,channel,result.period)[dimension]) {
      const metric = metrics.get(key) ?? {label,detail,count:0,cents:0,known:0,size:null,age:null,
        filters:{...extra,dimensao:dimension,categoria:key}};
      metric.count++;
      if (Number.isFinite(row.amount)) { metric.known++; metric.cents+=money(row.amount); }
      if (dimension === 'lotePendente') {
        if (row.batchSize) metric.size = Math.max(metric.size ?? 0,row.batchSize);
        const age=end-t(row.initiatedAt);
        if (Number.isFinite(age) && age >= 0) metric.age = Math.max(metric.age ?? 0,age);
      }
      metrics.set(key,metric);
    }
    return [...metrics.values()].map(({cents,known,count,...metric})=>({
      ...metric,count,missing:count-known,value:known ? cents/100 : null,share:count/records.length,
    }));
  };
  for (const type of byType) {
    const records = type ? result.records.filter(row=>row.type===type) : result.records;
    const extra = type ? {tipo:type} : {};
    const summaryDimension = channel === 'principal' ? 'validacao' : 'pendencia';
    const pending = records.filter(row=>row.status!=='Crédito registrado');
    reports[type] = {total:records.length,summary:[
      {label:'Operações encontradas',count:records.length,filters:extra},
      ...groups(records,summaryDimension,extra),
    ],primary:groups(channel==='principal'?records:pending,channel==='principal'?'origem':'lotePendente',extra),
    secondary:groups(records,channel==='principal'?'causa':'pendencia',extra),pivot:[]};
  }
  return {issues:result.issues,reports};
}
