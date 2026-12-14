import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoEnd, demoStart, defaultRules, evaluate, historyStart, minute, syntheticPayments } from '../src/app/fraud-simulation.ts';

test('demonstração agrupa dois sinais em oito operações com total de R$ 14.800', () => {
  const alerts=evaluate(syntheticPayments,defaultRules,demoStart,demoEnd);
  const aurora=alerts.filter(alert=>alert.entity==='Conta Aurora');
  assert.equal(aurora.length,1);
  assert.equal(aurora[0].operations.length,8);
  assert.equal(aurora[0].amount,14800);
  assert.equal(aurora[0].priority,'Alta');
  assert.equal(aurora[0].operations.at(-1).at-aurora[0].operations[0].at,12*minute);
  assert.deepEqual(aurora[0].evidence.map(entry=>entry.signal),['burst','unusual']);
});

test('limiares, períodos e referências distinguem concentração legítima e histórico insuficiente', () => {
  const alerts=evaluate(syntheticPayments,defaultRules,demoStart,demoEnd);
  const vertex=alerts.find(alert=>alert.entity==='Conta Vértice');
  assert.equal(vertex.operations.length,12);
  assert.equal(new Set(vertex.operations.map(row=>row.payer)).size,12);
  assert.equal(alerts.find(alert=>alert.entity==='Conta Nascente').priority,'Baixa');
  assert.equal(alerts.find(alert=>alert.entity==='Conta Maré').priority,'Média');
  assert.ok(!alerts.some(alert=>['Feira do Lago','Empresa Horizonte'].includes(alert.entity)));
  const updated=defaultRules.map(rule=>rule.id==='burst'?{...rule,limit:9}:rule);
  assert.equal(evaluate(syntheticPayments,updated,demoStart,demoEnd).length,alerts.length-1);
  assert.equal(evaluate(syntheticPayments,defaultRules,demoEnd,demoEnd+minute).length,0);
  assert.ok(demoStart-historyStart>=30*24*60*minute);
});
