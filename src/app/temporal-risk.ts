import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DemoOperations } from './operations';
import { SyntheticTransactions } from './transactions';

@Component({
  selector: 'pix-temporal-risk',
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h2>Frequência e risco explicável</h2>
      <p>Compare a frequência por pagador com a média dos meses sintéticos anteriores. O índice mede intensidade perante o limiar selecionado.</p>
      <div class="actions">
        <div class="field"><label for="days">Janela recorrente</label>
          <select id="days" #days (change)="endDay.set(+days.value)">
            <option value="31">Mês acumulado completo</option><option value="2">Primeiros dois dias</option><option value="1">Primeiro dia</option>
          </select>
        </div>
        <div class="field"><label for="frequency">Limiar de operações por janela</label>
          <select id="frequency" #threshold (change)="limit.set(+threshold.value)">
            <option value="2">2 operações</option><option value="1">1 operação</option><option value="3">3 operações</option>
          </select>
        </div>
      </div>
      <div class="table-scroll" tabindex="0" aria-label="Comparação de frequência por pagador">
        <table>
          <thead><tr><th scope="col">Pagador</th><th scope="col">Novembro</th><th scope="col">Média anterior</th><th scope="col">Índice</th><th scope="col">Classificação</th></tr></thead>
          <tbody>
            @for (row of rows(); track row.payer) {
              <tr>
                <th scope="row"><a routerLink="/transacoes" [queryParams]="{entidade: row.payer, mes: '2026-11', dia: endDay()}">{{ row.payer }}</a></th>
                <td>{{ row.current.length }}</td><td>{{ row.baseline }}</td><td>{{ row.score }} / 100</td>
                <td>{{ row.reason }}
                  @if (row.current.length && row.current.length >= limit()) {
                    <button type="button" class="btn secondary" (click)="link(row.current[0].id)">Registrar {{ row.payer }}</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (caseId()) { <p role="status">Evidência vinculada a <a routerLink="/investigacoes">{{ caseId() }}</a>.</p> }
      <details>
        <summary>Como ler o índice</summary>
        <p>Use 100 × operações na janela ÷ limiar, limitado a 100. Uma frequência acima da média é um desvio da amostra. Um resultado recorrente pode atingir o limiar sem aumento de frequência. A referência inclui apenas outubro.</p>
      </details>
    </section>
  `,
})
export class TemporalRisk {
  private readonly records = inject(SyntheticTransactions).records;
  private readonly operations = inject(DemoOperations);
  protected readonly endDay = signal(31);
  protected readonly limit = signal(2);
  protected readonly caseId = signal('');
  protected readonly rows = computed(() => [...new Set(this.records.map(item => item.payer))].map(payer => {
    const selected = this.records.filter(item => item.payer === payer && +item.date.slice(-2) <= this.endDay());
    const current = selected.filter(item => item.date.startsWith('2026-11'));
    const baseline = selected.filter(item => item.date.startsWith('2026-10')).length;
    const score = Math.min(100, Math.round(100 * current.length / this.limit()));
    const reason = current.length > baseline ? 'Acima da referência' :
      current.length >= this.limit() ? 'Recorrência no limiar' : 'Abaixo do limiar';
    return { payer, current, baseline, score, reason };
  }));
  protected link(id: string): void {
    this.caseId.set(this.operations.createCase(id, 'Frequência sintética no limiar definido').id);
  }
}
