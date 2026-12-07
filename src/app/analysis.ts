import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatBRL, SyntheticTransactions } from './transactions';

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Inteligência transacional</h1>
      <p>Compare os mesmos dias do mês. Volume indica operações distintas e valor liquidado inclui apenas liquidações confirmadas.</p>
      <div class="actions">
        <div class="field"><label for="faixa">Faixa de dias</label>
          <select id="faixa" #range (change)="endDay.set(+range.value)">
            <option value="31">Mês inteiro</option><option value="2">Dias 1 e 2</option><option value="1">Dia 1</option>
          </select>
        </div>
        <div class="field"><label for="dimensao">Agrupar por</label>
          <select id="dimensao" #group (change)="byStatus.set(group.value === 'resultado')">
            <option value="total">Mês</option><option value="resultado">Mês e resultado</option>
          </select>
        </div>
      </div>
      @if (saved()) { <p role="status">Consulta salva nesta tela para os dias 1 a {{ saved() }}.</p> }
      <div class="actions">
        <button class="btn secondary" (click)="saved.set(endDay())">Salvar consulta demonstrativa</button>
        <button class="btn secondary" [disabled]="!saved()" (click)="endDay.set(saved()); range.value = saved().toString()">Restaurar faixa salva</button>
      </div>
      <div class="table-scroll" tabindex="0" aria-label="Comparativo mensal">
        <table>
          <thead><tr><th scope="col">Período</th><th scope="col">Resultado</th><th scope="col">Volume</th><th scope="col">Valor liquidado</th></tr></thead>
          <tbody>
            @for (row of rows(); track row.month + row.status) {
              <tr><th scope="row"><a routerLink="/transacoes" [queryParams]="{mes: row.month, dia: endDay(), status: row.status}">{{ row.label }}</a></th>
                <td>{{ row.status || 'Todos' }}</td><td>{{ row.count }}</td><td>{{ currency.format(row.amount) }}</td></tr>
            }
          </tbody>
        </table>
      </div>
      <p>Variação de valor liquidado entre outubro e novembro: <strong>{{ currency.format(change()) }}</strong>.</p>
    </section>
  `,
})
export class Analytics {
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly currency = formatBRL;
  protected readonly endDay = signal(31);
  protected readonly byStatus = signal(false);
  protected readonly saved = signal(0);
  private readonly months = [['2026-10', 'Outubro de 2026'], ['2026-11', 'Novembro de 2026']];
  private readonly selected = computed(() => this.records.filter(item => +item.date.slice(-2) <= this.endDay()));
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
        <select id="payer" #payerSelect (change)="payer.set(payerSelect.value)">
          @for (name of payers; track name) { <option [value]="name">{{ name }}</option> }
        </select>
      </div>
      <p>{{ records().length }} operações vinculadas ao pagador {{ payer() }}.</p>
      <h2>Relacionamentos observados</h2>
      <ul>
        @for (relation of relationships(); track relation.recipient) {
          <li>{{ payer() }} → {{ relation.recipient }} · {{ relation.count }} operações</li>
        }
      </ul>
      <a class="btn" routerLink="/transacoes" [queryParams]="{entidade: payer()}">Consultar operações do pagador</a>
    </section>
  `,
})
export class Entities {
  private readonly data = inject(SyntheticTransactions).records;
  protected readonly payers = [...new Set(this.data.map(item => item.payer))];
  protected readonly payer = signal(this.payers[0]);
  protected readonly records = computed(() => this.data.filter(item => item.payer === this.payer()));
  protected readonly relationships = computed(() => {
    const counts = new Map<string, number>();
    for (const { recipient } of this.records()) counts.set(recipient, (counts.get(recipient) ?? 0) + 1);
    return Array.from(counts, ([recipient, count]) => ({ recipient, count }));
  });
}
