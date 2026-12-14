import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SyntheticTransactions } from './transactions';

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
