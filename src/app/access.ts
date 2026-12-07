import { Injectable, signal } from '@angular/core';

export const profiles = [
  'Operações', 'Desenvolvimento', 'Sustentação', 'Fraudes',
  'Segurança', 'Gestão', 'Administração', 'Auditoria',
] as const;
export type Profile = typeof profiles[number];

@Injectable({ providedIn: 'root' })
export class DemoAccess {
  readonly profile = signal<Profile>('Operações');
}

export const workspaces = [
  { path: 'inteligencia', title: 'Inteligência transacional' },
  { path: 'entidades', title: 'Entidades e relacionamentos' },
  { path: 'fraudes', title: 'Fraudes e regras' },
  { path: 'seguranca', title: 'Segurança de APIs' },
  { path: 'performance', title: 'Performance e qualidade' },
  { path: 'investigacoes', title: 'Alertas e investigações' },
  { path: 'relatorios', title: 'Relatórios' },
  { path: 'administracao', title: 'Administração e auditoria' },
] as const;
