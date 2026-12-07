import { Injectable } from '@angular/core';

export type FinancialStatus = 'Liquidada' | 'Rejeitada' | 'Desconhecida';

export interface Transaction {
  id: string;
  amount: number;
  date: string;
  payer: string;
  recipient: string;
  status: FinancialStatus;
  events: readonly TraceEvent[];
}

export interface TraceEvent {
  requestId: string;
  service: string;
  result: string;
  startMs: number;
  durationMs: number;
}

export const formatBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' });

@Injectable({ providedIn: 'root' })
export class SyntheticTransactions {
  private readonly november: readonly Transaction[] = [
    {
      id: 'PIX-SIM-001', amount: 185.40, date: '2026-11-01', payer: 'ALFA', recipient: 'DELTA', status: 'Liquidada',
      events: [
        { requestId: 'REQ-SIM-101', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 18 },
        { requestId: 'REQ-SIM-102', service: 'Liquidação', result: 'Confirmada', startMs: 18, durationMs: 123 },
      ],
    },
    {
      id: 'PIX-SIM-002', amount: 72.00, date: '2026-11-02', payer: 'ALFA', recipient: 'GAMA', status: 'Desconhecida',
      events: [
        { requestId: 'REQ-SIM-201', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 17 },
        { requestId: 'REQ-SIM-202', service: 'Liquidação', result: 'Tempo de resposta excedido', startMs: 17, durationMs: 1000 },
      ],
    },
    {
      id: 'PIX-SIM-003', amount: 340.00, date: '2026-11-03', payer: 'BETA', recipient: 'DELTA', status: 'Rejeitada',
      events: [
        { requestId: 'REQ-SIM-301', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 16 },
        { requestId: 'REQ-SIM-302', service: 'Validação', result: 'Dados inválidos', startMs: 16, durationMs: 29 },
      ],
    },
  ];

  readonly records: readonly Transaction[] = [
    ...this.november,
    ...this.november.map((record, index): Transaction => ({
      ...record,
      id: 'PIX-SIM-00' + (index + 4),
      date: record.date.replace('-11-', '-10-'),
      amount: Math.round(record.amount * 75) / 100,
      events: record.events.map(event => ({ ...event, requestId: event.requestId + '-OUT' })),
    })),
  ];
}
