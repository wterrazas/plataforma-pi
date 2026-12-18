import { Component, DestroyRef, inject, signal } from '@angular/core';
import { localInstant, PixPeriod, transactionKinds } from './pix-period';

type FlowCode = keyof typeof transactionKinds;
interface Flow {
  codigo:FlowCode;
  habilitado:boolean;
  intervalo_consulta_segundos:number;
  janela_consulta_minutos:number;
  lease_expira_em?:string;
  historico_desde?:string;
  ultimo_sucesso_em?:string;
  proxima_consulta_em?:string;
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
}
interface IngestionStatus {mode:'demo'|'sql';flows:Flow[];runs:Run[]}
const initial:IngestionStatus={mode:'demo',flows:(Object.keys(transactionKinds) as FlowCode[]).map(codigo=>({
  codigo,habilitado:false,intervalo_consulta_segundos:120,janela_consulta_minutos:15,
})),runs:[]};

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
  `,
})
export class IngestionPage {
  protected readonly period=inject(PixPeriod);
  protected readonly labels=transactionKinds;
  protected readonly state=signal(initial);
  protected readonly error=signal('');
  protected readonly pending=signal<FlowCode|null>(null);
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
        ? {...item,habilitado:next,historico_desde:from===null?item.historico_desde:new Date(from).toISOString()}
        : item)}));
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
