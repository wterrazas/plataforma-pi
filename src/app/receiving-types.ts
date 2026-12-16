import type { PixParty } from './pix-snapshot';
import type { TraceEvent } from './transactions';

export type ReceivingChannel = 'principal' | 'secundario';
export type ReceivingStatus = 'Crédito registrado' | 'Validação negativa' | 'Sem confirmação observada' | 'Aguardando confirmação';
export interface ReceivingEvent extends TraceEvent { eventId:string; url?:string }
export interface ReceivingRow {
  id:string; endToEnd?:string; original?:string; type:'credito'|'devolucao'; amount:number|null; status:ReceivingStatus;
  payer?:PixParty; recipient?:PixParty; startedAt:string; finishedAt?:string; creditedAt?:string;
  validationId?:string; jdpiId?:string; creditId?:string; creditTime?:string; batchId?:string; batchSize?:number;
  refundCode?:string; refundReason?:string; validationReason?:string; validationReasonDetail?:string; validationTime?:string;
  events?:ReceivingEvent[];
}
export interface ReceivingMetrics {
  pre:number|null; post:number|null; full:number|null; rate:number|null;
  preCount:number; postCount:number; fullCount:number; rateCount:number;
}
export interface ReceivingPoint extends ReceivingMetrics {
  start:string;end:string;entries:number;notified:number;credited:number;
  creditCount:number;refundCount:number;creditValue:number;refundValue:number;
}
export interface ReceivingInstitution {
  key:string;name:string;value:number;share:number;current:(number|null)[];previous:(number|null)[]|null;
}
export interface ReceivingBar { key:string;label:string;count:number }
export interface ReceivingTab { status:string;total:number;blocks:Record<string,ReceivingBar[]> }
export interface ReceivingDashboard {
  series:ReceivingPoint[];metrics:ReceivingMetrics;total:number;batches:number;items:number;creditCount:number;creditValue:number;
  issues:string[];ranking:Record<string,ReceivingInstitution[]>;diagnostics:ReceivingTab[];
  waiting:{key:string;label:string;states:Record<string,number>}[];
  previous:{series:ReceivingPoint[];metrics:ReceivingMetrics;issues:string[]}|null;
}
