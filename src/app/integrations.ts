import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { PixLoading } from './loading';
import { issueMessage, PeriodPicker, PixPeriod, QueriedPeriod, transactionKind, TransactionKindPicker, transactionKinds } from './pix-period';

interface Segment { id: string; label: string; count: number }
interface Metric extends Segment { mean?: number; p95?: number; batches?: number; segments?: Segment[] }
interface Panel { title: string; description: string; unit: 'ms' | 'count' | 'http'; rows: Metric[] }
interface Report { panels: Panel[]; issues: string[]; outboundPartial: boolean; snapshot: string }
interface Entry { id: string; requestId?: string; at?: string; status?: number; ms?: number; attempts?: number; batch?: string; batchSize?: number }
interface Details { entries: Entry[]; total: number; statuses: Record<string,number> }

@Component({
  imports:[DecimalPipe,RouterLink,PixLoading,PeriodPicker,QueriedPeriod,TransactionKindPicker],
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
