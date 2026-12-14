import { PixLoading } from './loading';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ReceivingPage } from './receiving-page';
import { DataGrid, DataGridRows } from './data-grid';
import { discoverLink } from './kibana-discover';
import { RequestExchange } from './request-exchange';
import { ObservedTransaction, PixParty } from './pix-snapshot';
import { PixPeriod, PixPage, PixDetail, PeriodPicker, QueriedPeriod, diagnosticEvidence, diagnosticStages, initiationLabels, issueMessage } from './pix-period';
import { DemoOperations } from './operations';
import { financialBadgeClass, formatBRL, formatDate, httpMethodBadgeClass, SyntheticTransactions, TraceEvent } from './transactions';

@Component({
  imports: [RouterLink, DataGrid, DataGridRows, PeriodPicker, QueriedPeriod, ReceivingPage, PixLoading],
  template: `
    <section class="card pad">
      <h1>Transações</h1>
      <pix-period-picker [initialMode]="transactionType() ? undefined : '15m'"
        [showTimeZone]="false" [disabled]="!selectedType()" buttonLabel="Buscar"
        [extra]="{tipoTransacao:selectedType(), busca:busca() ?? ''}" [replaceQuery]="selectedType() !== transactionType()">
        <div class="field">
          <label for="transaction-type">Tipo de transação</label>
          <select id="transaction-type" required #transactionTypeSelect [value]="selectedType()" (change)="selectType(transactionTypeSelect.value)">
            <option value="">Selecione o tipo</option>
            <option value="pagamento">Pagamento</option>
            <option value="principal">Recebimento - Canal Principal</option>
            <option value="secundario">Recebimento - Canal Secundário</option>
          </select>
        </div>
      </pix-period-picker>
      <pix-queried-period [active]="!!transactionType()" />
      @if (receivingChannel(); as channel) {
        @if (selectedType() === channel) {
          <pix-receiving-page [channel]="channel" screen="list" [busca]="busca()"
            [status]="status()" [tipo]="tipo()" [dimensao]="dimensao()" [categoria]="categoria()"
            [espera]="espera()" [situacao]="situacao()" [evento]="evento()" [faixaDe]="faixaDe()" [faixaAte]="faixaAte()" />
        }
      } @else if (transactionType() === 'pagamento' && selectedType() === 'pagamento') {
      @if (status() || fluxo() || entidade() || recebedor() || data() || mes() || busca() || iniciacao() || bucket() || diagnosticFilters().length) {
        <a routerLink="/transacoes" [queryParams]="{...period.period(),tipoTransacao:'pagamento'}" class="btn secondary">Limpar contexto</a>
      }
      <div class="actions">
        <div class="field">
          <label for="busca">Operação ou Request-ID</label>
          <input #search id="busca" type="search" [value]="query()" (input)="query.set(search.value); page.set(0)">
        </div>
        <div class="field"><label for="status-filter">Resultado financeiro</label>
          <select id="status-filter" #statusFilter (change)="filter.set(statusFilter.value); page.set(0)">
            <option value="">Todos</option>
            @for (status of statuses; track status) { <option [value]="status" [selected]="filter() === status">{{ status }}</option> }
          </select>
        </div>
        <div class="field"><label for="journey-filter">Fluxo</label>
          <select id="journey-filter" #journeyFilter (change)="journey.set(journeyFilter.value); page.set(0)">
            <option value="">Todos</option><option value="complete" [selected]="journey() === 'complete'">Cinco etapas confirmadas</option>
            <option value="incomplete" [selected]="journey() === 'incomplete'">Incompleto na janela</option>
          </select>
        </div>
        <div class="field"><label for="initiation-filter">Forma de iniciação</label>
          <select id="initiation-filter" #initiationFilter (change)="initiation.set(initiationFilter.value); page.set(0)">
            <option value="" [selected]="!initiation()">Todas</option>
            @for (option of initiationOptions; track option[0]) {
              <option [value]="option[0]" [selected]="initiation() === option[0]">{{ option[1] }}</option>
            }
          </select>
        </div>
      </div>
      @if (bucket(); as range) {
        <p>Intervalo do gráfico: {{ period.format(range.from) }} até {{ period.format(range.to) }}</p>
      }
      @if (diagnosticFilters().length) {
        <p>Filtros do diagnóstico · {{ diagnosticFilters().join(' · ') }}</p>
      }
      @if (result(); as state) {
        @if (state.status === 'loading') { <pix-loading [activity]="state.activity || 'Consultando transações'" [percent]="state.percent ?? null" /> }
        @else if (state.status === 'error') { <p role="alert">{{ state.message }}</p> }
        @else {
          @if (state.data.issues.length) { <p class="alert info" role="alert">{{ issue(state.data.issues) }}</p> }
          @if (!state.data.total && !state.data.issues.length) { <p role="status">Nenhuma operação encontrada no período consultado.</p> }
          <p role="status">{{ state.data.total }} operações encontradas</p>
        <ng-template #transactionRow [pixGridRows]="state.data.rows" let-row>
          <th scope="row"><a class="end-to-end" [routerLink]="['/transacoes', row.id]" [queryParams]="period.period()" queryParamsHandling="merge">{{ row.id }}</a></th>
          <td>{{ row.payer }}</td>
          <td>
            @if (row.startedAt; as startedAt) {
              <time [attr.datetime]="startedAt">{{ formatLogDate(startedAt) }}</time>
            } @else {
              {{ date.format(asDate(row.date)) }}
            }
          </td>
          <td>{{ row.amount === null ? 'Indisponível' : currency.format(row.amount) }}</td>
          <td><span [class]="badgeClass[row.status]">{{ row.status }}</span></td>
        </ng-template>
        <pix-data-grid class="transaction-grid" label="Resultados da consulta" [rows]="state.data.rows" [rowTemplate]="transactionRow"
          [columns]="[
            { label: 'EndToEnd', key: 'id' }, { label: 'Pagador', key: 'payer' },
            { label: 'Data/Hora', key: 'startedAt' }, { label: 'Valor', key: 'amount' },
            { label: 'Resultado', key: 'status' }
          ]" [pageSizes]="[]" [remoteSort]="sort()" (sortChange)="changeSort($event)" />

          <div class="actions" role="group" aria-label="Paginação">
            <label>Registros por página
              <select class="select" #size (change)="pageSize.set(+size.value); page.set(0)">
                @for (option of [25,50,100]; track option) { <option [value]="option" [selected]="pageSize() === option">{{ option }}</option> }
              </select>
            </label>
            <button type="button" class="btn secondary" [disabled]="!state.data.page" (click)="page.set(state.data.page-1)">Anterior</button>
            <span>{{ state.data.total ? state.data.page * state.data.size + 1 : 0 }}–{{ state.data.page * state.data.size + state.data.rows.length }} de {{ state.data.total }}</span>
            <button type="button" class="btn secondary" [disabled]="(state.data.page+1)*state.data.size >= state.data.total" (click)="page.set(state.data.page+1)">Próxima</button>
          </div>
        }
      }
      }
    </section>
  `,
})
export class TransactionSearch {
  protected readonly period = inject(PixPeriod);
  readonly tipoTransacao = input<string>();
  readonly tipo = input<string>();
  readonly dimensao = input<string>();
  readonly categoria = input<string>();
  readonly espera = input<string>();
  readonly situacao = input<string>();
  readonly evento = input<string>();
  protected readonly transactionType = computed(() => this.validType(this.tipoTransacao()));
  protected readonly selectedType = linkedSignal(() => this.transactionType());
  protected readonly receivingChannel = computed<'principal' | 'secundario' | null>(() => {
    const type = this.transactionType();
    return type === 'principal' || type === 'secundario' ? type : null;
  });

  private validType(value: string | undefined) {
    return value === 'pagamento' || value === 'principal' || value === 'secundario' ? value : '';
  }

  protected selectType(value: string) {
    this.selectedType.set(this.validType(value));
  }

  readonly busca = input<string>();
  readonly status = input<string>();
  readonly fluxo = input<string>();
  readonly entidade = input<string>();
  readonly recebedor = input<string>();
  readonly data = input<string>();
  readonly mes = input<string>();
  readonly iniciacao = input<string>();
  readonly faixaDe = input<string>();
  readonly faixaAte = input<string>();
  readonly ultimaEtapa = input<string>();
  readonly ispbRecebedor = input<string>();
  readonly evidencia = input<string>();
  protected readonly diagnosticFilters = computed(() => {
    const stage = this.ultimaEtapa();
    const receiver = this.ispbRecebedor();
    const evidence = this.evidencia();
    return [
      stage ? diagnosticStages[stage] : '',
      receiver === 'UNKNOWN' ? 'Instituição não identificada' : receiver ? 'ISPB ' + receiver : '',
      evidence ? diagnosticEvidence[evidence] : '',
    ].filter(Boolean);
  });
  protected readonly initiationOptions = Object.entries(initiationLabels);
  protected readonly initiation = linkedSignal(() => this.iniciacao() ?? '');
  protected readonly bucket = computed(() => {
    const from = this.faixaDe();
    const to = this.faixaAte();
    return from && to && Date.parse(from) < Date.parse(to) ? {from, to} : null;
  });
  protected readonly query = linkedSignal(() => this.busca() ?? '');
  protected readonly filter = linkedSignal(() => this.status() === 'Débito confirmado' ? 'Liquidada' : this.status() ?? '');
  protected readonly journey = linkedSignal(() => this.fluxo() ?? '');
  protected readonly page = linkedSignal({
    source: () => [this.period.period(),this.iniciacao(),this.bucket(),this.status(),this.ultimaEtapa(),this.ispbRecebedor(),this.evidencia()],
    computation:()=>0,
  });
  protected readonly pageSize = signal(100);
  protected readonly sort = signal<{key: keyof ObservedTransaction; ascending:boolean}>({key:'startedAt',ascending:true});
  protected readonly result = this.period.watch<PixPage>('transacoes', () => this.transactionType() === 'pagamento' && this.selectedType() === 'pagamento' ? ({
    q:this.query(),status:this.filter(),fluxo:this.journey(),page:this.page(),size:this.pageSize(),
    sort:this.sort().key === 'startedAt' ? 'initiatedAt' : this.sort().key,direction:this.sort().ascending ? 'asc' : 'desc',
    entidade:this.entidade() ?? '',recebedor:this.recebedor() ?? '',data:this.data() ?? '',mes:this.mes() ?? '',
    iniciacao:this.initiation(),faixaDe:this.bucket()?.from ?? '',faixaAte:this.bucket()?.to ?? '',
    ultimaEtapa:this.ultimaEtapa() ?? '',ispbRecebedor:this.ispbRecebedor() ?? '',evidencia:this.evidencia() ?? '',
  }) : null);
  protected readonly statuses = ['Liquidada','Rejeitada','Desconhecida','Não mapeado'];
  protected readonly issue = issueMessage;
  protected readonly currency = formatBRL;
  protected readonly badgeClass = financialBadgeClass;
  protected readonly date = formatDate;
  protected readonly asDate = (value: string) => new Date(value);
  protected readonly formatLogDate = (value: string) => this.period.format(value);

  protected changeSort(sort: {key: keyof ObservedTransaction; ascending: boolean}) {
    this.sort.set(sort);
    this.page.set(0);
  }
}

@Component({
  imports: [RouterLink, RequestExchange, PixLoading],
  styles: [`
    .detail { container-type: inline-size; }
    .detail h1 { overflow-wrap: anywhere; margin-block: 4px 0; }
    .detail-caption, .summary-lines dt, .summary-total dt {
      color: #000;
      font-size: 12px;
      font-weight: 600;
    }
    .detail-caption { letter-spacing: .055em; }
    :host-context(body.dark) :is(.detail-caption, .summary-lines dt, .summary-total dt) { color: var(--text); }

    .transaction-summary {
      margin-block: 16px 24px;
      border: 1px solid var(--line);
      border-radius: 8px;
      overflow: hidden;
    }
    .summary-header, .summary-total {
      padding: 14px 16px;
      background: color-mix(in srgb, var(--card) 58%, var(--bg));
    }
    .summary-header { border-block-end: 1px solid var(--line); }
    .summary-header h2 { margin: 0; }
    .summary-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.3fr) repeat(2, minmax(0, 1fr));
    }
    .summary-grid > section {
      margin: 0;
      padding: 16px;
      min-inline-size: 0;
    }
    .summary-grid > section + section { border-inline-start: 1px solid var(--line); }
    .summary-grid h3 { margin: 0 0 6px; font-size: 14px; }
    .summary-grid > :only-child { grid-column: 1 / -1; }
    .summary-lines { margin: 0; }
    .summary-lines > div {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
      gap: 5px 12px;
      align-items: baseline;
      padding-block: 9px;
      border-block-end: 1px solid var(--line);
    }
    .summary-lines > div:last-child { border-block-end: 0; }
    .summary-lines dt, .summary-lines dd { overflow-wrap: anywhere; }
    .summary-lines dd { margin: 0; text-align: end; }
    .summary-lines .identifier-row { grid-template-columns: minmax(0, 1fr); }
    .identifier-row dd { text-align: start; }
    .identifier-row code { max-inline-size: 100%; white-space: normal; overflow-wrap: anywhere; }
    .summary-total {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      justify-content: space-between;
      gap: 4px 12px;
      margin: 0;
      border-block-start: 1px solid var(--line);
    }
    .summary-total dt { font-size: 14px; }
    .summary-total dd {
      margin: 0;
      color: var(--text);
      font-size: clamp(1.25rem, 3cqi, 1.65rem);
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .trace-timeline {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
      margin: 16px 0 24px 6px;
      padding: 0 0 0 20px;
      border-inline-start: 2px solid var(--line);
      list-style: none;
    }

    .trace-entry {
      position: relative;
      min-inline-size: 0;
      padding: 12px 0 14px 10px;
      border-block-end: 1px solid var(--line);
      overflow-wrap: anywhere;
    }

    .trace-entry::before {
      content: '';
      position: absolute;
      inset-block-start: 20px;
      inset-inline-start: -26px;
      inline-size: 10px;
      block-size: 10px;
      border-radius: 50%;
      background: var(--primary);
    }
    .trace-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 14px; }
    .trace-heading h3 { margin: 0; font-size: 15px; }
    .trace-timing { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
    .trace-timing time { color: var(--muted); }
    .trace-timing strong { font-variant-numeric: tabular-nums; }
    .trace-diagnostics { display: flex; gap: 8px; flex-wrap: wrap; margin-block: 6px 0; font-size: 12px; }
    .trace-gap { margin-block: 10px 0; }

    .trace-labels {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-bottom: 6px;
    }

    .trace-details {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr));
      gap: 12px 24px;
      margin: 10px 0 0;
      padding-top: 10px;
      border-block-start: 1px solid var(--line);
    }

    .discover-action { margin-block-start: 8px; padding: 4px 8px; font-size: 12px; line-height: 1.35; }
    .trace-details dt { font-weight: 600; margin-bottom: 4px; }
    .trace-details dd { margin: 0; }


    @container (max-width: 850px) {
      .summary-grid { grid-template-columns: minmax(0, 1fr); }
      .summary-grid > section + section { border-inline-start: 0; border-block-start: 1px solid var(--line); }
    }
  `],
  template: `
    <section class="card pad detail">
      <p><a routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento'}" queryParamsHandling="merge">Voltar às transações</a></p>
      @if (detail(); as state) {
        @if (state.status === 'loading' && !record()) { <pix-loading [activity]="state.activity || 'Consultando os dados da transação'" [percent]="state.percent ?? null" /> }
        @else if (state.status === 'error' && !record()) { <p role="alert">{{ state.message }}</p> }
        @if (state.status === 'ready' && state.data.issues.length) { <p role="alert">{{ issue(state.data.issues) }}</p> }
      }
      @if (record(); as item) {
        <span id="end-to-end-label" class="detail-caption">EndToEnd</span>
        <h1 aria-describedby="end-to-end-label">{{ item.id }}</h1>
        <section class="transaction-summary" aria-labelledby="summary-title">
          <div class="summary-header"><h2 id="summary-title">Resumo da transação</h2></div>
          <div class="summary-grid">
          <section>
            <h3>Dados Gerais</h3>
            <dl class="summary-lines">
              <div>
                <dt>Resultado financeiro</dt>
                <dd><span [class]="badgeClass[item.status]">{{ item.status }}</span></dd>
              </div>
              @if (item.startedAt; as startedAt) {
                <div><dt>Data/hora de início</dt>
                <dd><time [attr.datetime]="startedAt">{{ formatLogDate(startedAt) }}</time></dd></div>
              }
              @if (item.finishedAt; as finishedAt) {
                <div><dt>Data/hora de finalização</dt>
                <dd><time [attr.datetime]="finishedAt">{{ formatLogDate(finishedAt) }}</time></dd></div>
              }
              @if (synthetic()) {
                <div><dt>Pagador</dt><dd>{{ item.payer }}</dd></div>
                <div><dt>Recebedor</dt><dd>{{ item.recipient }}</dd></div>
              } @else {
                <div><dt>Jornada</dt><dd>{{ item.complete ? 'Cinco etapas confirmadas' : 'Fluxo incompleto na janela consultada' }}</dd></div>
                @for (identifier of identifiers(); track identifier[0]) {
                  <div class="identifier-row"><dt>{{ identifier[0] }}</dt><dd><code class="badge gray">{{ identifier[1] }}</code></dd></div>
                }
              }
            </dl>
            @if (synthetic() && item.status === 'Desconhecida') {
              <p class="alert info">A chamada excedeu o tempo de resposta. Os eventos disponíveis ainda não confirmam o resultado financeiro.</p>
            }
          </section>
          @if (!synthetic()) {
            @for (party of parties(); track party.title) {
              <section>
                <h3>{{ party.title }}</h3>
                @if (party.fields.length) {
                  <dl class="summary-lines">
                    @for (field of party.fields; track field.label) {
                      <div><dt>{{ field.label }}</dt><dd>{{ field.value }}</dd></div>
                    }
                  </dl>
                } @else {
                  <p>Dados indisponíveis na requisição.</p>
                }
              </section>
            }
          }
          </div>
          <dl class="summary-total">
            <dt>Valor da transação</dt>
            <dd>{{ item.amount === null ? 'Indisponível' : currency.format(item.amount) }}</dd>
          </dl>
        </section>
        <h2>Jornada técnica</h2>
        @if (missingTraceStages(); as missing) {
          @if (missing.length) {
            <p class="trace-gap"><strong>Sem registro na janela consultada</strong> · {{ missing.join(' · ') }}</p>
          }
        }
            <ol class="trace-timeline" aria-label="Linha do tempo" role="list">
              @for (event of item.events; track event.service + '#' + event.requestId) {
                <li class="trace-entry">
                  @if (event.stage || event.attempt) {
                    <div class="trace-labels">
                      @if (event.stage) { <span class="badge blue">Etapa {{ event.stage }}</span> }
                      @if (event.attempt) { <span class="muted">Tentativa {{ event.attempt }}</span> }
                    </div>
                  }
                  <div class="trace-heading">
                    <h3>{{ stageTitle(event) }}</h3>
                    <div class="trace-timing">
                      @if (event.startedAt; as startedAt) { <time [attr.datetime]="startedAt">{{ formatLogDate(startedAt) }}</time> }
                      <strong [attr.title]="event.loggedDurationMs == null ? 'Intervalo entre o primeiro e o último log' : 'Duração registrada pela API'">{{ elapsed.format(event.loggedDurationMs ?? event.durationMs) }} ms</strong>
                    </div>
                  </div>
                  <div class="trace-diagnostics" aria-label="Resultados da etapa">
                    @if (event.method) { <span [class]="methodBadgeClass(event.method)">{{ event.method.toUpperCase() }}</span> }
                    @if (event.httpStatus != null) {
                      <span class="badge badge-outline" [class.danger]="event.httpStatus >= 400" [class.gray]="event.httpStatus < 400">HTTP {{ event.httpStatus }}</span>
                    }
                    @if (event.outboundErrors) { <span class="badge danger">Respostas HTTP internas com erro: {{ event.outboundErrors }}</span> }
                    @for (result of event.result.split(' · '); track $index) { <span class="badge gray badge-outline">{{ result }}</span> }
                  </div>
                  @if (event.diagnostic; as diagnostic) {
                    <p class="trace-diagnostics">
                      @if (diagnostic.errors) { <span class="badge danger">Erros: {{ diagnostic.errors }}</span> }
                      @if (diagnostic.warnings) { <span class="badge warn">Avisos: {{ diagnostic.warnings }}</span> }
                      @if (diagnostic.exception) { <code>{{ diagnostic.exception }}</code> }
                    </p>
                  }
                  @if (kibanaLink(event); as link) {
                    <a class="btn discover-action" [href]="link" target="_blank" rel="noopener noreferrer"
                      [attr.aria-label]="'Abrir no Elasticsearch o Request ID ' + event.requestId + ' (nova aba)'">Abrir no Elasticsearch</a>
                  }
                  <app-request-exchange [event]="event" [operationId]="item.id" [synthetic]="synthetic()">
                  <dl class="trace-details">
                    <div><dt>Endpoint</dt><dd><code>{{ event.service }}</code></dd></div>
                    <div>
                      <dt>Request ID</dt>
                      <dd><code>{{ event.requestId }}</code></dd>
                    </div>
                    @if (event.correlation; as link) {
                      <div>
                        <dt>Correlação</dt>
                        <dd><span class="badge" [class.gray]="link.kind !== 'Confirmada'">{{ link.kind }}</span><br>{{ link.evidence }}</dd>
                      </div>
                    }
                    @if (event.financialId) {
                      <div>
                        <dt>Identificador financeiro</dt>
                        <dd><code>{{ event.financialId }}</code></dd>
                      </div>
                    }
                    @if (event.traceId) { <div><dt>Trace ID</dt><dd><code>{{ event.traceId }}</code></dd></div> }
                  </dl>
                  </app-request-exchange>
                </li>
              }
            </ol>
        <details>
          <summary>{{ !synthetic() ? 'Registros por RequestId' : 'Requests e responses sintéticos' }}</summary>
          <div class="actions">
            <div class="field"><label for="payload-filter">Filtrar trechos pelo Request-ID</label>
              <input id="payload-filter" #payloadFilter type="search" autocomplete="off" spellcheck="false" (input)="payloadQuery.set(payloadFilter.value)">
            </div>
            @if (synthetic()) { <div class="field"><label for="payload-format">Formato</label>
              <select id="payload-format" #payloadFormat (change)="format.set(payloadFormat.value)">
                <option value="json">JSON</option><option value="xml">XML</option>
              </select>
            </div> }
          </div>
          @for (event of payloadEvents(); track event.requestId) {
            <h3>{{ event.requestId }}</h3>
            <pre tabindex="0">{{ payload(event) }}</pre>
          } @empty {
            <p role="status">Nenhum Request-ID corresponde ao filtro.</p>
          }
        </details>
        <h2>Comparar operações</h2>
        @if (references(); as referenceState) {
          @if (!synthetic() && referenceState.status === 'loading') {
            <pix-loading [activity]="referenceState.activity || 'Consultando operações de referência'" [percent]="referenceState.percent ?? null" />
          }
        }
        <div class="field"><label for="reference">Operação de referência</label>
          <select id="reference" #reference [disabled]="!synthetic() && references().status === 'loading'" (change)="selected.set(reference.value)">
            <option value="">Escolha uma operação</option>
            @for (candidate of comparisons(); track candidate.id) { <option [value]="candidate.id">{{ candidate.id }}</option> }
          </select>
        </div>
        @if (comparison(); as other) {
          <p><span [class]="badgeClass[item.status]">{{ item.status }}</span> em {{ item.id }} · <span [class]="badgeClass[other.status]">{{ other.status }}</span> em {{ other.id }}.</p>
          <p>Diferença de valor: <strong>{{ item.amount === null || other.amount === null ? 'Indisponível' : currency.format(item.amount - other.amount) }}</strong></p>
        }
        <div class="actions">
          <button class="btn" (click)="linked.set(operations.createCase(item.id).id)">Vincular evidência ao caso</button>
          @if (linked()) { <a routerLink="/investigacoes">Abrir {{ linked() }}</a> }
        </div>
      }
    </section>
  `,
})
export class TransactionDetail {
  protected readonly period = inject(PixPeriod);
  private readonly demo = inject(SyntheticTransactions).records;
  protected readonly issue = issueMessage;
  protected readonly operations = inject(DemoOperations);
  readonly id = input.required<string>();
  protected readonly currency = formatBRL;
  protected readonly badgeClass = financialBadgeClass;
  protected readonly selected = signal('');
  protected readonly linked = signal('');
  protected readonly synthetic = computed(() => this.demo.some(item => item.id === this.id()));
  protected readonly detail = this.period.watch<PixDetail>('detalhe', () => this.synthetic() ? null : {id:this.id()});
  protected readonly references = this.period.watch<PixPage>('transacoes', () => this.synthetic() ? null : {size:100});
  protected readonly record = computed(() => {
    if (this.synthetic()) return this.demo.find(item => item.id === this.id());
    const state = this.detail();
    return state.status === 'ready' && state.data.row.id === this.id() ? state.data.row : undefined;
  });
  protected readonly identifiers = computed(() => Object.entries(this.record()?.identifiers ?? {}));
  protected readonly parties = computed(() => {
    const item = this.record();
    return [
      { title: 'Dados do Pagador', details: item && 'payerDetails' in item ? item.payerDetails : undefined },
      { title: 'Dados do Recebedor', details: item && 'recipientDetails' in item ? item.recipientDetails : undefined },
    ].map(({ title, details }) => ({
      title,
      fields: this.partyFields.flatMap(([key, label]) =>
        details?.[key] ? [{ label, value: details[key] }] : []),
    }));
  });
  private readonly partyFields: ReadonlyArray<[keyof PixParty, string]> = [
    ['nome', 'Nome'],
    ['documentoFiscal', 'CPF/CNPJ'],
    ['tipoPessoa', 'Tipo de pessoa'],
    ['nomeISPB', 'Instituição'],
    ['ispb', 'ISPB'],
    ['numeroAgencia', 'Agência'],
    ['tipoConta', 'Tipo de conta'],
    ['numeroConta', 'Conta'],
  ];
  protected readonly comparisons = computed(() => {
    const references = this.references();
    const rows = this.synthetic() ? this.demo : references.status === 'ready' ? references.data.rows : [];
    return rows.filter(item => item.id !== this.id());
  });
  protected readonly format = signal('json');
  protected readonly payloadQuery = signal('');
  protected readonly payloadEvents = computed(() => (this.record()?.events ?? [])
    .filter(event => event.requestId.toUpperCase().includes(this.payloadQuery().trim().toUpperCase())));
  protected kibanaLink(event: TraceEvent): string | null {
    const state = this.detail();
    return state.status === 'ready' && state.data.discover ? discoverLink(state.data.discover,event) : null;
  }
  protected readonly formatLogDate = (value: string) => this.period.format(value);

  protected readonly elapsed = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
  protected readonly methodBadgeClass = httpMethodBadgeClass;
  protected readonly missingTraceStages = computed(() => {
    const item = this.record();
    if (!item || this.synthetic()) return [];
    const observed = new Set(item.events.map(event => event.stage));
    const manual = 'initiationType' in item && item.initiationType === 'MANUAL';
    return [1, 2, 3, 4, 5].filter(stage => !observed.has(stage) && !(stage === 1 && manual))
      .map(stage => 'Etapa ' + stage);
  });

  protected stageTitle(event: TraceEvent): string {
    switch (event.stage) {
      case 1: return event.service.endsWith('/decodificarQRCode') ? 'Decodificar QR Code' : 'Consultar chave Pix';
      case 2: return 'Solicitar efetivação da ordem de pagamento';
      case 3: return 'Consultar situação no pagamento instantâneo';
      case 4: return 'Consultar situação no autorizador';
      case 5: return 'Efetivar débito da ordem de pagamento';
      default: return event.service;
    }
  }

  protected readonly comparison = computed(() => this.comparisons().find(item => item.id === this.selected()));
  protected payload(event: TraceEvent): string {
    if (!this.synthetic()) return JSON.stringify(event.steps ?? [], null, 2);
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
