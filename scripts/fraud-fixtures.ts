import { minute } from '../src/app/fraud-simulation.ts';
import type { Payment } from '../src/app/fraud-simulation.ts';

const day=1440*minute;
export const demoStart = Date.parse('2026-12-11T12:00:00Z');
export const demoEnd = demoStart + 3 * 60 * minute;
export const historyStart = demoStart - 35 * day;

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
