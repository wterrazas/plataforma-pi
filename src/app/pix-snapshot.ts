import type { Transaction } from './transactions';

export interface PixParty {
  nome?: string;
  documentoFiscal?: string;
  tipoPessoa?: string;
  nomeISPB?: string;
  ispb?: string;
  numeroAgencia?: string;
  tipoConta?: string;
  numeroConta?: string;
}

export type ObservedTransaction = Omit<Transaction, 'amount'> & {
  amount: number | null;
  initiationType?: string;
  payerDetails?: PixParty;
  recipientDetails?: PixParty;
};
