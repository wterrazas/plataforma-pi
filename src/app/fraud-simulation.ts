export const minute = 60_000;
const day = 1440 * minute;
export interface Payment { id:string; at:number; payer:string; receiver:string; amount:number;
  payerKey?:string; receiverKey?:string; endToEnd?:string }
export type Signal = 'burst' | 'unusual' | 'concentration';
export interface Rule { id:Signal; label:string; limit:number; active:boolean }
export const defaultRules: Rule[] = [
  {id:'burst',label:'Rajada de pagamentos',limit:6,active:true},
  {id:'unusual',label:'Recebedor novo com valor atípico',limit:3,active:true},
  {id:'concentration',label:'Concentração de pagadores em um recebedor',limit:8,active:true},
];
export interface Evidence { signal:Signal; observed:string; reference:string; samples:number; weak:boolean }
export interface Alert { id:string; entity:string; at:number; from:number; end:number; operations:Payment[];
  evidence:Evidence[]; priority:'Alta'|'Média'|'Baixa'; amount:number }

const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const median = (values:number[]) => {
  const sorted=[...values].sort((a,b)=>a-b), middle=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
};

interface Window { from:number; end:number; operations:Payment[]; evidence:Evidence[] }
function windows(operations:Payment[],minutes:number):Window[] {
  return operations.map((anchor,index):Window=>{
    const end=anchor.at+minutes*minute;
    const rows:Payment[]=[];
    for(let i=index;i<operations.length&&operations[i].at<=end;i++)rows.push(operations[i]);
    return {from:anchor.at,end,operations:rows,evidence:[]};
  });
}
function mergeWindows(candidates:Window[]) {
  const merged:Window[]=[];
  for(const candidate of candidates) {
    if(!candidate.evidence.length)continue;
    const last=merged.at(-1);
    if(last && candidate.from<=last.end) {
      last.end=Math.max(last.end,candidate.end);
      const ids=new Set(last.operations.map(row=>row.id));
      last.operations.push(...candidate.operations.filter(row=>!ids.has(row.id)));
      last.evidence.push(...candidate.evidence.filter(signal=>!last.evidence.some(item=>item.signal===signal.signal)));
    } else merged.push(candidate);
  }
  return merged;
}
function identity(row:Payment,key:'payer'|'receiver') {
  return (key==='payer'?row.payerKey:row.receiverKey)??row[key];
}
function group(records:Payment[], key:'payer'|'receiver') {
  const groups=new Map<string,Payment[]>();
  for(const row of records) {
    const id=identity(row,key);
    if(!groups.has(id))groups.set(id,[]);
    groups.get(id)?.push(row);
  }
  return groups;
}

export function evaluate(records:Payment[], rules:Rule[], start:number, end:number, recent=false):Alert[] {
  const visible=records.filter(row=>row.at>=start&&row.at<end).sort((a,b)=>a.at-b.at);
  const active=new Map(rules.filter(rule=>rule.active).map(rule=>[rule.id,rule.limit]));
  const alerts:Alert[]=[];
  const collect=(key:'payer'|'receiver',windowSize:number) => {
    const histories=group(records,key);
    for(const [entityKey,operations] of group(visible,key)) {
      const entity=operations[0][key];
      const history=histories.get(entityKey)??[];
      const candidates=windows(operations,windowSize);
      for(const candidate of candidates) {
        const prior=history.filter(row=>row.at<candidate.from);
        const samples=new Map<number,Payment[]>();
        const clock=((candidate.from%day)+day)%day;
        for(const row of prior) {
          if(recent) {
            if(row.at>=start)continue;
            const bucket=Math.floor((start-row.at-1)/(windowSize*minute));
            if(!samples.has(bucket))samples.set(bucket,[]);
            samples.get(bucket)?.push(row);
            continue;
          }
          const elapsed=((row.at%day)+day)%day-clock;
          if(elapsed< -5*minute||elapsed>(windowSize+5)*minute||candidate.from-row.at<day-windowSize*minute)continue;
          const date=Math.floor(row.at/day);
          if(!samples.has(date))samples.set(date,[]);
          samples.get(date)?.push(row);
        }
        const weak=samples.size<(recent?3:5);
        const distinct=(rows:Payment[])=>new Set(rows.map(row=>identity(row,'payer'))).size;
        if(key==='receiver') {
          const limit=active.get('concentration');
          const count=distinct(candidate.operations);
          const expected=samples.size?median([...samples.values()].map(distinct)):null;
          if(limit!==undefined&&count>=limit&&(weak?recent:expected!==null&&count>=2*expected)) {
            candidate.evidence.push({signal:'concentration',observed:count+' pagadores distintos',
              reference:expected===null?'Sem janelas anteriores com atividade':expected+' pagadores (mediana)',samples:samples.size,weak});
          }
        } else {
          const limit=active.get('burst');
          const expected=samples.size?median([...samples.values()].map(rows=>rows.length)):null;
          if(limit!==undefined&&candidate.operations.length>=limit&&(weak?recent:expected!==null&&candidate.operations.length>=2*expected)) {
            candidate.evidence.push({signal:'burst',observed:candidate.operations.length+' operações',
              reference:expected===null?'Sem janelas anteriores com atividade':expected+' operações (mediana)',samples:samples.size,weak});
          }
          const multiple=active.get('unusual');
          const historical=prior.length?median(prior.map(row=>row.amount)):null;
          const known=new Set(prior.map(row=>identity(row,'receiver')));
          const unusual=candidate.operations.filter(row=>!known.has(identity(row,'receiver'))&&historical!==null&&multiple!==undefined&&row.amount>=historical*multiple);
          if(unusual.length)candidate.evidence.push({signal:'unusual',
            observed:unusual.length+' operações atípicas a '+new Set(unusual.map(row=>identity(row,'receiver'))).size+' recebedores sem ocorrência anterior',
            reference:money.format(historical??0)+' por pagamento (mediana)',samples:prior.length,weak:prior.length<5});
        }
      }
      for(const window of mergeWindows(candidates)) {
        const strong=window.evidence.filter(item=>!item.weak).length;
        alerts.push({id:key+':'+entityKey+':'+window.operations[0].id,entity,from:window.from,end:Math.min(window.end,end),
          at:window.operations.at(-1)!.at,operations:window.operations,evidence:window.evidence,
          amount:window.operations.reduce((sum,row)=>sum+row.amount,0),
          priority:strong>=2?'Alta':strong===1?'Média':'Baixa'});
      }
    }
  };
  collect('payer',12);
  collect('receiver',20);
  return alerts.sort((a,b)=>['Alta','Média','Baixa'].indexOf(a.priority)-['Alta','Média','Baixa'].indexOf(b.priority)||b.at-a.at);
}
