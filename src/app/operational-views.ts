import { PixLoading } from './loading';
import { Component, computed, inject, signal } from '@angular/core';
import { DemoAccess } from './access';
import { DemoOperations } from './operations';
import { SyntheticTransactions } from './transactions';

@Component({
  imports: [PixLoading],
  template: `
    <section class="card pad">
      <h1>Relatórios</h1>
      <p>Exporte apenas os registros sintéticos da seleção.</p>
      <div class="field"><label for="report-month">Mês do relatório</label>
        <select id="report-month" #month (change)="selection.set(month.value)">
          <option value="">Todos os meses</option><option value="2026-10">Outubro</option><option value="2026-11">Novembro</option>
        </select></div>
      <p>{{ rows().length }} operações no relatório.</p>
      <div class="actions">
        <a class="btn" [href]="download()" download="pix-sintetico.csv" (click)="record()">Baixar CSV sintético</a>
        <button class="btn secondary" (click)="enqueue(false)">Gerar relatório em segundo plano</button>
        <button class="btn secondary" (click)="enqueue(true)">Simular falha da geração</button>
      </div>
      <h2>Fila de relatórios</h2>
      <ul aria-live="polite">
        @for (job of operations.jobs(); track job.id) {
          <li>Relatório {{ job.id }} · {{ job.label }} · {{ job.state }}
            @if (job.state === 'Em processamento') { <pix-loading activity="Preparando relatório" /> }
            @else if (job.state === 'Disponível') {
              · <a [href]="job.href" [attr.download]="'pix-' + job.id + '.csv'" (click)="record()">Baixar relatório {{ job.id }}</a>
            } @else if (job.state === 'Falhou') {
              · <button class="btn secondary" (click)="operations.queueExport(job.label, job.href, false)">Gerar novamente {{ job.id }}</button>
            }
          </li>
        } @empty { <li>Nenhum relatório solicitado nesta sessão.</li> }
      </ul>
    </section>
  `,
})
export class Reports {
  protected readonly operations = inject(DemoOperations);
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly selection = signal('');
  protected readonly rows = computed(() => this.records.filter(item => item.date.startsWith(this.selection())));
  protected readonly download = computed(() => 'data:text/csv;charset=utf-8,' + encodeURIComponent([
    'id,data,valor,status', ...this.rows().map(item => [item.id, item.date, item.amount.toFixed(2), item.status].join(',')),
  ].join('\r\n')));
  protected enqueue(fail: boolean): void {
    this.operations.queueExport(this.selection() || 'Todos os meses', this.download(), fail);
  }
  protected record(): void { this.operations.record('Exportação CSV sintética'); }
}

@Component({
  template: `
    <section class="card pad">
      <h1>Administração e auditoria</h1>
      @if (allowed()) {
        <h2>Controles demonstrativos</h2>
        @if (admin()) {
          <div class="actions"><div class="field"><label for="retention">Retenção dos relatórios</label>
            <select id="retention" #retention [value]="operations.retention()">
              <option value="7">7 dias</option><option value="30">30 dias</option><option value="90">90 dias</option>
            </select>
          </div><button class="btn" (click)="operations.setRetention(+retention.value)">Registrar retenção simulada</button></div>
        }
        <p>Retenção configurada na sessão: {{ operations.retention() }} dias.</p>
        <h2>Atividade da sessão</h2>
        <ol>@for (entry of operations.audit(); track $index) { <li>{{ entry }}</li> }</ol>
      } @else {
        <p class="alert info" role="status">Acesso restrito nesta simulação. Selecione Administração ou Auditoria no cabeçalho para consultar a atividade.</p>
      }
    </section>
  `,
})
export class Administration {
  private readonly access = inject(DemoAccess);
  protected readonly operations = inject(DemoOperations);
  protected readonly admin = computed(() => this.access.profile() === 'Administração');
  protected readonly allowed = computed(() => ['Administração', 'Auditoria'].includes(this.access.profile()));
}
