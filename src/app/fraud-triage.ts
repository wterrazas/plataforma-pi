import { Component, Injector, afterNextRender, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { DataGrid, DataGridRows } from './data-grid';
import { PeriodPicker, PixPeriod, QueriedPeriod, TransactionKindPicker, issueMessage, transactionKind, transactionKinds } from './pix-period';
import { PixLoading } from './loading';
import { RouterLink } from '@angular/router';
import { formatBRL } from './transactions';
import { Alert, Payment, Rule, Signal, defaultRules, evaluate, minute } from './fraud-simulation';

interface Observation { rows:Payment[]; excluded:number; issues:string[] }
const zone='America/Belem';
const time=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,dateStyle:'short',timeStyle:'medium'});
const clock=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,hour:'2-digit',minute:'2-digit'});
const calendar=new Intl.DateTimeFormat('pt-BR',{timeZone:zone,day:'2-digit',month:'2-digit',year:'numeric'});
const ruleNames=Object.fromEntries(defaultRules.map(rule=>[rule.id,rule.label]));
function daily(alerts:Alert[]) {
  const counts=new Map<string,number>();
  for(const a of alerts) {
    const key=calendar.format(a.at);
    counts.set(key,(counts.get(key)??0)+1);
  }
  return [...counts].sort(([a],[b])=>a.split('/').reverse().join('').localeCompare(b.split('/').reverse().join('')));
}

@Component({
  imports:[DataGrid,DataGridRows,PeriodPicker,QueriedPeriod,TransactionKindPicker,PixLoading,RouterLink],
  templateUrl:'./fraud-triage.html',
  styleUrl:'./fraud-triage.css',
})
export class FraudTriage {
  private readonly injector=inject(Injector);
  private readonly document=inject(DOCUMENT);
  protected readonly tabs=['Alertas','Padrões','Regras e simulação'];
  protected readonly tab=signal(0);
  protected readonly ruleNames=ruleNames;
  protected readonly money=formatBRL;
  protected readonly date=(value:number)=>time.format(value);
  protected readonly iso=(value:number)=>new Date(value).toISOString();
  protected readonly pixPeriod=inject(PixPeriod);
  readonly tipoTransacao=input<string>();
  protected readonly kind=computed(()=>transactionKind(this.tipoTransacao()));
  protected readonly choice=linkedSignal(()=>this.kind());
  protected readonly kindLabel=computed(()=>{const kind=this.kind();return kind?transactionKinds[kind]:'';});
  protected readonly period=computed(()=>({start:Date.parse(this.pixPeriod.period().de),end:Date.parse(this.pixPeriod.period().ate)}));
  private readonly referencePeriod=computed(()=>{const end=this.period().start;return {de:this.iso(end-60*minute),ate:this.iso(end),periodo:'personalizado'};});
  private readonly endpoint=()=>this.kind()==='pagamento'?'analise':'recebimentos/'+this.kind()+'/analise';
  protected readonly observed=this.pixPeriod.watch<Observation>(this.endpoint,()=>this.kind()?{observacao:1}:null);
  protected readonly reference=this.pixPeriod.watch<Observation>(this.endpoint,()=>this.kind()?{observacao:1}:null,this.referencePeriod);
  protected readonly ready=computed(()=>this.observed().status==='ready'&&this.reference().status!=='loading');
  protected readonly issues=computed(()=>{const current=this.observed(),reference=this.reference();return [...new Set([
    ...(current.status==='ready'?current.data.issues:[]),...(reference.status==='ready'?reference.data.issues:[])])];});
  protected readonly issue=issueMessage;
  protected readonly excluded=computed(()=>{const current=this.observed();return current.status==='ready'?current.data.excluded:0;});
  protected readonly priority=signal('');
  protected readonly signalFilter=signal('');
  protected readonly hour=signal<number|null>(null);
  protected readonly focused=signal<Alert|null>(null);
  protected readonly transaction=signal<Payment|null>(null);
  protected readonly applied=signal(defaultRules);
  protected readonly draft=signal(defaultRules);
  protected readonly validRules=computed(()=>this.draft().every(rule=>Number.isInteger(rule.limit)&&rule.limit>=1));
  protected readonly simulationRule=signal<Signal|'all'>('all');
  protected readonly compare=linkedSignal<{kind:string; period:ReturnType<PixPeriod['period']>}, {before:Alert[];after:Alert[]}|null>({
    source:()=>({kind:this.kind(),period:this.pixPeriod.period()}),
    computation:()=>null,
  });
  protected readonly alerts=computed(()=>this.evaluateRules(this.applied()));
  protected readonly queue=computed(()=>this.alerts().filter(alert=>
    (!this.priority()||alert.priority===this.priority()) &&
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
    return {total:alerts.length,high:alerts.filter(alert=>alert.priority==='Alta').length,
      observed:alerts.filter(alert=>alert.evidence.every(item=>item.weak)).length};
  });
  protected readonly changes=computed(()=>{
    const comparison=this.compare();
    if(!comparison)return null;
    const before=new Map(comparison.before.map(alert=>[alert.id,alert]));
    const after=new Map(comparison.after.map(alert=>[alert.id,alert]));
    return {entered:comparison.after.filter(alert=>!before.has(alert.id)),
      exited:comparison.before.filter(alert=>!after.has(alert.id)),daysBefore:daily(comparison.before),daysAfter:daily(comparison.after)};
  });
  private evaluateRules(rules:Rule[], which:Signal|'all'='all') {
    const {start,end}=this.period();
    const current=this.observed(), earlier=this.reference();
    if(!this.kind()||current.status!=='ready'||earlier.status==='loading')return [];
    const historical=earlier.status==='ready'&&!earlier.data.issues.length?earlier.data.rows:[];
    return evaluate([...historical,...current.data.rows],which==='all'?rules:rules.filter(rule=>rule.id===which),start,end,true);
  }

  protected priorityBadge(alert:Alert) { return alert.priority==='Alta'?'badge danger':alert.priority==='Média'?'badge warning':'badge gray'; }
  protected resetFilters() { this.priority.set('');this.signalFilter.set('');this.hour.set(null); }
  protected showQueue(filters:{priority?:string;signal?:string;hour?:number}={}) {
    this.resetFilters();this.priority.set(filters.priority??'');this.signalFilter.set(filters.signal??'');
    this.hour.set(filters.hour??null);this.tab.set(0);
  }
  protected moveTab(event:KeyboardEvent) {
    const index={ArrowRight:(this.tab()+1)%3,ArrowLeft:(this.tab()+2)%3,Home:0,End:2}[event.key];
    if(index===undefined)return;
    event.preventDefault();this.tab.set(index);
    (event.currentTarget as HTMLElement).querySelectorAll('button')[index]?.focus();
  }
  protected open(alert:Alert) {
    this.focused.set(alert);this.transaction.set(null);
    afterNextRender(()=>{
      const modal=this.document.getElementById('fraud-alert-dialog') as HTMLDialogElement|null;
      if(modal&&!modal.open)modal.showModal();
    },{injector:this.injector});
  }
  protected close() {
    this.focused.set(null);this.transaction.set(null);
  }
  protected detailLink(row:Payment) {
    const kind=this.kind();
    return kind==='pagamento'?['/transacoes',row.id]:['/recebimentos',kind,'transacoes',row.id];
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
