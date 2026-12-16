import assert from 'node:assert/strict';
import {test} from 'node:test';
import {queryReceiving,receivingExchange} from './pix-receiving.mjs';
import {receivingDashboard,receivingList} from './pix-receiving-dashboard.mjs';

const period={start:'2026-12-11T08:00:00Z',end:'2026-12-11T12:00:00Z'};
const idA='E00000000202612110500AAAAAAAAAAA';
const idB='E00000000202612110500BBBBBBBBBBB';
const original='E00000000202612110500CCCCCCCCCCC';
const asyncPath='/validacao-api/v1/credito/validar/async/';
const syncPath='/validacao-api/v1/credito/validar/';
const creditPath='/registra-credito-api/v1/credito/credito/';
const returnPath='/registra-credito-api/v1/credito/devolucao';
const robotPath='/spi-api/jdpi/spi/api/v2/credito-pagamento/validacao';
const item=id=>({creditoOrdemPagamento:{endToEndId:id},valor:10,pagador:{ispb:1}});
const received=(index,seconds,requestId,path,body,response=false)=>({_index:index,_id:requestId+'-'+seconds,
  _source:{'@timestamp':new Date(Date.parse(period.start)+seconds*1000).toISOString(),RequestId:requestId,RequestPath:path,
    messageTemplate:response?'ResponseBody: {Body}':index.startsWith('pix-validacao')?'RequestBody: {Body}{Status}':'RequestBody: {Body}',
    Body:JSON.stringify(body)}});
const validation='pix-validacao-api-001',register='pix-registra-001';
const robot=(id,validationId,seconds,resultado,motivo,motivoComplemento)=>({_index:'pix-validacao-robo-api-001',_id:'doc-'+seconds,
  _source:{'@timestamp':new Date(Date.parse(period.start)+seconds*1000).toISOString(),messageTemplate:'HTTP Client Request Completed {@Context}',
    Context:{Request:{Path:robotPath,Method:'POST',Body:{endToEndId:id,idValidacaoSgct:validationId,resultado,motivo,motivoComplemento,access_token:'fixture'}},
      Response:{StatusCode:202,ElapsedMilliseconds:3,Body:{endToEndId:id}}}}});

function fixture(documents,requests) {
  return async (url,init)=>{
    const body=JSON.parse(init.body);
    if(url.includes('/_search/scroll'))return Response.json({hits:{hits:[]}});
    const index=new URL(url).pathname.split('/')[1].replace('*','');
    const matched=documents.filter(hit=>hit._index.startsWith(index)&&body.query.bool.filter.every(filter=>{
      if(filter.range) return Date.parse(hit._source['@timestamp'])>=Date.parse(filter.range['@timestamp'].gte) &&
        Date.parse(hit._source['@timestamp'])<Date.parse(filter.range['@timestamp'].lt);
      if(filter.prefix) return hit._source.messageTemplate.startsWith(filter.prefix['messageTemplate.keyword']);
      if(filter.bool) return filter.bool.must_not ? filter.bool.must_not.every(part=>!matches(hit,part)) :
        filter.bool.should.some(part=>matches(hit,part));
      return matches(hit,filter);
    }));
    requests.push({index,filters:body.query.bool.filter});
    return Response.json({hits:{total:{value:matched.length},hits:matched},_shards:{failed:0}});
  };
}
function matches(hit,filter) {
  const [field,values]=Object.entries(filter.terms??{})[0]??[];
  if(!field)return false;
  const source=hit._source;
  if(field==='Body')return values.some(value=>source.Body?.toLowerCase().includes(value));
  if(field==='Context.Request.Path.keyword')return values.includes(source.Context?.Request?.Path);
  return values.includes(source[field.replace('.keyword','')]);
}
const run=(channel,fetcher)=>queryReceiving({channel,period,lookbackMinutes:15,base:'http://fixture.test',credentials:'fixture',
  signal:new AbortController().signal,fetcher});

test('crédito tardio permanece na faixa de entrada do Canal Principal', async () => {
  const selected={...period,end:'2026-12-11T08:01:00Z'};
  const end=Date.parse(selected.end);
  const docs=[
    received(validation,58,'val',syncPath,item(idA)),
    received(validation,59,'val',syncPath,{resultado:1},true),
    received(register,61,'reg',creditPath,{endToEndId:idA,valor:10}),
    received(register,62,'reg',creditPath,{idCreditoSgct:'credito',dtHrCreditoSgct:'2026-12-11T08:01:02Z'},true),
    received(validation,63,'val-futura',syncPath,item(idB)),
    received(validation,64,'val-futura',syncPath,{resultado:1},true),
  ];
  const query=observedAt=>queryReceiving({channel:'principal',period:selected,lookbackMinutes:15,observedAt,
    base:'http://fixture.test',credentials:'fixture',signal:new AbortController().signal,fetcher:fixture(docs,[])});
  const early=await query(end+1000);
  assert.deepEqual(early.records.map(row=>row.status),['Aguardando confirmação']);
  const late=await query(end+300_000);
  assert.deepEqual(late.records.map(row=>row.status),['Crédito registrado']);
  const dashboard=receivingDashboard(late,null,'principal');
  assert.equal(dashboard.creditCount,1);
  const bucket=dashboard.series.find(point=>point.credited);
  assert.equal(receivingList(late,new URLSearchParams({
    faixaDe:bucket.start,faixaAte:bucket.end,evento:'credito',
  }),'principal').total,1);
});

test('canal secundário separa lote e itens, preserva tentativas e exige o par de correlação',async()=>{
  const requests=[];
  const fetcher=fixture([
    received(validation,1,'lote',asyncPath,{creditos:[item(idA),item(idB)]}),
    received(validation,2,'lote',asyncPath,{idValidacaoSgct:'lote-sgct'},true),
    robot(idA,'lote-sgct',10,1),robot(idA,'lote-sgct',11,1),robot(idB,'lote-sgct',12,0,'DS04','Conta não permite crédito'),
    robot(idB,'outra-validacao',13,1),
    received(register,14,'registro',creditPath,{endToEndId:idA,valor:10,idReqJdPi:'jd'}),
    received(register,15,'registro',creditPath,{idReqJdPi:'jd',idCreditoSgct:'credito',dtHrCreditoSgct:'2026-12-11T08:00:15Z'},true),
  ],requests);
  const result=await run('secundario',fetcher);
  const a=result.records.find(row=>row.id===idA),b=result.records.find(row=>row.id===idB);
  assert.equal(a.status,'Crédito registrado');
  assert.equal(b.status,'Validação negativa');
  assert.deepEqual(a.events.map(e=>e.stage),[1,2,2,3]);
  assert.equal(b.events.filter(e=>e.stage===2).length,1);
  const exchange=await receivingExchange(result,idA,a.events[1].eventId,{});
  assert.ok(exchange.request.includes('[oculto]'));
  assert.ok(!exchange.request.includes('fixture'));
  const dashboard=receivingDashboard(result,null,'secundario');
  assert.equal(dashboard.batches,1);assert.equal(dashboard.items,2);assert.equal(dashboard.creditCount,1);
  assert.equal(receivingList(result,new URLSearchParams({dimensao:'batch',categoria:'small'}),'secundario').total,2);
  assert.ok(requests.some(({index,filters})=>index==='pix-registra'&&filters.some(filter=>filter.terms?.Body)));
  const reasons=dashboard.diagnostics[0].blocks.reason;
  assert.deepEqual(new Set(reasons.map(bar=>bar.label)),new Set(['Validação positiva','Conta não permite crédito']));
  for(const reason of reasons) {
    assert.equal(receivingList(result,new URLSearchParams({dimensao:'reason',categoria:reason.key}),'secundario').total,1);
  }
});

test('canal principal correlaciona devolução no limite da janela sem consultar o secundário',async()=>{
  const requests=[];
  const fetcher=fixture([
    received(validation,-20,'val',syncPath,{creditoDevolucao:{endToEndIdOriginal:original,endToEndIdDevolucao:idA}}),
    received(validation,-12,'val',syncPath,{resultado:1},true),
    received(register,5,'dev',returnPath,{endToEndIdOriginal:original,endToEndIdDevolucao:idA,valor:25,codigoDevolucao:'MD06'}),
    received(register,6,'dev',returnPath,{idCreditoSgct:'dev-sgct',dtHrCreditoSgct:'2026-12-11T08:00:06Z'},true),
    received(validation,3,'outro',asyncPath,{creditos:[item(idB)]}),
  ],requests);
  const result=await run('principal',fetcher);
  assert.equal(result.records.length,1);
  assert.equal(result.records[0].original,original);
  assert.equal(result.records[0].status,'Crédito registrado');
  assert.deepEqual(result.records[0].events.map(e=>e.stage),[1,2]);
  assert.ok(!requests.some(request=>request.index.includes('robo')||JSON.stringify(request.filters).includes('/async')));
  const dashboard=receivingDashboard(result,null,'principal');
  assert.equal(dashboard.items,0);
  assert.equal(dashboard.series[0].refundCount,1);
  const short = receivingDashboard({...result,dashboard:undefined,period:{start:period.start,end:'2026-12-11T08:15:00Z'}},null,'principal');
  assert.equal(short.series.length,6);
  assert.equal(short.series[0].end,'2026-12-11T08:02:30.000Z');
  assert.equal(short.series.reduce((total,bucket)=>total+bucket.refundCount,0),1);
  assert.equal(receivingList(result,new URLSearchParams({tipo:'devolucao',evento:'credito',faixaDe:period.start,faixaAte:period.end}),'principal').total,1);
});
