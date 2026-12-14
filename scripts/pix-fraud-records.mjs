import { createHmac, randomBytes } from 'node:crypto';

const key = randomBytes(32);
function account(party) {
  const fields = [party?.ispb, party?.numeroAgencia, party?.numeroConta];
  if (fields.some(value=>value==null || !String(value).trim())) return null;
  const normalized = fields.map(value=>String(value).trim().replace(/^0+(?=\d)/,''));
  return createHmac('sha256',key).update(JSON.stringify(normalized)).digest('base64url');
}

export function fraudRecords(result, channel) {
  const rows=[];
  let excluded=0;
  const from=Date.parse(result.period.start), to=Date.parse(result.period.end);
  for(const row of result.records) {
    const payment=channel==='pagamento';
    const at=Date.parse(payment?row.initiatedAt:row.creditedAt);
    if(!(at>=from&&at<to))continue;
    const payer=payment?row.payerDetails:row.payer, receiver=payment?row.recipientDetails:row.recipient;
    const payerKey=account(payer), receiverKey=account(receiver);
    if(!payerKey||!receiverKey||!Number.isFinite(row.amount)) { excluded++;continue; }
    rows.push({id:row.id,endToEnd:row.endToEnd??row.id,at,amount:row.amount,
      payer:payer?.nome||'Pagador sem nome',receiver:receiver?.nome||'Recebedor sem nome',payerKey,receiverKey});
  }
  return {rows,excluded,issues:result.issues};
}
