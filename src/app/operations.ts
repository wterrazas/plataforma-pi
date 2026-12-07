import { inject, Injectable, signal } from '@angular/core';
import { DemoAccess } from './access';
import { FinancialStatus } from './transactions';

interface Investigation {
  id: string;
  transaction: string;
  reason: string;
  status: 'Em triagem' | 'Em investigação' | 'Encerrada';
  notes: readonly string[];
}

interface Rule {
  id: number;
  title: string;
  threshold: number;
  status?: FinancialStatus;
  active: boolean;
}

interface ExportJob {
  id: number;
  label: string;
  href: string;
  state: 'Em processamento' | 'Disponível' | 'Falhou';
}

@Injectable({ providedIn: 'root' })
export class DemoOperations {
  private readonly access = inject(DemoAccess);
  readonly jobs = signal<readonly ExportJob[]>([]);
  readonly retention = signal(30);

  queueExport(label: string, href: string, fail: boolean): void {
    const id = this.jobs().length + 1;
    this.jobs.update(jobs => [...jobs, { id, label, href, state: 'Em processamento' }]);
    this.record('Relatório ' + id + ' solicitado');
    setTimeout(() => {
      this.jobs.update(jobs => jobs.map(job => job.id !== id ? job :
        { ...job, state: fail ? 'Falhou' : 'Disponível' }));
      this.record('Relatório ' + id + (fail ? ' falhou' : ' concluído'));
    }, 500);
  }

  setRetention(days: number): void {
    if (this.access.profile() !== 'Administração' || ![7, 30, 90].includes(days)) return;
    this.retention.set(days);
    this.record('Retenção demonstrativa ajustada para ' + days + ' dias');
  }

  readonly cases = signal<readonly Investigation[]>([
    { id: 'CASO-01', transaction: 'PIX-SIM-002', reason: 'Timeout sem confirmação financeira',
      status: 'Em triagem', notes: [] },
  ]);
  readonly rules = signal<readonly Rule[]>([
    { id: 1, title: 'Valor a partir do limite', threshold: 250, active: true },
  ]);
  readonly audit = signal<readonly string[]>(['Sessão sintética iniciada']);

  record(action: string): void {
    this.audit.update(items => [action, ...items]);
  }

  createCase(transaction: string): Investigation {
    const existing = this.cases().find(item => item.transaction === transaction);
    if (existing) return existing;
    const item: Investigation = {
      id: 'CASO-' + String(this.cases().length + 1).padStart(2, '0'),
      transaction, reason: 'Evidência vinculada na ficha', status: 'Em triagem', notes: [],
    };
    this.cases.update(items => [...items, item]);
    this.record(item.id + ' aberto');
    return item;
  }

  updateCase(id: string, status: Investigation['status'], note: string): void {
    this.cases.update(items => items.map(item => item.id !== id ? item : {
      ...item, status, notes: note.trim() ? [...item.notes, note.trim()] : item.notes,
    }));
    this.record(id + ' atualizado');
  }

  addRule(title: string, threshold: number, status?: FinancialStatus): void {
    if (!title.trim() || !Number.isFinite(threshold) || threshold <= 0) return;
    this.rules.update(items => [...items, { id: items.length + 1, title: title.trim(), threshold, status, active: true }]);
    this.record('Regra criada: ' + title.trim());
  }

  toggleRule(id: number): void {
    this.rules.update(items => items.map(item => item.id === id ? { ...item, active: !item.active } : item));
    this.record('Regra ' + id + ' alterada');
  }
}
