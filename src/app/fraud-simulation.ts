export const minute = 60_000;
const day = 1440 * minute;
export const demoStart = Date.parse('2026-12-11T12:00:00Z');
export const demoEnd = demoStart + 3 * 60 * minute;
export const historyStart = demoStart - 35 * day;

export interface Payment { id:string; at:number; payer:string; receiver:string; amount:number }
export type Signal = 'burst' | 'unusual' | 'concentration';
export interface Rule { id:Signal; label:string; limit:number; active:boolean }
export const defaultRules: Rule[] = [
  {id:'burst',label:'Rajada de pagamentos',limit:6,active:true},
  {id:'unusual',label:'Recebedor novo com valor atípico',limit:3,active:true},
  {id:'concentration',label:'Concentração de pagadores em um recebedor',limit:8,active:true},
];
export type Review = 'Pendente' | 'Confirmada na simulação' | 'Descartada' | 'Inconclusiva';
export interface Evidence { signal:Signal; observed:string; reference:string; samples:number; weak:boolean }
export interface Alert { id:string; entity:string; at:number; from:number; end:number; operations:Payment[];
  evidence:Evidence[]; priority:'Alta'|'Média'|'Baixa'; amount:number }

const money = new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const median = (values:number[]) => {
  const sorted=[...values].sort((a,b)=>a-b), middle=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
};

const fixtures:Payment[]=[];
function add(at:number,payer:string,receiver:string,amount:number) {
  fixtures.push({id:'PIX-FICTICIO-'+String(fixtures.length+1).padStart(4,'0'),at,payer,receiver,amount});
}
const at=(date:number,m:number)=>date+m*minute;
for(let offset=35;offset>0;offset--) {
  const date=demoStart-offset*day;
  add(at(date,5),'Conta Aurora','Fornecedor Cedro',420+offset*4);
  if(offset%2===0)add(at(date,11),'Conta Aurora','Fornecedor Cedro',500);
  add(at(date,40),'Empresa Horizonte','Fornecedor Ipê',20_000+offset*100);
  add(at(date,65),'Cliente Cedro','Conta Vértice',125+offset*3);
  if(offset%2===0)add(at(date,69),'Cliente Jatobá','Conta Vértice',180);
  for(let n=0;n<12;n++)add(at(date,95+n),'Comprador '+(n+1),'Feira do Lago',30+n*7);
  add(at(date,137),'Conta Maré','Fornecedor Sal',180+offset*3);
}
add(at(demoStart-2*day,119),'Conta Nascente','Fornecedor Cedro',200);
[2200,1900,1700,2300,1500,1600,2000,1600].forEach((amount,i)=>
  add(at(demoStart,3+i*12/7),'Conta Aurora',i<5?'Fornecedor Cedro':'Destino Novo '+(i-4),amount));
add(at(demoStart,40),'Empresa Horizonte','Fornecedor Ipê',22_000);
for(let i=0;i<12;i++)add(at(demoStart,65+i*20/11),'Cliente Fictício '+(i+1),'Conta Vértice',125+i*11);
for(let i=0;i<12;i++)add(at(demoStart,95+i),'Comprador '+(i+1),'Feira do Lago',35+i*6);
add(at(demoStart,120),'Conta Nascente','Destino Novo Norte',3100);
for(let i=0;i<7;i++)add(at(demoStart,137+i),'Conta Maré','Fornecedor Sal',180+i*10);
export const syntheticPayments = fixtures.sort((a,b)=>a.at-b.at);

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
function group(records:Payment[], key:'payer'|'receiver') {
  const groups=new Map<string,Payment[]>();
  for(const row of records) {
    if(!groups.has(row[key]))groups.set(row[key],[]);
    groups.get(row[key])?.push(row);
  }
  return groups;
}

export function evaluate(records:Payment[], rules:Rule[], start:number, end:number):Alert[] {
  const visible=records.filter(row=>row.at>=start&&row.at<end).sort((a,b)=>a.at-b.at);
  const active=new Map(rules.filter(rule=>rule.active).map(rule=>[rule.id,rule.limit]));
  const alerts:Alert[]=[];
  const collect=(key:'payer'|'receiver',windowSize:number) => {
    const histories=group(records,key);
    for(const [entity,operations] of group(visible,key)) {
      const history=histories.get(entity)??[];
      const candidates=windows(operations,windowSize);
      for(const candidate of candidates) {
        const prior=history.filter(row=>row.at<candidate.from);
        const samples=new Map<number,Payment[]>();
        const clock=((candidate.from%day)+day)%day;
        for(const row of prior) {
          const elapsed=((row.at%day)+day)%day-clock;
          if(elapsed< -5*minute||elapsed>(windowSize+5)*minute||candidate.from-row.at<day-windowSize*minute)continue;
          const date=Math.floor(row.at/day);
          if(!samples.has(date))samples.set(date,[]);
          samples.get(date)?.push(row);
        }
        const weak=samples.size<5;
        const distinct=(rows:Payment[])=>new Set(rows.map(row=>row.payer)).size;
        if(key==='receiver') {
          const limit=active.get('concentration');
          const count=distinct(candidate.operations);
          const expected=samples.size?median([...samples.values()].map(distinct)):null;
          if(limit!==undefined&&!weak&&count>=limit&&expected!==null&&count>=2*expected) {
            candidate.evidence.push({signal:'concentration',observed:count+' pagadores distintos',reference:expected+' pagadores (mediana)',samples:samples.size,weak});
          }
        } else {
          const limit=active.get('burst');
          const expected=samples.size?median([...samples.values()].map(rows=>rows.length)):null;
          if(limit!==undefined&&!weak&&candidate.operations.length>=limit&&expected!==null&&candidate.operations.length>=2*expected) {
            candidate.evidence.push({signal:'burst',observed:candidate.operations.length+' pagamentos',reference:expected+' pagamentos (mediana)',samples:samples.size,weak});
          }
          const multiple=active.get('unusual');
          const historical=prior.length?median(prior.map(row=>row.amount)):null;
          const known=new Set(prior.map(row=>row.receiver));
          const unusual=candidate.operations.filter(row=>!known.has(row.receiver)&&historical!==null&&multiple!==undefined&&row.amount>=historical*multiple);
          if(unusual.length)candidate.evidence.push({signal:'unusual',
            observed:unusual.length+' pagamentos atípicos a '+new Set(unusual.map(row=>row.receiver)).size+' recebedores novos',
            reference:money.format(historical??0)+' por pagamento (mediana)',samples:prior.length,weak:prior.length<5});
        }
      }
      for(const window of mergeWindows(candidates)) {
        const strong=window.evidence.filter(item=>!item.weak).length;
        alerts.push({id:key+':'+entity+':'+window.operations[0].id,entity,from:window.from,end:window.end,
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

export const fixtureReviews:Record<string,Exclude<Review,'Pendente'>> = {
  'Conta Aurora':'Confirmada na simulação',
  'Conta Maré':'Descartada',
  'Conta Nascente':'Inconclusiva',
};
