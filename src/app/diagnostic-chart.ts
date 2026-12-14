import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DiagnosticDimension, DiagnosticRow, DiagnosticTab, InitiationType, PixPeriod, diagnosticEvidence, diagnosticStages, initiationLabels } from './pix-period';

@Component({
  selector: 'pix-diagnostic-chart',
  imports: [RouterLink],
  template: `
    <section class="card" aria-labelledby="diagnostic-title">
      <div class="head chart-heading">
        <h2 id="diagnostic-title">Diagnóstico das transações Pix por resultado</h2>
        <p class="chart-description">Veja onde cada resultado se concentra e abra as transações correspondentes para investigar.</p>
      </div>
      <div class="diagnostic-tabs" role="tablist" aria-labelledby="diagnostic-title">
        @for (tab of tabs(); track tab.status; let index = $index) {
          <button type="button" role="tab" [id]="'diagnostic-tab-' + index" aria-controls="diagnostic-panel"
            [attr.aria-selected]="selected() === index" [tabIndex]="selected() === index ? 0 : -1"
            (click)="selected.set(index)" (keydown)="moveTab($event,index)">
            {{ statusLabels[index] }} <strong>({{ digits.format(tab.total) }})</strong>
          </button>
        }
      </div>
      <div id="diagnostic-panel" role="tabpanel" [attr.aria-labelledby]="'diagnostic-tab-' + selected()">
        @if (active(); as tab) {
          @if (tab.total) {
            <div class="diagnostic-blocks">
              @for (block of blocks; track block.key) {
                <section>
                  <h3>{{ block.title }}</h3>
                  @if (block.key === 'evidencia') { <p class="evidence-note">Uma transação pode aparecer em mais de uma barra.</p> }
                  <ul>
                    @for (bar of tab.blocks[block.key]; track bar.key) {
                      @let name = label(block.key,bar);
                      @let share = bar.count / tab.total;
                      <li>
                        <a routerLink="/transacoes" [queryParams]="filters(tab.status,block.key,bar.key)"
                          [attr.aria-label]="name + ', ' + digits.format(bar.count) + ' transações, ' + percent.format(share) + ' do total'">
                          <span class="bar-label">{{ name }}</span>
                          <span class="progress" aria-hidden="true"><span [style.width.%]="share * 100"></span></span>
                          <span class="bar-value">{{ digits.format(bar.count) }} <small>{{ percent.format(share) }}</small></span>
                          <span class="diagnostic-tooltip" aria-hidden="true">
                            <strong>{{ name }}</strong>
                            <span>{{ digits.format(bar.count) }} transações · {{ percent.format(share) }} do total</span>
                          </span>
                        </a>
                      </li>
                    } @empty { <li class="empty-block">Nenhuma ocorrência neste grupo.</li> }
                  </ul>
                </section>
              }
            </div>
          } @else { <p class="pad" role="status">Nenhuma transação com esse resultado no período selecionado.</p> }
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; grid-column: 1 / -1; container-type: inline-size; }
    .diagnostic-tabs { display: flex; flex-wrap: wrap; border-bottom: 1px solid var(--line); }
    .diagnostic-tabs button {
      padding: 12px 16px; background: var(--card); color: var(--text); font-size: 13px;
      border: 0; border-bottom: 2px solid transparent; text-align: start;
    }
    .diagnostic-tabs button[aria-selected="true"] { border-bottom-color: var(--primary); color: var(--primary); background: var(--soft); }
    .diagnostic-tabs button:focus-visible, li a:focus-visible { outline-offset: -2px; }
    .diagnostic-blocks { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
    .diagnostic-blocks section { padding: 16px 20px; min-width: 0; }
    .diagnostic-blocks section:nth-child(even) { border-inline-start: 1px dashed var(--line); }
    .diagnostic-blocks section:nth-child(n+3) { border-block-start: 1px dashed var(--line); }
    h3 { margin: 0 0 8px; font-size: 14px; }
    ul { list-style: none; margin: 0; padding: 0; }
    li a {
      display: grid; position: relative; grid-template-columns: minmax(0,1.4fr) minmax(32px,1fr) auto;
      align-items: center; gap: 10px; padding: 7px 4px; font-size: 12px; color: var(--text); border-radius: 4px;
    }
    li a:is(:hover,:focus-visible) { background: var(--soft); }
    .bar-label { overflow-wrap: anywhere; }
    .bar-value { text-align: end; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .bar-value small { color: var(--muted); margin-inline-start: 4px; }
    .progress { height: 6px; }
    .diagnostic-tooltip {
      display: none; position: absolute; inset-inline-end: 0; inset-block-end: calc(100% - 2px); z-index: 2;
      width: max-content; max-width: 100%; overflow-wrap: anywhere; pointer-events: none; font-size: 12px;
      background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; box-shadow: 0 4px 14px #142b4933;
    }
    li a:is(:hover,:focus-visible) .diagnostic-tooltip { display: grid; gap: 2px; }
    .evidence-note, .empty-block { font-size: 12px; color: var(--muted); margin: 0 0 6px; }
    @container (max-width: 700px) {
      .diagnostic-blocks { grid-template-columns: minmax(0,1fr); }
      .diagnostic-blocks section:nth-child(even) { border-inline-start: 0; }
      .diagnostic-blocks section + section { border-block-start: 1px dashed var(--line); }
      .diagnostic-blocks section { padding-inline: 12px; }
    }
  `],
})
export class DiagnosticChart {
  readonly tabs = input.required<DiagnosticTab[]>();
  protected readonly period = inject(PixPeriod);
  protected readonly selected = signal(0);
  protected readonly active = computed(() => this.tabs()[this.selected()]);
  protected readonly digits = new Intl.NumberFormat('pt-BR');
  protected readonly percent = new Intl.NumberFormat('pt-BR',{style:'percent', maximumFractionDigits:1});
  protected readonly statusLabels = ['Todas','Liquidadas','Rejeitadas','Resultado desconhecido'];
  protected readonly blocks: readonly {key:DiagnosticDimension; title:string}[] = [
    {key:'iniciacao',title:'Por forma de iniciação'}, {key:'ultimaEtapa',title:'Por última etapa registrada'},
    {key:'ispbRecebedor',title:'Por instituição recebedora'}, {key:'evidencia',title:'Por evidência técnica'},
  ];

  protected label(block: DiagnosticDimension, row: DiagnosticRow): string {
    switch (block) {
      case 'iniciacao': return initiationLabels[row.key as InitiationType] ?? row.key;
      case 'ultimaEtapa': return diagnosticStages[row.key] ?? row.key;
      case 'evidencia': return diagnosticEvidence[row.key] ?? row.key;
      case 'ispbRecebedor': return row.label || 'ISPB ' + row.key;
    }
  }

  protected filters(status: string, dimension: DiagnosticDimension, key: string) {
    return {...this.period.period(),tipoTransacao:'pagamento',status:status || null,[dimension]:key};
  }

  protected moveTab(event: KeyboardEvent, index: number): void {
    const count = this.tabs().length;
    if (!count) return;
    const next = {ArrowLeft:(index + count - 1) % count,ArrowRight:(index + 1) % count,Home:0,End:count - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.selected.set(next);
    (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button')[next]?.focus();
  }
}
