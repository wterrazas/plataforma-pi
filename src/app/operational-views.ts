import { PixLoading } from './loading';
import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataGrid, DataGridRows } from './data-grid';
import { DemoAccess } from './access';
import { DemoOperations } from './operations';
import { TemporalRisk } from './temporal-risk';
import { formatBRL, SyntheticTransactions } from './transactions';

@Component({
  imports: [RouterLink, TemporalRisk],
  template: `
    <section class="card pad">
      <h1>Fraudes e regras</h1>
      <p>Teste regras de valor sobre os seis registros históricos sintéticos. Uma ocorrência gera um sinal para revisão.</p>
      <form class="actions" (submit)="add($event, title, limit, requiredStatus.value)">
        <div class="field"><label for="rule">Nome da regra</label><input #title id="rule" name="nome" required maxlength="60"></div>
        <div class="field"><label for="limit">Limite em reais</label><input #limit id="limit" name="limite" type="number" min="0.01" step="0.01" required></div>
        <div class="field"><label for="rule-status">Resultado exigido</label>
          <select id="rule-status" #requiredStatus><option value="">Qualquer resultado</option>
            @for (status of statuses; track status) { <option>{{ status }}</option> }
          </select>
        </div>
        <button class="btn" type="submit">Criar regra simulada</button>
      </form>
      @for (rule of operations.rules(); track rule.id) {
        <section class="card pad">
          <h2>{{ rule.title }}</h2>
          <p>Valor a partir de {{ currency.format(rule.threshold) }} · {{ rule.active ? 'Ativa' : 'Pausada' }} @if (rule.status) { · Resultado {{ rule.status }} }</p>
          <div class="actions">
            <button class="btn secondary" (click)="operations.toggleRule(rule.id)">{{ rule.active ? 'Pausar' : 'Ativar' }} {{ rule.title }}</button>
            <button class="btn secondary" (click)="tested.set(rule.id)">Testar {{ rule.title }}</button>
          </div>
          @if (tested() === rule.id) {
            <p role="status">{{ results().length }} {{ results().length === 1 ? 'sinal' : 'sinais' }} em {{ total }} operações.</p>
            <ul>@for (match of results(); track match.id) {
              <li><a [routerLink]="['/transacoes', match.id]">{{ match.id }}</a> · {{ currency.format(match.amount) }} atingiu o limite.</li>
            }</ul>
          }
        </section>
      }
    </section>
    <pix-temporal-risk />
  `,
})
export class FraudRules {
  protected readonly operations = inject(DemoOperations);
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly currency = formatBRL;
  protected readonly total = this.records.length;
  protected readonly tested = signal(0);
  protected readonly statuses = ['Liquidada', 'Rejeitada', 'Desconhecida'] as const;
  protected readonly results = computed(() => {
    const rule = this.operations.rules().find(item => item.id === this.tested());
    return rule ? this.records.filter(item => item.amount >= rule.threshold && (!rule.status || rule.status === item.status)) : [];
  });
  protected add(event: Event, title: HTMLInputElement, limit: HTMLInputElement, status: string): void {
    event.preventDefault();
    this.operations.addRule(title.value, limit.valueAsNumber, this.statuses.find(value => value === status));
    title.value = '';
    limit.value = '';
    title.focus();
  }
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Alertas e investigações</h1>
      <div class="field"><label for="case-filter">Situação</label>
        <select #caseFilter id="case-filter" (change)="filter.set(caseFilter.value)">
          <option value="">Todas</option>
          @for (status of statuses; track status) { <option>{{ status }}</option> }
        </select>
      </div>
      @for (item of cases(); track item.id) {
        <section class="card pad">
          <h2>{{ item.id }} · {{ item.status }}</h2>
          <p>{{ item.reason }} · <a [routerLink]="['/transacoes', item.transaction]">{{ item.transaction }}</a></p>
          @if (item.notes.length) {
            <ul>@for (note of item.notes; track $index) { <li>{{ note }}</li> }</ul>
          }
          <p>Avaliação: {{ item.feedback }}</p>
          <details><summary>Trilha de {{ item.id }}</summary>
            <ol>@for (step of item.trail; track $index) { <li>{{ step }}</li> }</ol>
          </details>
          <button class="btn secondary" (click)="statusField.value = item.status; feedbackField.value = item.feedback; noteField.value = ''; editing.set(item.id); editor.showModal()">Editar {{item.id}}</button>
        </section>
      } @empty { <p role="status">Nenhum caso com essa situação. Selecione Todas para rever a fila.</p> }
      <dialog #editor aria-labelledby="edit-title">
        <form method="dialog" (submit)="save($event, statusField.value, noteField.value, feedbackField.value)">
          <h2 id="edit-title">Atualizar {{ editing() }}</h2>
          <div class="field"><label for="case-status">Situação</label><select #statusField id="case-status">
            @for (status of statuses; track status) { <option>{{ status }}</option> }
          </select></div>
          <div class="field"><label for="case-feedback">Avaliação do sinal</label>
            <select #feedbackField id="case-feedback">
              @for (value of evaluations; track value) { <option>{{ value }}</option> }
            </select>
          </div>
          <div class="field"><label for="case-note">Nota de investigação</label><input #noteField id="case-note" maxlength="180"></div>
          <div class="actions"><button class="btn">Salvar investigação</button>
            <button type="button" class="btn secondary" (click)="editor.close()">Cancelar</button></div>
        </form>
      </dialog>
    </section>
  `,
})
export class Cases {
  private readonly operations = inject(DemoOperations);
  protected readonly evaluations = ['Em avaliação', 'Confirmado', 'Falso positivo'] as const;
  protected readonly statuses = ['Em triagem', 'Em investigação', 'Encerrada'] as const;
  protected readonly filter = signal('');
  protected readonly editing = signal('');
  protected readonly cases = computed(() => this.operations.cases().filter(item => !this.filter() || item.status === this.filter()));
  protected save(event: Event, value: string, note: string, evaluation: string): void {
    const status = this.statuses.find(item => item === value);
    if (!status) { event.preventDefault(); return; }
    const feedback = this.evaluations.find(value => value === evaluation);
    if (!feedback) { event.preventDefault(); return; }
    this.operations.updateCase(this.editing(), status, note, feedback);
  }
}

@Component({
  imports: [RouterLink, DataGrid, DataGridRows, PixLoading],
  template: `
    <section class="card pad">
      <h1>{{ area() === 'seguranca' ? 'Segurança de APIs' : 'Performance e qualidade' }}</h1>
      <div class="actions">
        <div class="field"><label for="origem">Fonte simulada</label><select #source id="origem" (change)="load(source.value)">
          <option value="available">Disponível</option><option value="partial">Parcial</option><option value="error">Erro de consulta</option>
        </select></div>
      </div>
      @switch (state()) {
        @case ('loading') { <pix-loading activity="Consultando a fonte simulada" /> }
        @case ('error') { <p role="alert">Falha simulada na consulta. Selecione uma fonte disponível para recuperar os dados.</p> }
        @default {
          @if (state() === 'partial') { <p role="status" class="alert info">Fonte parcial. A amostra apresenta apenas outubro.</p> }
          @if (area() === 'seguranca') {
            <h2>Eventos para triagem</h2>
            <div class="field"><label for="signal-category">Categoria defensiva</label>
              <select id="signal-category" #category (change)="signalCategory.set(category.value)">
                <option value="all">Todas</option><option value="availability">Disponibilidade</option>
                <option value="auth">Autorização</option>
              </select>
            </div>
            @if (signalCategory() !== 'availability' && state() !== 'partial') {
              <details>
                <summary>Autorização · aumento de respostas 403</summary>
                <p>O gateway sintético registrou 5 negativas em 20 chamadas na janela de referência. A janela anterior teve 1 em 20. O volume serve para triagem e requer validação.</p>
                <p>Evidência sintética: <a routerLink="/transacoes/PIX-SIM-003">PIX-SIM-003</a>.</p>
                <button class="btn secondary" (click)="linked.set(operations.createCase('PIX-SIM-003').id)">Registrar evidência de autorização</button>
              </details>
            } @else if (signalCategory() === 'auth') {
              <p>Sem sinais de autorização na amostra parcial.</p>
            }
            @if (signalCategory() !== 'auth') {
            <p>Timeouts sintéticos sinalizados para revisão de disponibilidade. A causa continua indeterminada.</p>
            <ul>@for (row of timeouts(); track row.id) {
              <li><a [routerLink]="['/transacoes', row.id]">{{ row.id }}</a> · timeout da liquidação
                <button class="btn secondary" (click)="linked.set(operations.createCase(row.id).id)">Registrar evidência {{ row.id }}</button>
              </li>
            }</ul>
            }
            @if (linked()) { <p role="status">Evidência vinculada ao caso {{ linked() }}.</p> }
            <a class="btn" routerLink="/investigacoes">Abrir central de investigações</a>
          } @else {
            <h2>Latência por serviço</h2>
            <ng-template #latencyRow [pixGridRows]="services()" let-row>
              <th scope="row">{{ row.name }}</th><td>{{ row.count }}</td><td>{{ row.p95 }} ms</td><td>{{ row.max }} ms</td>
            </ng-template>
            <pix-data-grid label="Latência por serviço" [rows]="services()" [rowTemplate]="latencyRow"
              [columns]="[{ label: 'Serviço', key: 'name' }, { label: 'Chamadas', key: 'count' }, { label: 'P95', key: 'p95' }, { label: 'Maior duração', key: 'max' }]" />
            <p>Resultado financeiro desconhecido em {{ timeouts().length }} de {{ records().length }} operações na amostra.</p>
          }
        }
      }
    </section>
  `,
})
export class ServiceHealth {
  protected readonly operations = inject(DemoOperations);
  protected readonly linked = signal('');
  protected readonly signalCategory = signal('all');
  readonly area = input.required<'seguranca' | 'performance'>();
  private readonly all = inject(SyntheticTransactions).records;
  protected readonly state = signal('available');
  private timer?: ReturnType<typeof setTimeout>;
  protected readonly records = computed(() => this.state() === 'partial' ?
    this.all.filter(item => item.date.startsWith('2026-10')) : this.all);
  protected readonly timeouts = computed(() => this.records().filter(item => item.status === 'Desconhecida'));
  protected readonly services = computed(() => {
    const groups = new Map<string, number[]>();
    for (const item of this.records()) {
      for (const event of item.events) {
        if (event.correlation && ['Conflitante', 'Órfã'].includes(event.correlation.kind)) continue;
        const durations = groups.get(event.service) ?? [];
        durations.push(event.durationMs);
        groups.set(event.service, durations);
      }
    }
    return Array.from(groups, ([name, durations]) => {
      durations.sort((a, b) => a - b);
      return { name, count: durations.length, p95: durations[Math.ceil(durations.length * .95) - 1], max: durations.at(-1) };
    });
  });
  protected load(value: string): void {
    clearTimeout(this.timer);
    this.state.set('loading');
    this.timer = setTimeout(() => this.state.set(value), 250);
  }
}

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
