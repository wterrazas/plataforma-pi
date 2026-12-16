import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyze, institutionRanking, listPage, periodFrom, previousPeriod, summarize, transactionDiagnostics } from './pix-period.mjs';
import { createStageLogCache, queryPix, queryPixSteps, readHttpClientLogs } from './pix-elastic.mjs';

const period = {start:'2026-12-07T12:00:00.000Z',end:'2026-12-07T13:00:00.000Z'};

test('oculta a chave da autenticação e preserva a chave nas chamadas Pix', async () => {
  const hits = ['/APIControleCanais/v1/autenticar','/pix/v1/consultar'].map(path => ({
    _source:{
      '@timestamp':period.start,
      Uri:'https://fixture.test'+path,
      Context:{Request:{BodyString:'{"usuario":"fixture","chave":"valor-de-teste"}'}},
    },
  }));
  const calls = await readHttpClientLogs({
    ...period,base:'http://fixture.test',credentials:'fixture',signal:new AbortController().signal,
    event:{indexPattern:'pix-fixture*',requestId:'fixture'},
    fetcher:async () => Response.json({hits:{hits}}),
  });
  assert.deepEqual(JSON.parse(calls[0].request),{usuario:'fixture',chave:'[Oculto]'});
  assert.equal(JSON.parse(calls[1].request).chave,'valor-de-teste');
});
const record = (id, initiatedAt, status = 'Débito confirmado') => ({
  id, initiatedAt, status, amount:5, complete:false, identifiers:{}, events:[],
});
const params = (de,ate) => new URLSearchParams({de,ate});

test('diagnóstico e filtros usam as mesmas categorias e eliminam evidências repetidas', () => {
  const key = {stage:1,service:'/consultar',startMs:0,durationMs:100,httpStatus:503};
  const qr = {stage:1,service:'/legado/decodificarQRCode',startMs:3,durationMs:15};
  const order = {stage:2,service:'/ordem',startMs:15,durationMs:35,
    httpStatus:502,outboundErrors:2,diagnostic:{warnings:1},responseRecorded:false};
  const rows = [
    {...record('sobreposta',period.start,'Desconhecida'),initiationType:'CHAVE',events:[key,order],recipientDetails:{ispb:'1',nomeISPB:'Banco A'}},
    {...record('decodificacao',period.start,'Liquidada'),initiationType:'QRCODE_DINAMICO',events:[qr],recipientDetails:{ispb:'00000001'}},
    record('sem-etapa',period.start,'Rejeitada'),
  ];
  const groups = transactionDiagnostics(rows);
  assert.deepEqual(groups.map(group=>group.total),[3,1,1,1]);
  const all = groups[0].blocks;
  assert.deepEqual(all.ultimaEtapa.map(item=>item.key),['KEY','NONE','QR']);
  assert.equal(all.ispbRecebedor[0].count,2);
  assert.equal(all.evidencia.find(item=>item.key==='API_HTTP').count,1);
  assert.equal(all.evidencia.length,4);
  for (const {status,blocks} of groups) {
    for (const [dimension,bars] of Object.entries(blocks)) {
      for (const {key,count} of bars) {
        assert.equal(listPage(rows,new URLSearchParams({status,[dimension]:key})).total,count);
      }
    }
  }
});

test('ranking agrupa ISPBs, conserva a participação sobre o total e alinha as séries', () => {
  const previous = previousPeriod(period);
  const coverage = {start:previous.start,end:period.end};
  const pay = (id, initiatedAt, ispb, amount, status = 'Liquidada') => ({
    ...record(id,initiatedAt,status),amount,recipientDetails:{ispb,nomeISPB:id},
  });
  const current = [
    pay('A',period.start,'1',100), pay('A abreviado',period.start,'00000001',30),
    pay('B',period.start,'2',90), pay('C',period.start,'3',40), pay('D',period.start,'4',20),
    pay('E',period.start,'5',10), pay('F',period.start,'6',5),
    pay('Sem ISPB',period.start,'',20), pay('Sem liquidação',period.start,'5',10000,'Desconhecida'),
  ];
  const prior = [pay('A',previous.start,'00000001',65)];
  const ranked = institutionRanking(
    {records:current,summary:summarize(current,period,[],coverage)},
    {records:prior,summary:summarize(prior,previous,[],coverage)},
  );
  assert.deepEqual(ranked.map(item=>[item.ispb,item.value]),[
    ['00000001',130],['00000002',90],['00000003',40],['00000004',20],['00000005',10],
  ]);
  assert.equal(ranked[0].share,130/315);
  assert.equal(ranked[0].previousValue,65);
  assert.equal(ranked[1].previousValue,0);
  assert.deepEqual(ranked[0].series.map(row=>row.value),[130,...Array(ranked[0].series.length-1).fill(0)]);
  assert.equal(ranked[0].previousSeries[0].start,previous.start);
  assert.equal(ranked[0].previousSeries[0].value,65);
});

test('comparação alinha janelas e calcula P95 sobre as jornadas completas de cada recorte', () => {
  const previous = previousPeriod(period);
  assert.deepEqual(previous,{start:'2026-12-07T11:00:00.000Z',end:period.start});
  const rows = Array.from({length:20},(_,index) => ({
    ...record(String(index),index === 19 ? '2026-12-07T12:05:00Z' : period.start,'Liquidada'),
    amount:1.03,complete:true,startedAt:period.start,
    finishedAt:new Date(Date.parse(period.start) + (index+1)*1000).toISOString(),
  }));
  rows.push({...record('incompleta',period.start,'Desconhecida'),startedAt:period.start,finishedAt:period.end});
  const coverage = {start:previous.start,end:period.end};
  const current = summarize(rows,period,[],coverage);
  const prior = summarize([],previous,[],coverage);
  assert.deepEqual(current.metrics,{payments:21,value:20.6,rate:20/21,p95:19000});
  assert.deepEqual(prior.metrics,{payments:0,value:0,rate:null,p95:null});
  assert.equal(current.comparisonSeries[0].p95,19000);
  assert.equal(current.comparisonSeries.find(row=>row.p95===20000).payments,1);
  assert.deepEqual(current.comparisonSeries.map(row=>Date.parse(row.start)-Date.parse(period.start)),
    prior.comparisonSeries.map(row=>Date.parse(row.start)-Date.parse(previous.start)));
  assert(summarize([],period,[],null).comparisonSeries.every(row=>row.payments===null && row.value===null));
});

test('barras de iniciação e drill-down usam os mesmos limites e classificações', () => {
  const window = {start:'2026-12-07T12:01:00Z',end:'2026-12-07T12:14:00Z'};
  const rows = [
    {...record('qr', window.start, 'Liquidada'), initiationType:'QRCODE_DINAMICO', amount:45.67},
    {...record('qr2', '2026-12-07T12:03:09Z'), initiationType:'QRCODE_DINAMICO'},
    {...record('próxima', '2026-12-07T12:03:10Z', 'Liquidada'), initiationType:'QRCODE_DINAMICO'},
    {...record('manual', window.start), initiationType:'MANUAL'},
    {...record('outro', window.start), initiationType:'OUTRO_TIPO'},
    record('sem-tipo', window.start),
  ];
  const summary = summarize(rows,window,[],null);
  assert.equal(summary.initiationSeries.length,6);
  const [bucket, next] = summary.initiationSeries;
  const last = summary.initiationSeries.at(-1);
  assert.equal(last.end,'2026-12-07T12:14:00.000Z');
  assert.equal(bucket.total,5);
  assert.equal(next.total,1);
  assert.deepEqual(bucket.segments.QRCODE_DINAMICO,{count:2,settled:1,settledCents:4567});
  assert.equal(bucket.segments.OTHER.count,1);
  assert.equal(bucket.segments.MANUAL.count,1);
  assert.equal(bucket.segments.UNKNOWN.count,1);
  for (const [type, segment] of Object.entries(bucket.segments)) {
    const list = listPage(rows,new URLSearchParams({iniciacao:type,faixaDe:bucket.start,faixaAte:bucket.end}));
    assert.equal(list.total,segment.count);
    assert.equal(list.rows.filter(row=>row.status==='Liquidada').length,segment.settled);
  }
});

test('ISO com fuso, calendário válido, limites invertidos e duração superior a 30 dias', () => {
  assert.deepEqual(periodFrom(params('2026-12-07T09:00:00-03:00','2026-12-07T10:00:00-03:00')),period);
  assert(periodFrom(params('2026-01-01T00:00Z','2026-12-07T10:00Z')));
  assert.equal(periodFrom(params('2026-02-30T09:00Z','2026-12-07T10:00Z')),null);
  assert.equal(periodFrom(params('2026-12-07T10:00Z','2026-12-07T09:00Z')),null);
  assert.equal(periodFrom(params('2026-12-07T09:00','2026-12-07T10:00Z')),null);
});

test('séries distinguem zero observado, lacuna e falha parcial', () => {
  const rows = [record('sim-1',period.start),record('sim-2','2026-12-07T12:01:00.000Z','outro')];
  const summary = summarize(rows,period,[],period);
  assert.equal(summary.coverage.state,'complete');
  assert.equal(summary.series[1].total,0);
  assert.equal(summary.totals['Não mapeado'],1);
  assert.equal(Object.values(summary.totals).reduce((a,b)=>a+b),2);
  assert.equal(summary.debitValue,5);
  assert.equal(summary.settledValue,0);
  assert.equal(summary.series[0].settled,0);
  assert.equal(summary.first,period.start);
  assert.equal(summarize(rows,period,['fonte-parcial'],period).series[1].total,null);
  assert.equal(summarize(rows,period,[],{...period,start:'2026-12-07T12:30:00Z'}).coverage.state,'partial');
  const empty = summarize([],period,[],null);
  assert.equal(empty.coverage.state,'unknown');
  assert.equal(empty.total,0);
  assert.equal(empty.first,null);
  assert(empty.series.every(bucket=>bucket.total===null));
});

test('paginação estável, filtro e população independente da primeira página', () => {
  const rows = Array.from({length:110},(_,i)=>record('sim-'+String(i).padStart(3,'0'),period.start));
  rows.push(record('unknown',period.start,'Desconhecida'));
  const first = listPage(rows,new URLSearchParams({status:'Débito confirmado',size:100}));
  const last = listPage(rows,new URLSearchParams({status:'Débito confirmado',size:100,page:1}));
  assert.equal(first.total,110);
  assert.equal(first.rows.length,100);
  assert.equal(last.rows.length,10);
  assert.equal(new Set([...first.rows,...last.rows].map(row=>row.id)).size,110);
  assert.equal(summarize(rows,period,[],null).total,111);
});

const orderPath = '/pagamentoinstantaneo-api/legado/requisitarEfetivacaoOrdemPagamento';
function order(id, timestamp, bodyTimestamp = timestamp) {
  const base = {RequestId:id,RequestPath:orderPath};
  const body = '<root><identificadorUnicoTransacao>'+id+'</identificadorUnicoTransacao><tipoIniciacaoPagamento>CHAVE</tipoIniciacaoPagamento><valor>5</valor></root>';
  return [
    {...base,'@timestamp':timestamp,EventId:{Id:1}},
    {...base,'@timestamp':bodyTimestamp,EventId:{Id:3},messageTemplate:'RequestBody: {Body}',Body:body},
  ];
}
function elasticFixture(documents, partial = false) {
  let serial = 0;
  return async (url,init) => {
    if (url.includes('/_search/scroll')) return Response.json({hits:{hits:[]}});
    const body = JSON.parse(init.body);
    const filters = body.query.bool.filter;
    const matched = documents.filter(doc => url.includes(doc.fixtureIndex ?? 'pix-pagamento-instantaneo') && filters.every(filter => {
      if (filter.range) {
        const range = filter.range['@timestamp'];
        return Date.parse(doc['@timestamp'])>=Date.parse(range.gte) && Date.parse(doc['@timestamp'])<Date.parse(range.lt);
      }
      if (filter.term?.['RequestPath.keyword']) return doc.RequestPath===filter.term['RequestPath.keyword'];
      if (filter.term?.['EventId.Id']) return doc.EventId.Id===filter.term['EventId.Id'];
      if (filter.terms?.['EventId.Id']) return filter.terms['EventId.Id'].includes(doc.EventId.Id);
      if (filter.terms?.['RequestId.keyword']) return filter.terms['RequestId.keyword'].includes(doc.RequestId);
      return false;
    }));
    return Response.json({_scroll_id:String(++serial),_shards:{failed:partial && url.includes('pix-autorizador') ? 1 : 0},
      hits:{total:{value:matched.length},hits:matched.map(_source=>({_source,_index:_source.fixtureIndexName}))}});
  };
}

test('correlação inclui início, exclui fim e não reclassifica ordem iniciada antes do recorte', async () => {
  const fetcher = elasticFixture([
    ...order('sim-inicio',period.start).map((row,index)=>({...row,fixtureIndexName:'pix-pagamento-instantaneo-api-00'+(index+1)})),
    ...order('sim-fim',period.end),
    ...order('sim-anterior','2026-12-07T11:59:59Z','2026-12-07T12:00:01Z'),
  ]);
  const progress = [];
  const activities = new Set();
  const result = await queryPix({...period,base:'http://fixture.test',credentials:'fixture',fetcher,
    onProgress: (completed, activity) => { progress.push(completed); activities.add(activity); }});
  assert.equal(progress[0],0);
  assert.equal(progress.at(-1), queryPixSteps);
  assert(progress.every((value,index) => value >= 0 && value <= queryPixSteps &&
    (index === 0 || value >= progress[index - 1])));
  assert(activities.has('Consultando logs no Elasticsearch'));
  assert(activities.has('Consultando os logs das etapas por Request ID'));
  assert(activities.has('Processando e correlacionando as transações'));
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.records.map(row=>row.id),['sim-inicio']);
  assert.deepEqual(result.records[0].events[0].indices,['pix-pagamento-instantaneo-api-001','pix-pagamento-instantaneo-api-002']);
});

test('jornada distingue status da API, erros de chamadas internas e diagnósticos de log', async () => {
  const row = {RequestId:'sim', RequestPath:orderPath, '@timestamp':period.start, EventId:{Id:2}};
  const result = await queryPix({...period,base:'http://fixture.test',credentials:'fixture',fetcher:elasticFixture([
    ...order('sim',period.start),
    {...row,messageTemplate:'{HttpResponseLog:l}',StatusCode:200},
    {...row,messageTemplate:'HTTP Client respondeu',StatusCode:503,level:'Warning'},
    {...row,messageTemplate:'Duration: {Duration}ms',Duration:15.5,TraceId:'123456789abcdef0123456789abcdef0'},
    {...row,level:'Error',ExceptionDetail:{Type:'System.TimeoutException'}},
  ])});
  const [event] = result.records[0].events;
  assert.equal(event.httpStatus,200);
  assert.equal(event.outboundErrors,1);
  assert.equal(event.loggedDurationMs,15.5);
  assert.deepEqual(event.diagnostic,{warnings:1,errors:1,exception:'System.TimeoutException'});
  assert.equal(event.traceId,'123456789abcdef0123456789abcdef0');
});

test('metadados resumidos preservam os limites e as evidências da jornada', async () => {
  const finished = '2026-12-07T12:00:09.000Z';
  const evidence = {RequestId:'compacto', RequestPath:orderPath, '@timestamp':period.start,
    EventId:{Id:2}, messageTemplate:'HTTP Client respondeu', StatusCode:503, level:'Warning'};
  const fetcher = elasticFixture([...order('compacto',period.start),evidence]);
  let compactSearches = 0;
  const result = await queryPix({...period,base:'http://fixture.test',credentials:'fixture',
    fetcher: (url,init) => {
      const body = JSON.parse(init.body);
      if (!body.post_filter) return fetcher(url,init);
      compactSearches++;
      return Response.json({
        hits:{total:{value:1},hits:[{_source:evidence}]},
        aggregations:{requests:{sum_other_doc_count:0,buckets:[{
          key:'compacto',doc_count:5,first:{value:Date.parse(period.start)},last:{value:Date.parse(finished)},
          inbound:{first:{value:Date.parse(period.start)}},response:{last:{value:Date.parse(finished)}},
          indexes:{sum_other_doc_count:0,buckets:[{key:'pix-pagamento-instantaneo-test'}]},
          evidence:{doc_count:1},
        }]}},
      });
    },
  });
  assert.equal(compactSearches,1);
  assert.deepEqual(result.issues,[]);
  const [event] = result.records[0].events;
  assert.equal(event.durationMs,9000);
  assert.equal(event.responseRecorded,true);
  assert.equal(event.outboundErrors,1);
  assert.deepEqual(event.diagnostic,{warnings:1,errors:0});
  assert.ok(event.indices.includes('pix-pagamento-instantaneo-test'));
});

test('janela móvel reaproveita os logs anteriores sem incluir pagamentos fora do novo período', async () => {
  const stageCache = createStageLogCache();
  const source = elasticFixture([
    ...order('fora', '2026-12-07T12:00:02Z'),
    ...order('reaproveitado', '2026-12-07T12:10:00Z'),
    ...order('novo', '2026-12-07T13:01:00Z'),
  ]);
  const windows = [];
  const options = {base:'http://fixture.test',credentials:'fixture',stageCache,
    fetcher: (url,init) => {
      const filters = JSON.parse(init.body).query?.bool.filter;
      if (filters?.some(filter => filter.term?.['RequestPath.keyword'] === orderPath)) {
        windows.push(filters[0].range['@timestamp']);
      }
      return source(url,init);
    },
  };
  await queryPix({...period,...options});
  windows.length = 0;
  const result = await queryPix({...options,start:'2026-12-07T12:02:00Z',end:'2026-12-07T13:02:00Z'});
  assert.deepEqual(result.issues,[]);
  assert.deepEqual(result.records.map(row => row.id).sort(),['novo','reaproveitado']);
  assert.deepEqual(windows,[{gte:period.end,lt:'2026-12-07T13:02:00.000Z'}]);
});

test('decodificação de QR Code preenche a etapa 1 quando não há consulta de chave', async () => {
  const qrPath = '/iniciacaopagamentopix-api/legado/decodificarQRCode';
  const keyPath = '/chaveenderecamento-api/legado/consultar';
  const firstResponse = (id, field, path, index) => ({
    RequestId: index + '-' + id,
    RequestPath: path,
    fixtureIndex: index,
    fixtureIndexName: index + '-api-001',
    '@timestamp': period.start,
    EventId: {Id: 4},
    messageTemplate: 'ResponseBody: {Body}',
    Body: '<root><codigo>0</codigo><' + field + '>' + id + '</' + field + '></root>',
  });
  const qr = id => firstResponse(id, 'endToEndId', qrPath, 'pix-iniciacao');
  const qrOrder = (id, type) => order(id, '2026-12-07T12:00:01Z').map(row =>
    row.Body ? {...row, Body: row.Body.replace('CHAVE', type)} : row);
  const result = await queryPix({
    ...period, base: 'http://fixture.test', credentials: 'fixture',
    fetcher: elasticFixture([
      ...qrOrder('estatico', 'QRCODE_ESTATICO'),
      ...qrOrder('dinamico', 'QRCODE_DINAMICO'),
      qr('estatico'), qr('dinamico'), qr('com-chave'), qr('avulso'),
      {...qr('estatico'), EventId: {Id: 3}, messageTemplate: 'RequestBody: {Body}{Status}', Body: '<request/>'},
      ...order('com-chave', '2026-12-07T12:00:01Z'),
      firstResponse('com-chave', 'identificadorUnicoTransacao', keyPath, 'pix-chave-enderecamento'),
    ]),
  });
  assert.equal(result.records.length, 3);
  assert.equal(result.counts.matched[0], 3);
  for (const id of ['estatico', 'dinamico']) {
    const record = result.records.find(row => row.id === id);
    const [first] = record.events;
    assert.equal(record.startedAt, period.start);
    assert.equal(first.stage, 1);
    assert.equal(first.service, qrPath);
    assert.equal(first.indexPattern, 'pix-iniciacao*');
    assert.deepEqual(first.indices, ['pix-iniciacao-api-001']);
    const bodies = result.payloads[qrPath + '#' + first.requestId];
    assert.equal(bodies.response, qr(id).Body);
    if (id === 'estatico') assert.equal(bodies.request, '<request/>');
  }
  assert.deepEqual(result.records.find(row => row.id === 'com-chave').events.map(event => event.service), [keyPath, orderPath]);
});

test('fonte parcial e fonte indisponível são estados diferentes de vazio', async () => {
  const query = { ...period,base:'http://fixture.test',credentials:'fixture' };
  const result = await queryPix({...query,fetcher:elasticFixture(order('sim-inicio',period.start),true)});
  assert(result.issues.includes('fonte-parcial'));
  assert.equal(result.records.length,1);
  const empty = await queryPix({...query,fetcher:elasticFixture([])});
  assert.deepEqual(empty.issues,[]);
  assert.deepEqual(empty.records,[]);
  await assert.rejects(queryPix({...query,fetcher:async()=>new Response(null,{status:503})}),/Fonte indisponível/);
});

test('limite de documentos é sinalizado mesmo em consulta muito ampla', async () => {
  const result = await queryPix({
    ...period, start:'2026-09-01T00:00:00.000Z',base:'http://fixture.test',credentials:'fixture',
    maxDocuments:1,fetcher:elasticFixture(order('sim-inicio',period.start)),
  });
  assert(result.issues.includes('limite-de-processamento'));
});

test('pivô e coortes consideram a população do período', () => {
  const rows = [
    {...record('a',period.start),payer:'Simulado A',date:'2026-11-07'},
    {...record('b',period.start,'Desconhecida'),payer:'Simulado A',date:'2026-12-07'},
    {...record('c',period.start),payer:'Simulado B',date:'2026-12-07'},
  ];
  const result = analyze(rows);
  assert.equal(result.pivot[0].total,2);
  assert.equal(result.pivot[0].debit,1);
  assert.equal(result.pivot[0].unknown,1);
  assert.equal(result.cohorts[0].returning,1);
  assert.equal(result.cohorts[1].returning,0);
});

test('sucesso do passo 5 comprova liquidação e permanece no indicador de débito', async () => {
  const time = '2026-12-07T12:10:00Z';
  const payment = order('sim-liquidado',time);
  const orderResponse = {...payment[0],EventId:{Id:4},messageTemplate:'ResponseBody: {Body}',
    Body:'<root><codigo>0</codigo><identificadorUnicoTransacaoAutorizador>sim-auto</identificadorUnicoTransacaoAutorizador></root>'};
  const debitBase = {fixtureIndex:'pix-autorizador',RequestId:'sim-debito','@timestamp':'2026-12-07T12:11:00Z',
    RequestPath:'/autorizador-api/legado/efetivarDebitoOrdemPagamento'};
  const debitRequest = {...debitBase,EventId:{Id:3},messageTemplate:'RequestBody: {Body}',
    Body:'<root><identificadorUnicoTransacaoOriginal>sim-liquidado</identificadorUnicoTransacaoOriginal></root>'};
  const debitResponse = {...debitBase,EventId:{Id:4},messageTemplate:'ResponseBody: {Body}',
    Body:'<root><codigo>0</codigo><identificadorUnicoTransacaoAutorizador>sim-auto</identificadorUnicoTransacaoAutorizador></root>'};
  const query = {...period,base:'http://fixture.test',credentials:'fixture'};
  const result = await queryPix({...query,fetcher:elasticFixture([...payment,orderResponse,debitRequest,debitResponse])});
  assert.equal(result.records[0].status,'Liquidada');
  const summary = summarize(result.records,period,[],null);
  assert.equal(summary.totals.Liquidada,1);
  assert.equal(summary.totals['Débito confirmado'],0);
  assert.equal(summary.debitConfirmed,1);
  assert.equal(summary.debitValue,5);
  assert.equal(summary.settledValue,5);
  assert.equal(summary.months[0].settledValue,5);
  assert.equal(summary.series.find(bucket=>bucket.total===1).settled,1);
  assert.equal(listPage(result.records,new URLSearchParams({status:'Liquidada'})).total,1);
  assert.equal(analyze(result.records).pivot[0].debit,1);
  const noDebit = await queryPix({...query,fetcher:elasticFixture([...payment,orderResponse,debitRequest,
    {...debitResponse,Body:debitResponse.Body.replace('sim-auto','sim-outro')}])});
  assert.equal(noDebit.records[0].status,'Desconhecida');
  const nearEnd = '2026-12-07T12:59:58Z';
  const later = '2026-12-07T13:00:02Z';
  const boundary = [
    ...order('sim-liquidado',nearEnd), {...orderResponse,'@timestamp':nearEnd},
    {...debitRequest,'@timestamp':period.end}, {...debitResponse,'@timestamp':later},
    ...order('fora-do-periodo','2026-12-07T13:00:01Z'),
  ];
  const early = await queryPix({...query,observedAt:Date.parse('2026-12-07T13:00:01Z'),fetcher:elasticFixture(boundary)});
  assert.deepEqual(early.records.map(row=>row.status),['Aguardando confirmação']);
  const late = await queryPix({...query,observedAt:Date.parse('2026-12-07T13:05:00Z'),fetcher:elasticFixture(boundary)});
  assert.deepEqual(late.records.map(row=>row.status),['Liquidada']);
  assert.equal(late.records[0].confirmedAt,'2026-12-07T13:00:02.000Z');
  assert.equal(listPage(late.records,new URLSearchParams({status:'Liquidada'})).total,1);
});

test('pivô soma centavos por pagador e resultado, mesmo quando falta o valor', () => {
  const payer = 'Simulado';
  const row = (id,status,amount) => ({...record(id,period.start,status),date:'2026-12-07',payer,amount});
  const [first] = analyze([
    row('a','Liquidada',1.1),row('b','Liquidada',2.2),row('c','Desconhecida',10),
    row('d','Não mapeado',0.01),row('e','Rejeitada',5),row('f','Desconhecida',null),
  ]).pivot;
  assert.deepEqual([first.total,first.settled,first.unknown],[6,2,3]);
  assert.deepEqual([first.totalValue,first.settledValue,first.unknownValue],[18.31,3.3,10.01]);
});
