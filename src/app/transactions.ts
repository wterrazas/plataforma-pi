import { Injectable } from '@angular/core';

export type FinancialStatus = 'Liquidada' | 'Rejeitada' | 'Desconhecida';

export interface Transaction {
  id: string;
  amount: number;
  status: FinancialStatus;
  events: readonly { requestId: string; service: string; result: string }[];
}

@Injectable({ providedIn: 'root' })
export class SyntheticTransactions {
  readonly records: readonly Transaction[] = [
    {
      id: 'PIX-SIM-001', amount: 185.40, status: 'Liquidada',
      events: [
        { requestId: 'REQ-SIM-101', service: 'Entrada Pix', result: 'Recebida' },
        { requestId: 'REQ-SIM-102', service: 'Liquidação', result: 'Confirmada' },
      ],
    },
    {
      id: 'PIX-SIM-002', amount: 72.00, status: 'Desconhecida',
      events: [
        { requestId: 'REQ-SIM-201', service: 'Entrada Pix', result: 'Recebida' },
        { requestId: 'REQ-SIM-202', service: 'Liquidação', result: 'Tempo de resposta excedido' },
      ],
    },
    {
      id: 'PIX-SIM-003', amount: 340.00, status: 'Rejeitada',
      events: [
        { requestId: 'REQ-SIM-301', service: 'Entrada Pix', result: 'Recebida' },
        { requestId: 'REQ-SIM-302', service: 'Validação', result: 'Dados inválidos' },
      ],
    },
  ];
}
