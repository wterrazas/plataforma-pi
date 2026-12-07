import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DemoAccess, profileLanding } from './access';
import { calendarWindows, withinCalendar } from './calendar';
import { DemoOperations } from './operations';
import { formatBRL, formatDate, SyntheticTransactions, TraceEvent } from './transactions';

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Visão geral</h1>
      <p>Acompanhe liquidações e investigue operações sem confirmação financeira.</p>
      <div class="grid stats">
        <div class="card stat"><span>Operações simuladas</span><div class="value">{{ total }}</div></div>
        <div class="card stat"><span>Resultado desconhecido</span><div class="value">{{ unknown }}</div>
          <a routerLink="/transacoes" [queryParams]="{status: 'Desconhecida'}">Investigar operações</a>
        </div>
        <div class="card stat"><span>Liquidadas</span><div class="value">{{ settled }}</div>
          <a routerLink="/transacoes" [queryParams]="{status: 'Liquidada'}">Ver liquidações</a>
        </div>
      </div>
      <div class="actions">
        <a class="btn" routerLink="/transacoes">Consultar transações</a>
        <a class="btn secondary" [routerLink]="landing().path">{{ landing().label }}</a>
      </div>
    </section>
  `,
})
export class Overview {
  private readonly access = inject(DemoAccess);
  protected readonly landing = computed(() => profileLanding[this.access.profile()]);

  private readonly records = inject(SyntheticTransactions).records;
  protected readonly total = this.records.length;
  protected readonly unknown = this.records.filter(record => record.status === 'Desconhecida').length;
  protected readonly settled = this.records.filter(record => record.status === 'Liquidada').length;
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Transações</h1>
      @if (mes() || entidade() || status() || recebedor() || janela()) {
        <p>Contexto: {{ mes() || 'todos os meses' }} · {{ status() || 'todos os resultados' }}
          @if (entidade()) { · Pagador {{ entidade() }} }
          @if (recebedor()) { · Recebedor {{ recebedor() }} }
          @if (janela() && janela() !== 'todos') { · {{ windowLabel() }} }
          @else if (dia()) { · Até o dia {{ dia() }} }
        </p>
        <a routerLink="/transacoes" class="btn secondary">Limpar contexto</a>
      }
      <div class="actions">
        <div class="field">
          <label for="busca">Operação ou Request-ID</label>
          <input #search id="busca" name="busca" type="search" autocomplete="off" spellcheck="false"
                 (input)="query.set(search.value); page.set(0)">
        </div>
        <div class="field"><label for="status-filter">Resultado financeiro</label>
          <select id="status-filter" #statusFilter (change)="filter.set(statusFilter.value); page.set(0)">
            <option value="">Todos</option><option>Liquidada</option><option>Rejeitada</option><option>Desconhecida</option>
          </select>
        </div>
      </div>
      <p role="status">{{ filtered().length }} {{ filtered().length === 1 ? 'operação encontrada' : 'operações encontradas' }}</p>
      @if (filtered().length) {
        <div class="table-scroll" tabindex="0" aria-label="Resultados da consulta">
          <table>
            <thead><tr><th scope="col">Operação</th><th scope="col">Data</th><th scope="col">Valor</th><th scope="col">Resultado</th></tr></thead>
            <tbody>
              @for (record of visible(); track record.id) {
                <tr>
                  <td><a [routerLink]="['/transacoes', record.id]" queryParamsHandling="preserve">{{ record.id }}</a></td>
                  <td>{{ date.format(asDate(record.date)) }}</td>
                  <td>{{ currency.format(record.amount) }}</td><td>{{ record.status }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="actions" aria-label="Paginação">
          <button class="btn secondary" [disabled]="!currentPage()" (click)="page.set(currentPage() - 1)">Anterior</button>
          <span>Página {{ currentPage() + 1 }} de {{ pages() }}</span>
          <button class="btn secondary" [disabled]="currentPage() + 1 >= pages()" (click)="page.set(currentPage() + 1)">Próxima</button>
        </div>
      } @else {
        <p>Confira o identificador ou limpe a busca para consultar mais operações.</p>
      }
    </section>
  `,
})
export class TransactionSearch {
  private readonly records = inject(SyntheticTransactions).records;
  readonly mes = input<string>();
  readonly dia = input<string>();
  readonly status = input<string>();
  readonly entidade = input<string>();
  readonly recebedor = input<string>();
  readonly janela = input<string>();
  protected readonly windowLabel = computed(() => calendarWindows.find(([key]) => key === this.janela())?.[1]);
  protected readonly currency = formatBRL;
  protected readonly date = formatDate;
  protected readonly asDate = (value: string) => new Date(value);
  protected readonly query = signal('');
  protected readonly filter = signal('');
  protected readonly page = signal(0);
  protected readonly filtered = computed(() => {
    const query = this.query().trim().toUpperCase();
    const status = this.filter() || this.status();
    return this.records.filter(record =>
      (!this.mes() || record.date.startsWith(this.mes()!)) &&
      withinCalendar(record.date, this.janela() ?? 'todos', Number(this.dia()) || 31) &&
      (!this.recebedor() || record.recipient === this.recebedor()) &&
      (!this.entidade() || record.payer === this.entidade()) &&
      (!status || record.status === status) &&
      (record.id.includes(query) || record.events.some(event => event.requestId.includes(query))));
  });
  private readonly pageSize = 3;
  protected readonly pages = computed(() => Math.ceil(this.filtered().length / this.pageSize));
  protected readonly currentPage = computed(() => Math.max(0, Math.min(this.page(), this.pages() - 1)));
  protected readonly visible = computed(() => this.filtered().slice(
    this.currentPage() * this.pageSize, (this.currentPage() + 1) * this.pageSize));
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <p><a routerLink="/transacoes" queryParamsHandling="preserve">Voltar às transações</a></p>
      @if (record(); as item) {
        <h1>{{ item.id }}</h1>
        <dl class="facts"><dt>Valor</dt><dd>{{ currency.format(item.amount) }}</dd>
          <dt>Resultado financeiro</dt><dd>{{ item.status }}</dd>
          <dt>Pagador</dt><dd>{{ item.payer }}</dd><dt>Recebedor</dt><dd>{{ item.recipient }}</dd></dl>
        @if (item.status === 'Desconhecida') {
          <p class="alert info">A chamada excedeu o tempo de resposta. Os eventos disponíveis ainda não confirmam o resultado financeiro.</p>
        }
        <h2>Jornada técnica</h2>
        <div class="field"><label for="trace">Visualização</label>
          <select id="trace" #trace (change)="mode.set(trace.value)">
            <option>Linha do tempo</option><option>Árvore de chamadas</option><option>Sequência</option><option>Waterfall</option>
          </select>
        </div>
        @switch (mode()) {
          @case ('Árvore de chamadas') {
            <ul><li>{{ item.events[0].service }}<ul>
              @for (event of item.events.slice(1); track event.requestId) {
                <li>{{ event.service }} · {{ event.requestId }}
                  @if (event.correlation; as link) { <span> · {{ link.kind }}. {{ link.evidence }}</span> }
                </li>
              }
            </ul></li></ul>
          }
          @case ('Sequência') {
            <ol>@for (event of item.events.slice(1); track event.requestId) {
              <li>{{ item.events[0].service }} → {{ event.service }} · {{ event.result }}</li>
            }</ol>
          }
          @case ('Waterfall') {
            <table><thead><tr><th scope="col">Serviço</th><th scope="col">Início</th><th scope="col">Duração</th><th scope="col">Intervalo relativo</th></tr></thead>
              <tbody>@for (event of item.events; track event.requestId) {
                <tr><th scope="row">{{ event.service }}</th><td>{{ event.startMs }} ms</td><td>{{ event.durationMs }} ms</td><td>
                  <span class="waterfall-track" aria-hidden="true">
                    <span class="waterfall-bar" [style.margin-inline-start.%]="100 * event.startMs / traceEnd()" [style.width.%]="100 * event.durationMs / traceEnd()"></span>
                  </span>
                </td></tr>
              }</tbody>
            </table>
          }
          @default {
            <ol>@for (event of item.events; track event.requestId) {
              <li><strong>{{ event.service }}</strong> · {{ event.result }} · <code>{{ event.requestId }}</code>
                @if (event.attempt) { · Tentativa {{ event.attempt }} }
                @if (event.financialId) { · Identificador financeiro atribuído nesta etapa: <code>{{ event.financialId }}</code> }
                @if (event.correlation; as link) { · Correlação {{ link.kind.toLocaleLowerCase('pt-BR') }}. {{ link.evidence }} }
              </li>
            }</ol>
          }
        }
        <details>
          <summary>Requests e responses sintéticos</summary>
          <div class="actions">
            <div class="field"><label for="payload-filter">Filtrar trechos pelo Request-ID</label>
              <input id="payload-filter" #payloadFilter type="search" autocomplete="off" spellcheck="false" (input)="payloadQuery.set(payloadFilter.value)">
            </div>
            <div class="field"><label for="payload-format">Formato</label>
              <select id="payload-format" #payloadFormat (change)="format.set(payloadFormat.value)">
                <option value="json">JSON</option><option value="xml">XML</option>
              </select>
            </div>
          </div>
          @for (event of payloadEvents(); track event.requestId) {
            <h3>{{ event.requestId }}</h3>
            <pre tabindex="0">{{ payload(event) }}</pre>
          } @empty {
            <p role="status">Nenhum Request-ID corresponde ao filtro.</p>
          }
        </details>
        <h2>Comparar operações</h2>
        <div class="field"><label for="reference">Operação de referência</label>
          <select id="reference" #reference (change)="selected.set(reference.value)">
            <option value="">Escolha uma operação</option>
            @for (candidate of comparisons(); track candidate.id) { <option [value]="candidate.id">{{ candidate.id }}</option> }
          </select>
        </div>
        @if (comparison(); as other) {
          <p>{{ item.status }} em {{ item.id }} · {{ other.status }} em {{ other.id }}.</p>
          <p>Diferença de valor: <strong>{{ currency.format(item.amount - other.amount) }}</strong></p>
        }
        <div class="actions">
          <button class="btn" (click)="linked.set(operations.createCase(item.id).id)">Vincular evidência ao caso</button>
          @if (linked()) { <a routerLink="/investigacoes">Abrir {{ linked() }}</a> }
        </div>
      } @else {
        <h1>Operação indisponível</h1>
        <p>Volte à lista para escolher uma operação sintética disponível.</p>
      }
    </section>
  `,
})
export class TransactionDetail {
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly operations = inject(DemoOperations);
  readonly id = input.required<string>();
  protected readonly currency = formatBRL;
  protected readonly mode = signal('Linha do tempo');
  protected readonly selected = signal('');
  protected readonly linked = signal('');
  protected readonly record = computed(() => this.records.find(item => item.id === this.id()));
  protected readonly comparisons = computed(() => this.records.filter(item => item.id !== this.id()));
  protected readonly format = signal('json');
  protected readonly payloadQuery = signal('');
  protected readonly payloadEvents = computed(() => (this.record()?.events ?? [])
    .filter(event => event.requestId.includes(this.payloadQuery().trim().toUpperCase())));
  protected readonly traceEnd = computed(() => Math.max(1, ...(this.record()?.events ?? [])
    .map(event => event.startMs + event.durationMs)));
  protected readonly comparison = computed(() => this.comparisons().find(item => item.id === this.selected()));
  protected payload(event: TraceEvent): string {
    if (this.format() === 'xml') {
      return `<troca simulada="true">
  <request id="${event.requestId}" />
  <response duracaoMs="${event.durationMs}">${event.result}</response>
</troca>`;
    }
    return JSON.stringify({
      request: { requestId: event.requestId, parentRequestId: event.parentRequestId },
      response: { result: event.result, elapsedMs: event.durationMs },
      simulated: true,
    }, null, 2);
  }
}
