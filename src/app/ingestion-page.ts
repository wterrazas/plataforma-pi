import { Component, DestroyRef, inject, signal } from '@angular/core';
import { localInstant, PixPeriod, transactionKinds } from './pix-period';

type FlowCode = keyof typeof transactionKinds;
interface Coverage {totalMs:number;coveredMs:number}
interface Flow {
  codigo:FlowCode;
  habilitado:boolean;
  intervalo_consulta_segundos:number;
  janela_consulta_minutos:number;
  lease_expira_em?:string;
  historico_desde?:string;
  ultimo_sucesso_em?:string;
  proxima_consulta_em?:string;
  coverage?:{history:Coverage|null;recent:Coverage|null};
}
interface Run {
  codigo:FlowCode;
  inicio:string;
  fim:string;
  fonte:string;
  modo:string;
  estado:string;
  documentos_lidos?:number;
  documentos_novos?:number;
  documentos_previstos?:number;
}
interface IngestionStatus {mode:'demo'|'sql';flows:Flow[];runs:Run[]}
const hour=3_600_000;
const day=24*hour;
const samples:Record<FlowCode,{days:number;historyHours:number;recentHours:number}> = {
  pagamento:{days:30,historyHours:594,recentHours:23.5},
  principal:{days:21,historyHours:370,recentHours:22.25},
  secundario:{days:14,historyHours:188,recentHours:19.5},
};
const demoNow=Date.now();
function demoRun(codigo:FlowCode,fonte:string,offset:number,modo:string,estado:string,lidos:number,novos:number,previstos?:number):Run {
  const end=demoNow-offset*60_000;
  return {codigo,fonte,inicio:new Date(end-900_000).toISOString(),fim:new Date(end).toISOString(),
    modo,estado,documentos_lidos:lidos,documentos_novos:novos,documentos_previstos:previstos};
}
const initial:IngestionStatus={mode:'demo',flows:(Object.keys(transactionKinds) as FlowCode[]).map(codigo=>({
  codigo,habilitado:codigo==='pagamento',intervalo_consulta_segundos:120,janela_consulta_minutos:15,
  lease_expira_em:codigo==='pagamento'?new Date(demoNow+day).toISOString():undefined,
  historico_desde:new Date(demoNow-(samples[codigo].days+1)*day).toISOString(),
  coverage:{
    history:{totalMs:samples[codigo].days*day,coveredMs:samples[codigo].historyHours*hour},
    recent:{totalMs:day,coveredMs:samples[codigo].recentHours*hour},
  },
})),runs:[
  demoRun('pagamento','pix-pagamento-instantaneo*',0,'continua','executando',3840,716,6000),
  demoRun('principal','pix-registra*',2,'continua','concluida',2840,321),
  demoRun('secundario','pix-validacao-robo*',4,'continua','parcial',640,98),
  demoRun('pagamento','pix-autorizador*',1860,'historica','concluida',4385,4385),
  demoRun('principal','pix-validacao-api*',2240,'historica','falha',0,0),
]};

@Component({
  templateUrl:'./ingestion-page.html',
  styles:`
    .ingestion-cards { grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr)); margin-block:1rem; }
    .ingestion-cards .card { margin:0; }
    .ingestion-cards h2 { margin-top:0; }
    .flow-headers { display:flex; flex-wrap:wrap; align-items:baseline; justify-content:space-between; gap:.5rem; }
    .flow-details { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:.45rem; }
    .flow-details dd { margin:0; }
    .flow-details dt { font-weight:600; }
    .run-table { overflow:auto; }
    .coverage-card { padding:1.25rem; }
    .coverage-card h3 { margin:0 0 .5rem; font-size:1rem; }
    .coverage-list { list-style:none; margin:0; padding:0; }
    .coverage-list li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.75rem; align-items:center; padding:.9rem 0; }
    .coverage-list li + li { border-block-start:1px solid var(--line); }
    .coverage-label, .coverage-bar { display:block; }
    .coverage-label { font-size:.8rem; color:var(--muted); margin-bottom:.4rem; }
    .coverage-bar { height:5px; }
    .coverage-bar.danger > span { background:var(--danger,#ea1c24); }
    .coverage-value { text-align:end; font-size:1rem; font-variant-numeric:tabular-nums; }
    .coverage-value small { display:block; margin-top:.2rem; color:var(--muted); font-size:.72rem; }
  `,
})
export class IngestionPage {
  protected readonly period=inject(PixPeriod);
  protected readonly labels=transactionKinds;
  protected readonly state=signal(initial);
  protected readonly error=signal('');
  protected readonly pending=signal<FlowCode|null>(null);
  private readonly percent=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
  protected readonly number=new Intl.NumberFormat('pt-BR');
  protected readonly runLabels:Record<string,string>={executando:'Executando',concluida:'Concluída',parcial:'Parcial',falha:'Falha',interrompida:'Interrompida'};
  private loadedReal=false;
  private refreshId=0;
  private readonly base='/api/pix/ingestao';

  constructor() {
    void this.refresh();
    const timer=setInterval(()=>void this.refresh(),5000);
    inject(DestroyRef).onDestroy(()=>clearInterval(timer));
  }

  protected flowStatus(flow:Flow) {
    const running=Date.parse(flow.lease_expira_em ?? '')>Date.now();
    return flow.habilitado ? running?'Executando':'Habilitada' : running?'Pausando':'Pausada';
  }

  protected coverageRows(flow:Flow) {
    const {history,recent}=flow.coverage ?? {};
    const duration=(ms:number)=>{
      const minutes=Math.floor(ms/60_000);
      const days=Math.floor(minutes/1440);
      const hours=Math.floor(minutes%1440/60);
      const rest=minutes%60;
      return [days&&days+' d',hours&&hours+' h',rest&&rest+' min'].filter(Boolean).slice(0,2).join(' ') ||
        (ms>0?'< 1 min':'0 min');
    };
    const row=(label:string,value:Coverage|null|undefined,danger=false)=>{
      if (!value?.totalMs) return {label,ratio:null,value:'—',detail:'Sem janela definida',danger};
      const amount=danger?value.totalMs-value.coveredMs:value.coveredMs;
      const ratio=amount/value.totalMs;
      return {label,ratio,value:this.percent.format(ratio),detail:duration(amount)+' de '+duration(value.totalMs),danger};
    };
    const windows=[history,recent].filter((value):value is Coverage=>!!value);
    const total=windows.reduce((sum,value)=>({totalMs:sum.totalMs+value.totalMs,coveredMs:sum.coveredMs+value.coveredMs}),
      {totalMs:0,coveredMs:0});
    return [row('Carga histórica',history),row('Cobertura recente',recent),row('Tempo sem cobertura',total,true)];
  }

  protected runProgress(run:Run) {
    const count=run.documentos_lidos ?? 0;
    const total=run.documentos_previstos;
    const ratio=total && total>0 ? Math.min(count/total,1) : null;
    return {ratio,value:ratio===null?'Em andamento':this.percent.format(ratio),
      detail:total ? this.number.format(count)+' de '+this.number.format(total)+' documentos'
        : this.number.format(count)+' documentos lidos'};
  }

  protected activeRun(codigo:FlowCode) {
    return this.state().runs.find(run=>run.codigo===codigo && run.estado==='executando');
  }

  private async refresh() {
    const id=++this.refreshId;
    try {
      const response=await fetch(this.base,{cache:'no-store'});
      if (!response.ok) throw Error('Falha na consulta.');
      const result:IngestionStatus=await response.json();
      if (id!==this.refreshId) return;
      this.loadedReal=result.mode==='sql';
      if (result.mode==='sql' || this.state().mode!=='demo') this.state.set(result);
    } catch {
      if (this.loadedReal && id===this.refreshId) this.error.set('Não foi possível atualizar a leitura do coletor.');
    }
  }

  protected async toggle(flow:Flow,token:string,start:string) {
    const next=!flow.habilitado;
    const from=start?localInstant(start,this.period.zone):null;
    if (start && (from===null || !Number.isFinite(from) || from>=Date.now())) {
      this.error.set('Informe uma data histórica válida e anterior ao horário atual.');
      return;
    }
    this.error.set('');
    if (this.state().mode==='demo') {
      this.state.update(state=>({...state,flows:state.flows.map(item=>item.codigo===flow.codigo
        ? {...item,habilitado:next,lease_expira_em:undefined,
          historico_desde:from===null?item.historico_desde:new Date(from).toISOString()}
        : item),runs:next ? state.runs : state.runs.map(run=>run.codigo===flow.codigo && run.estado==='executando'
          ? {...run,estado:'interrompida'} : run)}));
      return;
    }
    this.pending.set(flow.codigo);
    try {
      const params=new URLSearchParams();
      if (next && from!==null) params.set('desde',new Date(from).toISOString());
      const response=await fetch(this.base+'/'+flow.codigo+'/'+(next?'retomar':'pausar')+'?'+params,{
        method:'POST',headers:{Authorization:'Bearer '+token},
      });
      if (!response.ok) throw Error((await response.json()).error);
      await this.refresh();
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Não foi possível alterar o controle.');
    } finally {
      this.pending.set(null);
    }
  }
}
