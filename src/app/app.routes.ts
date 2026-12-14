import { Overview } from './dashboard';
import { Routes } from '@angular/router';
import { Entities } from './analysis';
import { Intelligence } from './intelligence';
import { Administration, Cases, Reports, ServiceHealth } from './operational-views';
import { FraudTriage } from './fraud-triage';
import { TransactionDetail, TransactionSearch } from './views';
import { receivingRoutes } from './receiving-page';

export const routes: Routes = [
  { path: '', component: Overview, title: 'Visão geral | Plataforma Pix' },
  { path: 'transacoes', component: TransactionSearch, title: 'Transações | Plataforma Pix' },
  { path: 'transacoes/:id', component: TransactionDetail, title: 'Ficha da transação | Plataforma Pix' },
  { path: 'inteligencia', component: Intelligence, title: 'Inteligência transacional | Plataforma Pix' },
  { path: 'entidades', component: Entities, title: 'Entidades e relacionamentos | Plataforma Pix' },
  { path: 'fraudes', component: FraudTriage, title: 'Fraudes e regras | Plataforma Pix' },
  { path: 'seguranca', component: ServiceHealth, data: { area: 'seguranca' }, title: 'Segurança de APIs | Plataforma Pix' },
  { path: 'performance', component: ServiceHealth, data: { area: 'performance' }, title: 'Performance e qualidade | Plataforma Pix' },
  { path: 'investigacoes', component: Cases, title: 'Alertas e investigações | Plataforma Pix' },
  { path: 'relatorios', component: Reports, title: 'Relatórios | Plataforma Pix' },
  { path: 'administracao', component: Administration, title: 'Administração e auditoria | Plataforma Pix' },
  ...receivingRoutes,
  { path: '**', redirectTo: '' },
];
