import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listPage, paymentIntelligence } from './pix-period.mjs';
import { receivingIntelligence, receivingList } from './pix-receiving-dashboard.mjs';

const period = {start:'2026-12-07T12:00:00Z',end:'2026-12-07T12:15:00Z'};

test('grupos de pagamentos correspondem à listagem e mantêm valores ausentes', () => {
  const make = (id,status,amount) => ({id,status,amount,date:'2026-12-07',initiatedAt:period.start,
    events:[],identifiers:{},payer:id,initiationType:'MANUAL'});
  const records = [make('A','Desconhecida',100),make('B','Não mapeado',null),make('C','Liquidada',40)];
  const report = paymentIntelligence(records,['fonte-parcial']);
  assert.equal(report.primary.length,1);
  assert.equal(report.primary[0].missing,1);
  assert.equal(report.primary[0].value,100);
  for (const row of [...report.summary,...report.primary]) {
    assert.equal(listPage(records,new URLSearchParams(row.filters)).total,row.count);
  }
});

test('créditos, devoluções, causas e lotes apontam para os mesmos itens em Transações', () => {
  const make = (id,attributes) => ({id,startedAt:period.start,initiatedAt:period.start,events:[],
    payer:{ispb:'00000000'},type:'credito',status:'Sem confirmação observada',amount:20,...attributes});
  const records=[
    make('A',{validationResult:1,batchId:'lote-a',batchSize:4}),
    make('B',{validationResult:0,validationReason:'DS04',validationReasonDetail:'Conta encerrada',type:'devolucao',
      status:'Validação negativa',batchId:'lote-a',batchSize:4}),
    make('C',{status:'Crédito registrado',validationResult:1,creditedAt:period.start}),
    make('D',{notificationAt:period.start,initiatedAt:null}),
  ];
  const result={records,period,issues:[]};
  for (const channel of ['principal','secundario']) {
    const {reports}=receivingIntelligence(result,channel);
    for (const report of Object.values(reports)) for (const row of [...report.summary,...report.primary,...report.secondary]) {
      assert.equal(receivingList(result,new URLSearchParams(row.filters),channel).total,row.count,row.label);
    }
    if (channel==='principal') assert.equal(reports.devolucao.secondary[0].label,'Conta encerrada');
    else {
      assert.equal(reports[''].primary.find(row=>row.label==='lote-a').age,900_000);
      assert.equal(reports[''].primary.find(row=>row.filters.categoria==='unknown').age,null);
    }
  }
});
