import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { calendarWindows, withinCalendar } from './calendar';
import { formatBRL, SyntheticTransactions } from './transactions';

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Inteligência transacional</h1>
      <p>Compare os mesmos dias do mês. Volume indica operações distintas e valor liquidado inclui apenas liquidações confirmadas.</p>
      <div class="actions">
        <div class="field"><label for="faixa">Faixa de dias</label>
          <select id="faixa" #range [value]="endDay()" (change)="endDay.set(+range.value)">
            <option value="31">Até o fim do mês</option><option value="2">Até o dia 2</option><option value="1">Até o dia 1</option>
          </select>
        </div>
        <div class="field"><label for="start-day">Dia inicial de cada mês</label>
          <input id="start-day" #start type="number" min="1" max="31" [value]="startDay()" (change)="startDay.set(start.validity.valid ? (start.valueAsNumber || 1) : 1)">
        </div>
        <div class="field"><label for="region-calendar">Calendário de feriados</label>
          <select id="region-calendar" #region [value]="regional() ? 'regional' : 'national'" (change)="regional.set(region.value === 'regional')">
            <option value="national">Nacional da amostra</option><option value="regional">Regional simulado</option>
          </select>
        </div>
        <div class="field"><label for="calendar-window">Calendário</label>
          <select id="calendar-window" #calendar [value]="window()" (change)="window.set(calendar.value)">
            @for (option of windows; track option[0]) { <option [value]="option[0]">{{ option[1] }}</option> }
          </select>
        </div>
        <div class="field"><label for="dimensao">Agrupar por</label>
          <select id="dimensao" #group [value]="byStatus() ? 'resultado' : 'total'" (change)="byStatus.set(group.value === 'resultado')">
            <option value="total">Mês</option><option value="resultado">Mês e resultado</option>
          </select>
        </div>
      </div>
      <p>O calendário regional adiciona um feriado fictício em 05/11. A faixa vale para ambos os meses, inclusive em recortes parciais.</p>
      @if (startDay() > endDay()) {
        <p role="status">O dia inicial está depois do final. Ajuste a faixa para consultar registros.</p>
      }
      @if (saved()) { <p role="status">Consulta salva nesta sessão.</p> }
      <div class="actions">
        <button class="btn secondary" (click)="save()">Salvar consulta demonstrativa</button>
        <button class="btn secondary" [disabled]="!saved()" (click)="restore()">Restaurar consulta salva</button>
      </div>
      <div class="table-scroll" tabindex="0" aria-label="Comparativo mensal">
        <table>
          <thead><tr><th scope="col">Período</th><th scope="col">Resultado</th><th scope="col">Volume</th><th scope="col">Valor liquidado</th></tr></thead>
          <tbody>
            @for (row of rows(); track row.month + row.status) {
              <tr><th scope="row"><a routerLink="/transacoes" [queryParams]="{mes: row.month, dia: endDay(), inicio: startDay(), regional: regional() ? 1 : null, janela: window(), status: row.status}">{{ row.label }}</a></th>
                <td>{{ row.status || 'Todos' }}</td><td>{{ row.count }}</td><td>{{ currency.format(row.amount) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <p>Variação de valor liquidado entre outubro e novembro: <strong>{{ currency.format(change()) }}</strong>.</p>
    </section>
    <section class="card pad">
      <h2>Explorar a amostra selecionada</h2>
      <div class="field"><label for="exploration">Análise</label>
        <select id="exploration" #analysis (change)="view.set(analysis.value)">
          <option value="pivot">Pivô por pagador e resultado</option>
          <option value="cohort">Coortes de pagadores</option>
          <option value="funnel">Funil da jornada</option>
        </select>
      </div>
      @switch (view()) {
        @case ('cohort') {
          <p>A coorte usa o primeiro mês do pagador na amostra completa. A recorrência usa a janela selecionada.</p>
          <table><thead><tr><th scope="col">Primeiro mês</th><th scope="col">Pagadores</th><th scope="col">Recorrentes</th></tr></thead>
            <tbody>@for (row of cohorts(); track row.month) {
              <tr><th scope="row">{{ row.month }}</th><td>{{ row.total }}</td><td>{{ row.returning }}</td></tr>
            }</tbody>
          </table>
        }
        @case ('funnel') {
          <ol><li>Recebidas: {{ selected().length }}</li><li>Resultado conhecido: {{ known() }}</li>
            <li>Liquidadas: {{ settled() }}</li></ol>
          <p>As etapas contam operações distintas. O resultado conhecido inclui liquidações e rejeições.</p>
        }
        @default {
          <div class="table-scroll" tabindex="0" aria-label="Pivô de resultados por pagador">
            <table><thead><tr><th scope="col">Pagador</th><th scope="col">Liquidadas</th><th scope="col">Rejeitadas</th><th scope="col">Desconhecidas</th><th scope="col">Participação</th></tr></thead>
              <tbody>@for (row of pivot(); track row.payer) {
                <tr><th scope="row"><a routerLink="/transacoes" [queryParams]="{entidade: row.payer, janela: window(), dia: endDay(), inicio: startDay(), regional: regional() ? 1 : null}">{{ row.payer }}</a></th>
                  <td>{{ row.settled }}</td><td>{{ row.rejected }}</td><td>{{ row.unknown }}</td><td>{{ percent.format(row.share) }}</td></tr>
              } @empty { <tr><td colspan="5">Sem operações nessa janela.</td></tr> }</tbody>
            </table>
          </div>
        }
      }
    </section>
  `,
})
export class Analytics {
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly currency = formatBRL;
  protected readonly endDay = signal(31);
  protected readonly startDay = signal(1);
  protected readonly regional = signal(false);
  protected readonly byStatus = signal(false);
  protected readonly windows = calendarWindows;
  protected readonly window = signal('todos');
  protected readonly view = signal('pivot');
  protected readonly percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  protected readonly saved = signal<{ endDay: number; startDay: number; regional: boolean; window: string; grouped: boolean } | null>(null);

  protected save(): void {
    this.saved.set({ endDay: this.endDay(), startDay: this.startDay(), regional: this.regional(), window: this.window(), grouped: this.byStatus() });
  }

  protected restore(): void {
    const saved = this.saved();
    if (!saved) return;
    this.endDay.set(saved.endDay);
    this.startDay.set(saved.startDay);
    this.regional.set(saved.regional);
    this.window.set(saved.window);
    this.byStatus.set(saved.grouped);
  }
  private readonly months = [['2026-10', 'Outubro de 2026'], ['2026-11', 'Novembro de 2026']];
  protected readonly selected = computed(() => this.records.filter(item => withinCalendar(item.date, this.window(), this.endDay(), this.startDay(), this.regional())));
  protected readonly known = computed(() => this.selected().filter(item => item.status !== 'Desconhecida').length);
  protected readonly settled = computed(() => this.selected().filter(item => item.status === 'Liquidada').length);
  protected readonly pivot = computed(() => [...new Set(this.selected().map(item => item.payer))].map(payer => {
    const records = this.selected().filter(item => item.payer === payer);
    return {
      payer, share: records.length / this.selected().length,
      settled: records.filter(item => item.status === 'Liquidada').length,
      rejected: records.filter(item => item.status === 'Rejeitada').length,
      unknown: records.filter(item => item.status === 'Desconhecida').length,
    };
  }).sort((a, b) => b.share - a.share));
  protected readonly cohorts = computed(() => this.months.map(([month]) => {
    const payers = this.pivot().filter(({ payer }) => this.records
      .filter(item => item.payer === payer).map(item => item.date.slice(0, 7)).sort()[0] === month);
    const returning = payers.filter(({ payer }) => this.selected()
      .some(item => item.payer === payer && item.date.slice(0, 7) > month));
    return { month, total: payers.length, returning: returning.length };
  }));
  protected readonly rows = computed(() => this.months.flatMap(([month, label]) =>
    (this.byStatus() ? ['Liquidada', 'Rejeitada', 'Desconhecida'] : ['']).map(status => {
      const records = this.selected().filter(item => item.date.startsWith(month) && (!status || item.status === status));
      return { month, label, status, count: records.length, amount: records.reduce((sum, item) =>
        sum + (item.status === 'Liquidada' ? item.amount : 0), 0) };
    })));
  protected readonly change = computed(() => this.rows().reduce((sum, row) =>
    sum + row.amount * (row.month === '2026-11' ? 1 : -1), 0));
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
          <dt><a routerLink="/transacoes" [queryParams]="{entidade: payer(), recebedor: relation.recipient}">{{ relation.recipient }}</a></dt>
          <dd><meter min="0" [max]="records().length" [value]="relation.count" [attr.aria-label]="'Operações para ' + relation.recipient"></meter> {{ relation.count }} de {{ records().length }}</dd>
        }
      </dl>
      <a class="btn" routerLink="/transacoes" [queryParams]="{entidade: payer()}">Consultar operações do pagador</a>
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
