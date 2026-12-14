import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { DataGrid, DataGridRows } from './data-grid';
import { localInput, localInstant } from './pix-period';
import { formatBRL } from './transactions';
import { Alert, Payment, Review, Rule, Signal, defaultRules, demoEnd, demoStart, evaluate, fixtureReviews,
  historyStart, minute, syntheticPayments } from './fraud-simulation';

interface ReviewEntry { status:Review; reason:string; at:number }
interface Case { reference:string; reason:string }
const zone='America/Belem';
const time=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,dateStyle:'short',timeStyle:'medium'});
const clock=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,hour:'2-digit',minute:'2-digit'});
const calendar=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,day:'2-digit',month:'2-digit',year:'numeric'});
const ruleNames=Object.fromEntries(defaultRules.map(rule=>[rule.id,rule.label]));
const statuses:Review[]=['Pendente','Confirmada na simulação','Descartada','Inconclusiva'];
const demoAlerts=evaluate(syntheticPayments,defaultRules,demoStart,demoEnd);
const initialReviews=Object.fromEntries(demoAlerts.flatMap(alert=>{
  const status=fixtureReviews[alert.entity];
  return status ? [[alert.id,[{status,reason:'Desfecho fictício preparado para a demonstração.',at:alert.at+30*minute}]]] : [];
}));

function session<T>(key:string, fallback:T):T {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; }
}
function save<T>(key:string,value:T) {
  try { sessionStorage.setItem(key,JSON.stringify(value)); } catch { /* A tela continua disponível sem armazenamento. */ }
}
function daily(alerts:Alert[]) {
  const counts=new Map<string,number>();
  for(const a of alerts) {
    const key=calendar.format(a.at);
    counts.set(key,(counts.get(key)??0)+1);
  }
  return [...counts].sort(([a],[b])=>a.split('/').reverse().join('').localeCompare(b.split('/').reverse().join('')));
}

@Component({
  imports:[DataGrid,DataGridRows],
  templateUrl:'./fraud-triage.html',
  styleUrl:'./fraud-triage.css',
})
export class FraudTriage {
  private readonly injector=inject(Injector);
  private readonly document=inject(DOCUMENT);
  protected readonly tabs=['Alertas','Padrões','Regras e simulação'];
  protected readonly tab=signal(0);
  protected readonly statuses=statuses;
  protected readonly ruleNames=ruleNames;
  protected readonly money=formatBRL;
  protected readonly date=(value:number)=>time.format(value);
  protected readonly iso=(value:number)=>new Date(value).toISOString();
  protected readonly period=signal({start:demoStart,end:demoEnd});
  protected readonly start=signal(localInput(demoStart,zone));
  protected readonly end=signal(localInput(demoEnd,zone));
  protected readonly earliest=localInput(historyStart,zone);
  protected readonly periodError=signal(false);
  protected readonly priority=signal('');
  protected readonly status=signal('');
  protected readonly signalFilter=signal('');
  protected readonly hour=signal<number|null>(null);
  protected readonly focused=signal<Alert|null>(null);
  protected readonly transaction=signal<Payment|null>(null);
  protected readonly reason=signal('');
  protected readonly decision=signal<Review>('Inconclusiva');
  protected readonly applied=signal(defaultRules);
  protected readonly draft=signal(defaultRules);
  protected readonly validRules=computed(()=>this.draft().every(rule=>Number.isInteger(rule.limit)&&rule.limit>=1));
  protected readonly simulationRule=signal<Signal|'all'>('all');
  protected readonly compare=signal<{before:Alert[];after:Alert[]}|null>(null);
  protected readonly reviews=signal<Partial<Record<string,ReviewEntry[]>>>(session('pix-fraud-demo-reviews-v1',initialReviews));
  protected readonly cases=signal<Partial<Record<string,Case>>>(session('pix-fraud-demo-cases-v1',{}));
  protected readonly alerts=computed(()=>this.evaluateRules(this.applied()));
  protected readonly queue=computed(()=>this.alerts().filter(alert=>
    (!this.priority()||alert.priority===this.priority()) &&
    (!this.status()||this.reviewOf(alert)===this.status()) &&
    (!this.signalFilter()||alert.evidence.some(evidence=>evidence.signal===this.signalFilter())) &&
    (this.hour()===null||Math.floor(alert.at/(60*minute))===this.hour())));
  protected readonly contributions=computed(()=>defaultRules.map(rule=>({id:rule.id,label:rule.label,
    count:this.alerts().filter(alert=>alert.evidence.some(evidence=>evidence.signal===rule.id)).length})));
  protected readonly totalSignals=computed(()=>this.contributions().reduce((sum,row)=>sum+row.count,0));
  protected readonly evolution=computed(()=>{
    const hours=new Map<number,number>();
    for(const alert of this.alerts()) {
      const hour=Math.floor(alert.at/(60*minute));
      hours.set(hour,(hours.get(hour)??0)+1);
    }
    const start=Math.floor(this.period().start/(60*minute)), end=Math.ceil(this.period().end/(60*minute));
    const ids=end-start<=24?Array.from({length:end-start},(_,index)=>start+index):[...hours.keys()].sort((a,b)=>a-b);
    return ids.map(id=>({id,count:hours.get(id)??0,label:(end-start>24?calendar.format(id*60*minute)+' ':'')+clock.format(id*60*minute)}));
  });
  protected readonly peak=computed(()=>Math.max(1,...this.evolution().map(row=>row.count)));
  protected readonly summary=computed(()=>{
    const alerts=this.alerts();
    return {total:alerts.length,pending:alerts.filter(alert=>this.reviewOf(alert)==='Pendente').length,
      high:alerts.filter(alert=>alert.priority==='Alta').length,
      reviewed:alerts.filter(alert=>this.reviewOf(alert)!=='Pendente').length};
  });
  protected readonly changes=computed(()=>{
    const comparison=this.compare();
    if(!comparison)return null;
    const before=new Map(comparison.before.map(alert=>[alert.id,alert]));
    const after=new Map(comparison.after.map(alert=>[alert.id,alert]));
    return {entered:comparison.after.filter(alert=>!before.has(alert.id)),
      exited:comparison.before.filter(alert=>!after.has(alert.id)),daysBefore:daily(comparison.before),daysAfter:daily(comparison.after)};
  });
  protected readonly reviewCounts=computed(()=>{
    const source=this.compare()?.after??this.evaluateRules(this.applied(),this.simulationRule());
    return statuses.filter(status=>status!=='Pendente').map(label=>({label,count:source.filter(alert=>this.reviewOf(alert)===label).length}));
  });
  protected readonly comparisons=computed(()=>['Empresa Horizonte','Feira do Lago'].map(entity=>({
    entity,rows:syntheticPayments.filter(row=>row.at>=this.period().start&&row.at<this.period().end&&(row.payer===entity||row.receiver===entity)),
    flagged:this.alerts().some(alert=>alert.entity===entity),
  })));

  private evaluateRules(rules:Rule[], which:Signal|'all'='all') {
    const {start,end}=this.period();
    return evaluate(syntheticPayments,which==='all'?rules:rules.filter(rule=>rule.id===which),start,end);
  }

  protected reviewOf(alert:Alert) { return this.reviews()[alert.id]?.at(-1)?.status??'Pendente'; }
  protected priorityBadge(alert:Alert) { return alert.priority==='Alta'?'badge danger':alert.priority==='Média'?'badge warning':'badge gray'; }
  protected reviewBadge(alert:Alert) {
    const status=this.reviewOf(alert);
    return status==='Confirmada na simulação'?'badge success':status==='Pendente'?'badge warning':'badge gray';
  }
  protected setPeriod(event:Event) {
    event.preventDefault();
    const start=localInstant(this.start(),zone), end=localInstant(this.end(),zone);
    this.periodError.set(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||start<historyStart);
    if(this.periodError())return;
    this.period.set({start,end});this.resetFilters();this.compare.set(null);
  }
  protected restorePeriod() {
    this.start.set(localInput(demoStart,zone));this.end.set(localInput(demoEnd,zone));
    this.period.set({start:demoStart,end:demoEnd});this.periodError.set(false);this.resetFilters();this.compare.set(null);
  }
  protected resetFilters() { this.priority.set('');this.status.set('');this.signalFilter.set('');this.hour.set(null);this.focused.set(null); }
  protected showQueue(filters:{priority?:string;status?:string;signal?:string;hour?:number}={}) {
    this.resetFilters();this.priority.set(filters.priority??'');this.status.set(filters.status??'');
    this.signalFilter.set(filters.signal??'');this.hour.set(filters.hour??null);this.tab.set(0);
  }
  protected moveTab(event:KeyboardEvent) {
    const index={ArrowRight:(this.tab()+1)%3,ArrowLeft:(this.tab()+2)%3,Home:0,End:2}[event.key];
    if(index===undefined)return;
    event.preventDefault();this.tab.set(index);
    (event.currentTarget as HTMLElement).querySelectorAll('button')[index]?.focus();
  }
  protected open(alert:Alert) {
    this.focused.set(alert);this.transaction.set(null);this.reason.set('');
    const status=this.reviewOf(alert);
    this.decision.set(status==='Pendente'?'Inconclusiva':status);
    afterNextRender(()=>this.document.getElementById('fraud-detail')?.focus(),{injector:this.injector});
  }
  protected chooseDecision(value:string) {
    const decision=statuses.find(status=>status===value);
    if(decision)this.decision.set(decision);
  }
  protected recordReview(event:Event, alert:Alert) {
    event.preventDefault();
    const reason=this.reason().trim();
    if(!reason)return;
    this.reviews.update(previous=>({...previous,[alert.id]:[...(previous[alert.id]??[]),
      {status:this.decision(),reason,at:Date.now()}]}));
    save('pix-fraud-demo-reviews-v1',this.reviews());this.reason.set('');
  }
  protected openCase(alert:Alert) {
    if(this.cases()[alert.id])return;
    this.cases.update(previous=>({...previous,[alert.id]:{reference:'INV-SIM-'+String(Object.keys(previous).length+1).padStart(3,'0'),
      reason:this.reason().trim()||'Investigação simulada aberta a partir do alerta.'}}));
    save('pix-fraud-demo-cases-v1',this.cases());
  }
  protected updateRule(id:Signal, change:Partial<Pick<Rule,'active'|'limit'>>) {
    this.draft.update(rules=>rules.map(rule=>rule.id===id?{...rule,...change}:rule));
  }
  protected selectSimulation(rule:string) { this.simulationRule.set(rule as Signal|'all');this.compare.set(null); }
  protected simulate(event:Event) {
    event.preventDefault();
    if(!this.validRules())return;
    const which=this.simulationRule();
    this.compare.set({before:this.evaluateRules(this.applied(),which),after:this.evaluateRules(this.draft(),which)});
  }
  protected applyRules() {
    if(!this.validRules())return;
    this.applied.set(this.draft().map(rule=>({...rule})));this.resetFilters();
  }
}
