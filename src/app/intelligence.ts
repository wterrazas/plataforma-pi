import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataGrid, DataGridRows } from './data-grid';
import { PixLoading } from './loading';
import { PeriodPicker, PixPeriod, QueriedPeriod, TransactionKindPicker, diagnosticStages,
  initiationLabels, issueMessage, transactionKind, transactionKinds } from './pix-period';
import { formatBRL } from './transactions';

interface Metric {
  label:string; detail?:string; count:number; value?:number|null; missing?:number;
  share?:number; size?:number|null; age?:number|null; filters:Record<string,string>;
}
interface Report {
  total:number; summary:Metric[]; primary:Metric[]; secondary:Metric[];
  pivot:{payer:string;total:number;totalValue:number;share:number;missing:number;settled:number;unknown:number}[];
}
type Analysis = Report & {issues:string[]} | {issues:string[];reports:Record<string,Report>};

@Component({
  imports:[RouterLink,PeriodPicker,PixLoading,QueriedPeriod,TransactionKindPicker,DataGrid,DataGridRows],
  templateUrl:'./intelligence.html',
  styles:`
    .analysis-summary { grid-template-columns:repeat(auto-fit,minmax(min(100%,165px),1fr)); margin-block:16px; }
    .analysis-summary a { color:inherit; overflow-wrap:anywhere; }
    .analysis-tabs { display:flex; flex-wrap:wrap; border-bottom:1px solid var(--line); background:var(--soft); }
    .analysis-tabs button { border:0; border-bottom:2px solid transparent; padding:10px 14px; background:transparent; color:var(--text); }
    .analysis-tabs button[aria-selected=true] { border-bottom-color:var(--primary); background:var(--card); color:var(--primary); }
    .analysis-rows { list-style:none; margin:0; padding:0; }
    .analysis-rows a { display:grid; grid-template-columns:minmax(0,1.3fr) minmax(36px,1fr) auto; gap:8px; align-items:center;
      padding:8px; border-bottom:1px solid var(--line); color:var(--text); text-decoration:none; overflow-wrap:anywhere; }
    .analysis-rows a:is(:hover,:focus-visible) { background:var(--soft); }
    .analysis-rows small { display:block; }
    .analysis-rows progress { width:100%; height:8px; accent-color:var(--primary); }
    .analysis-number { text-align:end; }
    .payer-name { color:var(--text); text-decoration:none; }
    @media(max-width:560px) {
      .analysis-rows a { grid-template-columns:minmax(0,1fr) auto; }
      .analysis-rows progress { grid-column:1/-1; grid-row:2; }
    }
  `,
})
export class Intelligence {
  protected readonly period=inject(PixPeriod);
  readonly tipoTransacao=input<string>();
  protected readonly kind=computed(()=>transactionKind(this.tipoTransacao()));
  protected readonly choice=linkedSignal(()=>this.kind());
  protected readonly kindLabel=computed(()=>{
    const kind=this.kind();
    return kind?transactionKinds[kind]:'';
  });
  protected readonly result=this.period.watch<Analysis>(
    ()=>this.kind()==='pagamento'?'analise':'recebimentos/'+this.kind()+'/analise',
    ()=>this.kind()?{inteligencia:1}:null,
  );
  protected readonly reportType=linkedSignal({source:()=>this.period.period(),computation:()=>''});
  protected readonly tab=linkedSignal({source:()=>this.period.period(),computation:()=>0});
  protected readonly order=signal('count');
  protected readonly tabs=computed(()=>[
    this.kind()==='pagamento'?'Etapa e forma de iniciação':this.kind()==='principal'?'Instituição de origem':'Pendências por lote',
    this.kind()==='pagamento'?'Concentração':this.kind()==='principal'?'Causas de validação negativa':'Situações de espera',
  ]);
  protected readonly report=computed(()=>{
    const state=this.result();
    if (!this.kind() || state.status!=='ready') return null;
    return 'reports' in state.data ? state.data.reports[this.reportType()] : state.data;
  });
  protected readonly rows=computed(()=>{
    const report=this.report();
    if (!report) return [];
    const rows=this.tab()===0?report.primary:report.secondary;
    const sort=this.order();
    const metric=(row:Metric)=>sort==='value'?row.value??-Infinity:sort==='share'?row.share??0:sort==='age'?row.age??-1:row.count;
    return [...rows].sort((a,b)=>metric(b)-metric(a)||a.label.localeCompare(b.label,'pt-BR'));
  });
  protected readonly pivotRows=computed(()=>{
    const pivot=this.report()?.pivot ?? [];
    const sort=this.order();
    const metric=(row:Report['pivot'][number])=>sort==='value'
      ? row.missing===row.total?-Infinity:row.totalValue
      : sort==='share'?row.share:row.total;
    return [...pivot].sort((a,b)=>metric(b)-metric(a)||a.payer.localeCompare(b.payer,'pt-BR')).slice(0,25);
  });
  protected readonly amount=formatBRL;
  protected readonly digits=new Intl.NumberFormat('pt-BR');
  protected readonly percent=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
  protected readonly issue=issueMessage;
  protected link(filters:Record<string,string>) { return {...this.period.period(),tipoTransacao:this.kind(),...filters}; }
  protected label(row:Metric) { return this.kind()==='pagamento' && this.tab()===0 ? diagnosticStages[row.label] ?? row.label : row.label; }
  protected detail(row:Metric) {
    return this.kind()==='pagamento' && this.tab()===0 ? initiationLabels[row.detail as keyof typeof initiationLabels] ?? row.detail : row.detail;
  }
  protected age(value:number) {
    const minutes=Math.floor(value/60_000), seconds=Math.floor(value/1000)%60;
    return minutes>=60 ? `${Math.floor(minutes/60)} h ${minutes%60} min` : `${minutes} min ${seconds} s`;
  }
  protected changeTab(tab:number) { this.tab.set(tab); this.order.set('count'); }
  protected navigateTabs(event:KeyboardEvent) {
    const target={ArrowLeft:1-this.tab(),ArrowRight:1-this.tab(),Home:0,End:1}[event.key];
    if(target===undefined)return;
    event.preventDefault();
    this.changeTab(target);
    (event.currentTarget as HTMLElement).querySelectorAll('button')[target]?.focus();
  }
}
