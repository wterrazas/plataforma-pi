import { PixLoading } from './loading';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DataGrid, DataGridRows } from './data-grid';
import { PixPeriod, PixSummary, PeriodPicker, issueMessage } from './pix-period';
import { formatBRL, SyntheticTransactions } from './transactions';

interface PixAnalysis extends PixSummary {
  pivot: {
    payer: string;
    total: number;
    totalValue: number;
    settled: number;
    settledValue: number;
    unknown: number;
    unknownValue: number;
    share: number;
  }[];
  payers: number;
  cohorts: {month:string;total:number;returning:number}[];
}

@Component({
  imports: [RouterLink, DataGrid, DataGridRows, PeriodPicker, PixLoading],
  styles: [`
    .payer-name { color: #000; font-size: 12px; text-decoration: none; }
    :host-context(body.dark) .payer-name { color: var(--text); }
    .pivot-metric { white-space: nowrap; }
  `],
  template: `
    <section class="card pad">
      <h1>Inteligência transacional</h1>
      <pix-period-picker />
      @if (result(); as state) {
        @if (state.status === 'loading') { <pix-loading [activity]="state.activity || 'Consultando dados da análise transacional'" [percent]="state.percent ?? null" /> }
        @else if (state.status === 'error') { <p role="alert">{{ state.message }}</p> }
        @else {
          @if (state.data.issues.length) { <p class="alert info" role="alert">{{ issue(state.data.issues) }} Os indicadores são parciais.</p> }
          @else if (!state.data.total) { <p role="status">Nenhuma operação encontrada no período consultado.</p> }
          @if (state.data.coverage.state === 'unknown') { <p>Cobertura contínua da fonte indeterminada.</p> }
          <p>Valor liquidado: {{ currency.format(state.data.settledValue) }}.
            @if (state.data.settledWithoutValue) { {{ state.data.settledWithoutValue }} operações sem valor registrado. }
          </p>
          <ng-template #outcomeRow [pixGridRows]="outcomes()" let-row>
            <th scope="row"><a routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',...period.period(),status:row.status}">{{ row.status }}</a></th>
            <td>{{ row.count }}</td>
          </ng-template>
          <pix-data-grid label="Resultado financeiro no período" [rows]="outcomes()" [rowTemplate]="outcomeRow"
            [columns]="[{label:'Resultado',key:'status'},{label:'Operações',key:'count'}]" />
          <p>Neste fluxo, a efetivação do débito confirma a liquidação da ordem.</p>
          <div class="field"><label for="exploration">Análise</label>
            <select id="exploration" #exploration (change)="view.set(exploration.value)">
              <option value="mensal" [selected]="view() === 'mensal'">Comparativo mensal e jornada</option>
              <option value="pivot" [selected]="view() === 'pivot'">Pivô por pagador</option>
              <option value="cohort" [selected]="view() === 'cohort'">Coortes de pagadores</option>
            </select>
          </div>
          @switch (view()) {
            @case ('pivot') {
              <p>Até 25 pagadores por volume. {{ state.data.payers }} nomes distintos no período.</p>
              <ng-template #pivotRow [pixGridRows]="state.data.pivot" let-row>
                <th scope="row"><a class="payer-name" routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',...period.period(),entidade:row.payer}">{{ row.payer }}</a></th>
                <td class="pivot-metric">{{ row.total }} ({{ currency.format(row.totalValue) }})</td>
                <td class="pivot-metric">{{ row.settled }} ({{ currency.format(row.settledValue) }})</td>
                <td class="pivot-metric">{{ row.unknown }} ({{ currency.format(row.unknownValue) }})</td>
                <td>{{ percent.format(row.share) }}</td>
              </ng-template>
              <pix-data-grid label="Pivô por pagador" [rows]="state.data.pivot" [rowTemplate]="pivotRow"
                [columns]="[{label:'Pagador',key:'payer'},{label:'Operações',key:'total'},{label:'Liquidadas',key:'settled'},
                  {label:'Sem resultado conhecido',key:'unknown'},{label:'Participação',key:'share'}]" />
            }
            @case ('cohort') {
              <p>Coortes por primeiro mês observado no período. A recorrência considera meses posteriores no mesmo recorte.</p>
              <ng-template #cohortRow [pixGridRows]="state.data.cohorts" let-row>
                <th scope="row">{{ row.month }}</th><td>{{ row.total }}</td><td>{{ row.returning }}</td>
              </ng-template>
              <pix-data-grid label="Coortes de pagadores" [rows]="state.data.cohorts" [rowTemplate]="cohortRow"
                [columns]="[{label:'Primeiro mês observado',key:'month'},{label:'Pagadores',key:'total'},{label:'Recorrentes',key:'returning'}]" />
            }
            @default {
              <h2>Comparativo mensal</h2>
              <ng-template #monthRow [pixGridRows]="state.data.months" let-row>
                <th scope="row"><a routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',...period.period(),mes:row.month}">{{ row.month }}</a></th>
                <td>{{ row.total }}</td><td>{{ row.settled }}</td><td>{{ currency.format(row.settledValue) }}</td><td>{{ row.unknown }}</td>
              </ng-template>
              <pix-data-grid label="Comparativo mensal" [rows]="state.data.months" [rowTemplate]="monthRow"
                [columns]="[{label:'Mês',key:'month'},{label:'Operações',key:'total'},{label:'Liquidadas',key:'settled'},
                  {label:'Valor liquidado',key:'settledValue'},{label:'Sem resultado conhecido',key:'unknown'}]" />
              <h2>Jornada</h2>
              <ol>
                @for (stage of state.data.stages; track $index) { <li>{{ stageNames[$index] }}: {{ stage }}</li> }
              </ol>
              <p><a routerLink="/transacoes" [queryParams]="{...period.period(),tipoTransacao:'pagamento'}">{{ state.data.total }} operações encontradas</a></p>
              <p><a routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',...period.period(),fluxo:'complete'}">{{ state.data.complete }} com cinco etapas confirmadas</a></p>
            }
          }
        }
      }
    </section>
  `,
})
export class Analytics {
  protected readonly period = inject(PixPeriod);
  protected readonly result = this.period.watch<PixAnalysis>('analise');
  protected readonly view = signal('pivot');
  protected readonly percent = new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
  protected readonly issue = issueMessage;
  protected readonly currency = formatBRL;
  protected readonly stageNames = [
    'Consulta da chave','Solicitação da ordem','Consulta à JDPI','Consulta ao autorizador','Efetivação do débito',
  ];
  protected readonly outcomes = computed(() => {
    const state = this.result();
    return state.status === 'ready' ? Object.entries(state.data.totals).filter(([status]) => status !== 'Débito confirmado').map(([status,count])=>({status,count})) : [];
  });
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Entidades e relacionamentos</h1>
      <div class="field"><label for="payer">Pagador sintético</label>
        <select id="payer" #payerSelect [value]="payer()" (change)="payer.set(payerSelect.value)">
          @for (name of payers; track name) { <option [value]="name">{{ name }}</option> }
        </select>
      </div>
      <p>{{ records().length }} operações vinculadas ao pagador {{ payer() }}.</p>
      <h2>Relacionamentos observados</h2>
      <dl class="facts relationships">
        <dt>Pagador</dt><dd>{{ payer() }}</dd>
        @for (relation of relationships(); track relation.recipient) {
          <dt><a routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',entidade: payer(), recebedor: relation.recipient}">{{ relation.recipient }}</a></dt>
          <dd><meter min="0" [max]="records().length" [value]="relation.count" [attr.aria-label]="'Operações para ' + relation.recipient"></meter> {{ relation.count }} de {{ records().length }}</dd>
        }
      </dl>
      <a class="btn" routerLink="/transacoes" [queryParams]="{tipoTransacao:'pagamento',entidade: payer()}">Consultar operações do pagador</a>
    </section>
    <section class="card pad">
      <h2>Rede de relacionamentos</h2>
      <p>Explore conexões de até dois saltos. Um recebedor compartilhado é um vínculo observado na amostra.</p>
      <div class="field"><label for="degrees">Profundidade</label>
        <select id="degrees" #degrees (change)="depth.set(+degrees.value)">
          <option value="1">Relações diretas</option><option value="2">Até dois saltos</option>
        </select>
      </div>
      <ul class="network" aria-label="Rede navegável por conexões">
        @for (relation of network(); track relation.recipient) {
          <li><strong>{{ payer() }} → {{ relation.recipient }}</strong> · fan-out {{ network().length }} · fan-in {{ relation.fanIn }}
            @if (depth() === 2) {
              <ul>@for (other of relation.shared; track other) {
                <li>{{ relation.recipient }} ← <button class="btn secondary" (click)="payer.set(other)">Explorar {{ other }}</button></li>
              } @empty { <li>Sem outro pagador observado.</li> }</ul>
            }
          </li>
        }
      </ul>
    </section>
  `,
})
export class Entities {
  private readonly data = inject(SyntheticTransactions).records;
  protected readonly payers = [...new Set(this.data.map(item => item.payer))];
  protected readonly payer = signal(this.payers[0]);
  protected readonly records = computed(() => this.data.filter(item => item.payer === this.payer()));
  protected readonly depth = signal(1);
  protected readonly network = computed(() => this.relationships().map(({ recipient }) => {
    const sources = [...new Set(this.data.filter(item => item.recipient === recipient).map(item => item.payer))];
    return { recipient, fanIn: sources.length, shared: sources.filter(source => source !== this.payer()) };
  }));
  protected readonly relationships = computed(() => {
    const counts = new Map<string, number>();
    for (const { recipient } of this.records()) counts.set(recipient, (counts.get(recipient) ?? 0) + 1);
    return Array.from(counts, ([recipient, count]) => ({ recipient, count }));
  });
}
