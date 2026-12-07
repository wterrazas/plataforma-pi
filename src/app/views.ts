import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SyntheticTransactions } from './transactions';

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Visão geral</h1>
      <p>Acompanhe o resultado financeiro conhecido e investigue operações sem confirmação.</p>
      <div class="grid stats">
        <div class="card stat"><span>Operações simuladas</span><div class="value">{{ total }}</div></div>
        <div class="card stat"><span>Resultado desconhecido</span><div class="value">{{ unknown }}</div></div>
      </div>
      <p><a class="btn" routerLink="/transacoes">Consultar transações</a></p>
    </section>
  `,
})
export class Overview {
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly total = this.records.length;
  protected readonly unknown = this.records.filter(record => record.status === 'Desconhecida').length;
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <h1>Transações</h1>
      <div class="field">
        <label for="busca">Identificador da operação ou Request-ID</label>
        <input #search id="busca" name="busca" type="search" autocomplete="off" spellcheck="false"
               (input)="query.set(search.value)">
      </div>
      <p role="status">{{ filtered().length }} operações encontradas</p>
      @if (filtered().length) {
        <table>
          <thead><tr><th scope="col">Operação</th><th scope="col">Valor</th><th scope="col">Resultado</th></tr></thead>
          <tbody>
            @for (record of filtered(); track record.id) {
              <tr>
                <td><a [routerLink]="['/transacoes', record.id]">{{ record.id }}</a></td>
                <td>{{ currency.format(record.amount) }}</td><td>{{ record.status }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p>Confira o identificador ou limpe a busca para consultar todas as operações.</p>
      }
    </section>
  `,
  styles: ['td, th { white-space: normal; overflow-wrap: anywhere; } td a { text-decoration: underline; }'],
})
export class TransactionSearch {
  private readonly records = inject(SyntheticTransactions).records;
  protected readonly currency = currency;
  protected readonly query = signal('');
  protected readonly filtered = computed(() => {
    const query = this.query().trim().toUpperCase();
    return this.records.filter(record =>
      record.id.includes(query) || record.events.some(event => event.requestId.includes(query)));
  });
}

@Component({
  imports: [RouterLink],
  template: `
    <section class="card pad">
      <p><a routerLink="/transacoes">Voltar às transações</a></p>
      @if (record(); as item) {
        <h1>{{ item.id }}</h1>
        <p>{{ currency.format(item.amount) }} · Resultado financeiro: <strong>{{ item.status }}</strong></p>
        @if (item.status === 'Desconhecida') {
          <p class="alert info">A chamada excedeu o tempo de resposta. Os eventos disponíveis ainda não confirmam o resultado financeiro.</p>
        }
        <h2>Jornada técnica</h2>
        <ol>
          @for (event of item.events; track event.requestId) {
            <li><strong>{{ event.service }}</strong> · {{ event.result }} · <code>{{ event.requestId }}</code></li>
          }
        </ol>
      } @else {
        <h1>Operação indisponível</h1>
        <p>Volte à lista para escolher uma operação sintética disponível.</p>
      }
    </section>
  `,
})
export class TransactionDetail {
  private readonly records = inject(SyntheticTransactions).records;
  readonly id = input.required<string>();
  protected readonly currency = currency;
  protected readonly record = computed(() => this.records.find(item => item.id === this.id()));
}
