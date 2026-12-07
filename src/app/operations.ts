import { Injectable, signal } from '@angular/core';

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
  active: boolean;
}

@Injectable({ providedIn: 'root' })
export class DemoOperations {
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

  addRule(title: string, threshold: number): void {
    if (!title.trim() || !Number.isFinite(threshold) || threshold <= 0) return;
    this.rules.update(items => [...items, { id: items.length + 1, title: title.trim(), threshold, active: true }]);
    this.record('Regra criada: ' + title.trim());
  }

  toggleRule(id: number): void {
    this.rules.update(items => items.map(item => item.id === id ? { ...item, active: !item.active } : item));
    this.record('Regra ' + id + ' alterada');
  }
}
