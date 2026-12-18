import { Overview } from './dashboard';
import { Routes } from '@angular/router';
import { Reports } from './operational-views';
import { FraudTriage } from './fraud-triage';
import { Integrations } from './integrations';
import { IngestionPage } from './ingestion-page';
import { TransactionDetail, TransactionSearch } from './views';
import { receivingRoutes } from './receiving-page';

export const routes: Routes = [
  { path: '', component: Overview, title: 'Visão geral | Plataforma Pix' },
  { path: 'transacoes', component: TransactionSearch, title: 'Transações | Plataforma Pix' },
  { path: 'transacoes/:id', component: TransactionDetail, title: 'Ficha da transação | Plataforma Pix' },
  { path: 'fraudes', component: FraudTriage, title: 'Fraudes e regras | Plataforma Pix' },
  { path: 'integracoes', component: Integrations, title: 'Integrações | Plataforma Pix' },
  { path: 'ingestao', component: IngestionPage, title: 'Coleta de logs Pix | Plataforma Pix' },
  { path: 'relatorios', component: Reports, title: 'Relatórios | Plataforma Pix' },
  ...receivingRoutes,
  { path: '**', redirectTo: '' },
];
