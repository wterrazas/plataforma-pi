import { Routes } from '@angular/router';
import { Overview, TransactionDetail, TransactionSearch } from './views';

export const routes: Routes = [
  { path: '', component: Overview, title: 'Visão geral | Plataforma Pix' },
  { path: 'transacoes', component: TransactionSearch, title: 'Transações | Plataforma Pix' },
  { path: 'transacoes/:id', component: TransactionDetail, title: 'Ficha da transação | Plataforma Pix' },
  { path: '**', redirectTo: '' },
];
