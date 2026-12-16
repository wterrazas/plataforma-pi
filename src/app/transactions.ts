import { Injectable } from '@angular/core';

export type FinancialStatus = 'Liquidada' | 'Rejeitada' | 'Aguardando confirmação' | 'Desconhecida' | 'Débito confirmado' | 'Não mapeado';

export const financialBadgeClass: Record<FinancialStatus, string> = {
  Liquidada: 'badge',
  'Débito confirmado': 'badge',
  Rejeitada: 'badge danger',
  'Aguardando confirmação': 'badge warning',
  Desconhecida: 'badge gray',
  'Não mapeado': 'badge gray',
};

export interface Transaction {
  id: string;
  confirmedAt?: string;
  amount: number;
  date: string;
  startedAt?: string;
  finishedAt?: string;
  payer: string;
  recipient: string;
  status: FinancialStatus;
  events: readonly TraceEvent[];
  complete?: boolean;
  identifiers?: Record<string, string>;
}

export interface TraceEvent {
  requestId: string;
  documentId?: string;
  service: string;
  result: string;
  startedAt?: string;
  startMs: number;
  durationMs: number;
  parentRequestId?: string;
  financialId?: string;
  attempt?: number;
  stage?: number;
  method?: string;
  httpStatus?: number;
  loggedDurationMs?: number;
  outboundErrors?: number;
  traceId?: string;
  diagnostic?: { warnings: number; errors: number; exception?: string };
  indices?: readonly string[];
  indexPattern?: string;
  steps?: readonly { offsetMs: number; event: string; httpStatus?: number }[];
  correlation?: { kind: 'Confirmada' | 'Inferida' | 'Conflitante' | 'Órfã'; evidence: string };
}

export const formatBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function httpMethodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
    case 'OPTIONS': return 'badge blue';
    case 'POST':
    case 'PATCH': return 'badge';
    case 'PUT': return 'badge warn';
    case 'DELETE': return 'badge danger';
    default: return 'badge gray';
  }
}
export const formatDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' });

@Injectable({ providedIn: 'root' })
export class SyntheticTransactions {
  private readonly november: readonly Transaction[] = [
    {
      id: 'PIX-SIM-001', amount: 185.40, date: '2026-11-01', payer: 'ALFA', recipient: 'DELTA', status: 'Liquidada',
      events: [
        { requestId: 'REQ-SIM-101', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 18 },
        { requestId: 'REQ-SIM-102', parentRequestId: 'REQ-SIM-101', service: 'Liquidação',
          result: 'Confirmada', startMs: 18, durationMs: 123, financialId: 'E2E-SIM-001',
          correlation: { kind: 'Confirmada', evidence: 'O registro de liquidação referencia o Request-ID da entrada.' } },
        { requestId: 'REQ-SIM-103', parentRequestId: 'REQ-SIM-101', service: 'Catálogo',
          result: 'Resposta disponível', startMs: 20, durationMs: 41,
          correlation: { kind: 'Inferida', evidence: 'Proximidade temporal no mesmo serviço de entrada. O registro não carrega o identificador financeiro.' } },
        { requestId: 'REQ-SIM-104', parentRequestId: 'REQ-SIM-103', service: 'Cache do catálogo',
          result: 'Leitura concluída', startMs: 25, durationMs: 9 },
        { requestId: 'REQ-SIM-105', service: 'Conciliação',
          result: 'Identificador divergente', startMs: 160, durationMs: 8, financialId: 'E2E-SIM-CONFLITO',
          correlation: { kind: 'Conflitante', evidence: 'Identificador financeiro incompatível com a confirmação. Registro candidato mantido separado.' } },
        { requestId: 'REQ-SIM-106', service: 'Mensageria',
          result: 'Evento recebido sem referência', startMs: 175, durationMs: 3,
          correlation: { kind: 'Órfã', evidence: 'Sem Request-ID pai nem identificador financeiro. Consta apenas como evento candidato.' } },
      ],
    },
    {
      id: 'PIX-SIM-002', amount: 72.00, date: '2026-11-02', payer: 'ALFA', recipient: 'GAMA', status: 'Desconhecida',
      events: [
        { requestId: 'REQ-SIM-201', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 17 },
        { requestId: 'REQ-SIM-202', parentRequestId: 'REQ-SIM-201', service: 'Liquidação',
          result: 'Tempo de resposta excedido', startMs: 17, durationMs: 1000, attempt: 1 },
        { requestId: 'REQ-SIM-203', parentRequestId: 'REQ-SIM-201', service: 'Liquidação',
          result: 'Retentativa sem confirmação', startMs: 1020, durationMs: 1000, attempt: 2 },
      ],
    },
    {
      id: 'PIX-SIM-003', amount: 340.00, date: '2026-11-03', payer: 'BETA', recipient: 'DELTA', status: 'Rejeitada',
      events: [
        { requestId: 'REQ-SIM-301', service: 'Entrada Pix', result: 'Recebida', startMs: 0, durationMs: 16 },
        { requestId: 'REQ-SIM-302', parentRequestId: 'REQ-SIM-301', service: 'Validação', result: 'Dados inválidos', startMs: 16, durationMs: 29 },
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
      events: record.events.map(event => ({
        ...event, requestId: event.requestId + '-OUT',
        parentRequestId: event.parentRequestId && event.parentRequestId + '-OUT',
        financialId: event.financialId && event.financialId + '-OUT',
      })),
    })),
  ];
}
