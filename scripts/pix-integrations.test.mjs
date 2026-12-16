import assert from 'node:assert/strict';
import { test } from 'node:test';
import { integrationDetails, integrationResponse } from './pix-integrations.mjs';

const period = {start:'2026-12-11T13:00:00Z',end:'2026-12-11T13:15:00Z'};
const startedAt = '2026-12-11T13:01:00Z';
const inbound = {startedAt,requestId:'shared',indexPattern:'pix-validacao*',service:'/credito/validar/async',
  method:'POST',httpStatus:202,loggedDurationMs:25};

test('um lote conta como uma chamada HTTP e o detalhe preserva a quantidade do segmento',async ()=>{
  let searches = 0;
  const fetcher = async (_url,request)=>{
    searches++;
    const query = JSON.parse(request.body);
    assert.deepEqual(query.query.bool.filter[1].terms['RequestId.keyword'],['shared']);
    assert.ok(!query._source.some(field=>/Body/.test(field)));
    return Response.json({hits:{hits:[{_source:{
      '@timestamp':startedAt,RequestId:'shared',Uri:'https://jd.invalid/chave-gestao-api/jdpi/dict/api/v2/chave-teste?segredo=123',
      HttpMethod:'POST',ElapsedMilliseconds:50,StatusCode:503,
    }}]}});
  };
  const records = ['op1','op2'].map(id=>({id,initiatedAt:startedAt,batchId:'shared',batchSize:2,events:[inbound]}));
  const result = {issues:[],records};
  const report = await integrationResponse(result,period,'secundario',{base:'http://test.invalid',credentials:'test',fetcher});
  assert.equal(searches,1);
  assert.deepEqual(report.panels[0].rows.map(row=>row.p95),[50,25]);
  assert.equal(report.panels[3].rows[0].count,2);
  assert.equal(report.panels[3].rows[0].batches,1);
  const failure = report.panels[1].rows.find(row=>row.label.includes('jd.invalid'));
  assert.equal(failure.label,'Saída · POST · jd.invalid/chave-gestao-api/jdpi/dict/api/v2/{chave}');
  const [segment] = failure.segments;
  const params = new URLSearchParams({snapshot:report.snapshot,grupo:segment.id});
  const details = integrationDetails(period,'secundario',params);
  assert.equal(details.total,segment.count);
  assert.deepEqual(details.statuses,{503:1});
  assert.equal(integrationDetails(period,'principal',params),null);
});

test('latência HTTP não usa duração inferida e devolução usa o intervalo após validação positiva',async ()=>{
  const result = {issues:[],records:[
    {id:'devolucao',type:'devolucao',initiatedAt:startedAt,validatedAt:'2026-12-11T13:01:01Z',
      creditedAt:'2026-12-11T13:01:04Z',validationResult:1,
      events:[{startedAt,requestId:'validacao',service:'/credito/validar',durationMs:1000,httpStatus:200}]},
    {id:'negativa',initiatedAt:startedAt,validationResult:0,events:[]},
    {id:'pendente',initiatedAt:startedAt,validationResult:1,status:'Aguardando confirmação',events:[]},
  ]};
  const report = await integrationResponse(result,period,'principal',{});
  assert.equal(report.panels[0].rows.length,0);
  assert.equal(report.panels[2].rows[0].label,'Devolução recebida');
  assert.equal(report.panels[2].rows[0].mean,3000);
  assert.equal(report.panels[3].rows.length,1);
  assert.match(report.panels[3].rows[0].label,/^Aguardando confirmação/);
});

test('séries de pagamento alinham as famílias de código e preservam as amostras por intervalo',async ()=>{
  const service='/consultar';
  const records = [25,75].map((loggedDurationMs,i)=>({id:'op'+i,events:[{
    service,requestId:'req'+i,startedAt,httpStatus:i ? 503 : 200,loggedDurationMs,
  }]}));
  const report = await integrationResponse({issues:[],records},period,'pagamento',{});
  const point = report.panels[0].rows[0].points[1];
  assert.deepEqual({mean:point.mean,p95:point.p95,count:point.count},{mean:50,p95:75,count:2});
  const http=report.panels[1].rows[0];
  assert.deepEqual(http.segments.map(segment=>segment.points[1].count),[1,1]);
  assert.deepEqual(integrationDetails(period,'pagamento',new URLSearchParams({
    snapshot:report.snapshot,grupo:http.points[1].id,
  })).statuses,{200:1,503:1});
});
