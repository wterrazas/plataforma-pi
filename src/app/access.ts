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

export const profileLanding: Record<Profile, { path: string; label: string }> = {
  'Operações': { path: '/transacoes', label: 'Consultar operações' },
  'Desenvolvimento': { path: '/transacoes/PIX-SIM-001', label: 'Examinar jornada técnica' },
  'Sustentação': { path: '/transacoes', label: 'Consultar transações' },
  'Fraudes': { path: '/fraudes', label: 'Revisar regras e sinais' },
  'Segurança': { path: '/fraudes', label: 'Revisar regras e sinais' },
  'Gestão': { path: '/relatorios', label: 'Consultar relatórios' },
  'Administração': { path: '/relatorios', label: 'Consultar relatórios' },
  'Auditoria': { path: '/relatorios', label: 'Consultar relatórios' },
};
