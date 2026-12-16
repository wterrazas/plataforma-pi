import { Overview } from './dashboard';
import { Routes } from '@angular/router';
import { Administration, Reports } from './operational-views';
import { FraudTriage } from './fraud-triage';
import { TransactionDetail, TransactionSearch } from './views';
import { receivingRoutes } from './receiving-page';

export const routes: Routes = [
  { path: '', component: Overview, title: 'Visão geral | Plataforma Pix' },
  { path: 'transacoes', component: TransactionSearch, title: 'Transações | Plataforma Pix' },
  { path: 'transacoes/:id', component: TransactionDetail, title: 'Ficha da transação | Plataforma Pix' },
  { path: 'fraudes', component: FraudTriage, title: 'Fraudes e regras | Plataforma Pix' },
  { path: 'relatorios', component: Reports, title: 'Relatórios | Plataforma Pix' },
  { path: 'administracao', component: Administration, title: 'Administração e auditoria | Plataforma Pix' },
  ...receivingRoutes,
  { path: '**', redirectTo: '' },
];
