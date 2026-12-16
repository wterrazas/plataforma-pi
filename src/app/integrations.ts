import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { DecimalPipe, PercentPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { PixLoading } from './loading';
import { ReceivingTrend, ReceivingTrendSeries } from './receiving-trend';
import { issueMessage, PeriodPicker, PixPeriod, QueriedPeriod, transactionKind, TransactionKindPicker, transactionKinds } from './pix-period';

interface Point { id: string; count: number; mean?: number|null; p95?: number|null }
interface Segment { id: string; label: string; count: number; points?: Point[] }
interface Metric extends Segment { mean?: number; p95?: number; batches?: number; segments?: Segment[] }
interface Panel { title: string; description: string; unit: 'ms' | 'count' | 'http'; rows: Metric[] }
interface Report { panels: Panel[]; issues: string[]; outboundPartial: boolean; snapshot: string; windows: {start:string;end:string}[] }
interface Entry { id: string; requestId?: string; at?: string; status?: number; ms?: number; attempts?: number; batch?: string; batchSize?: number }
interface Details { entries: Entry[]; total: number; statuses: Record<string,number> }

@Component({
  imports:[DecimalPipe,PercentPipe,RouterLink,PixLoading,PeriodPicker,QueriedPeriod,TransactionKindPicker,ReceivingTrend],
  templateUrl:'./integrations.html',
  styleUrl:'./integrations.css',
})
export class Integrations {
  readonly tipoTransacao = input<string>();
  protected readonly period = inject(PixPeriod);
  protected readonly kind = computed(()=>transactionKind(this.tipoTransacao()));
  protected readonly choice = linkedSignal(()=>this.kind());
  protected readonly kindLabel = computed(()=>{
    const kind = this.kind();
    return kind ? transactionKinds[kind] : '';
  });
  protected readonly issue = issueMessage;
  private readonly resource = computed(()=>this.kind()==='pagamento' ? 'analise' : 'recebimentos/'+this.kind()+'/analise');
  protected readonly result = this.period.watch<Report>(this.resource,()=>this.kind() ? {integracoes:1} : null);
  protected readonly selection = signal<{id:string;label:string;snapshot:string}|null>(null);
  protected readonly detail = signal<Details|null>(null);
  protected readonly error = signal('');
  protected readonly page = signal(0);
  private pending?: AbortController;
  protected readonly payment = computed(()=>{
    const state = this.result();
    return this.kind()==='pagamento' && state.status==='ready' ? state.data : null;
  });
  protected readonly ranking = computed(()=>[...(this.payment()?.panels[1].rows ?? [])].sort((a,b)=>b.count-a.count).slice(0,5));
  protected readonly latencyRows = computed(()=>[...(this.payment()?.panels[0].rows ?? [])].sort((a,b)=>b.count-a.count));
  protected readonly latency = linkedSignal(()=>this.latencyRows()[0]);
  protected readonly http = linkedSignal(()=>this.ranking()[0]);
  protected readonly httpTotal = computed(()=>this.payment()?.panels[1].rows.reduce((sum,row)=>sum+row.count,0) ?? 0);
  protected readonly latencySeries = computed<ReceivingTrendSeries[]>(()=>{
    const points = this.latency()?.points ?? [];
    return [
      {label:'Média',values:points.map(point=>point.mean ?? null),samples:points.map(point=>point.count)},
      {label:'P95',values:points.map(point=>point.p95 ?? null),dashed:true},
    ];
  });
  protected readonly httpSeries = computed<ReceivingTrendSeries[]>(()=>(this.http()?.segments ?? []).map((segment,index)=>({
    label:segment.label,values:(segment.points ?? []).map(point=>point.count),dashed:index>0,
  })));
  protected readonly diagnostics = computed(()=>(this.payment()?.panels.slice(2) ?? []).map((panel,index)=>{
    const groups = new Map<string,{label:string;rows:{metric:Metric;label:string}[]}>();
    for(const row of panel.rows){
      const parts=row.label.split(' · ');
      const category=parts.pop() ?? row.label;
      const label=index===0 ? parts.join(' · ') : /^HTTP [45]/.test(category) ? 'Erros HTTP' : category;
      if(!groups.has(label))groups.set(label,{label,rows:[]});
      groups.get(label)?.rows.push({metric:row,label:index===0 ? category : row.label});
    }
    return {...panel,groups:[...groups.values()]};
  }));

  protected openPoint(dialog: HTMLDialogElement,row: Metric,index: number,snapshot: string) {
    const point = row.points?.[index];
    if(point?.count)this.open(dialog,point.id,row.label,snapshot);
  }

  protected maximum(panel: Panel) {
    return panel.rows.reduce((max,row)=>Math.max(max,row.p95 ?? row.count),1);
  }

  protected open(dialog: HTMLDialogElement,id: string,label: string,snapshot: string) {
    this.selection.set({id,label,snapshot});
    dialog.showModal();
    void this.loadPage(0);
  }

  protected close() {
    this.pending?.abort();
    this.selection.set(null);
  }

  protected async loadPage(page: number) {
    const selection = this.selection();
    if (!selection) return;
    this.pending?.abort();
    const controller = new AbortController();
    this.pending = controller;
    this.detail.set(null);
    this.error.set('');
    this.page.set(page);
    try {
      const details = await this.period.fetch<Details>(this.resource(),
        {integracoes:1,grupo:selection.id,snapshot:selection.snapshot,pagina:page},controller.signal);
      if (!controller.signal.aborted) this.detail.set(details);
    } catch {
      if (!controller.signal.aborted) this.error.set('Não foi possível abrir os registros. Atualize a consulta e tente novamente.');
    }
  }

  protected statusEntries(details: Details) { return Object.entries(details.statuses); }
  protected transactionLink(id: string) {
    return this.kind()==='pagamento' ? ['/transacoes',id] : ['/recebimentos',this.kind(),'transacoes',id];
  }
}
