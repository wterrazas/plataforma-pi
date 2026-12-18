import { Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CanActivateFn, Router, RouterLink, Routes } from '@angular/router';
import { DataGrid, DataGridRows } from './data-grid';
import { DashboardHero, DashboardPeriod } from './dashboard-hero';
import { PixLoading } from './loading';
import { PixPeriod, Period, issueMessage } from './pix-period';
import { RequestExchange } from './request-exchange';
import { KibanaDiscoverConfig, discoverLink } from './kibana-discover';
import { formatBRL, httpMethodBadgeClass } from './transactions';
import { ReceivingTrend, ReceivingTrendSeries } from './receiving-trend';
import { ReceivingChannel, ReceivingDashboard, ReceivingEvent, ReceivingRow, ReceivingStatus } from './receiving-types';

const titles = {principal:'Recebimentos - Canal Principal',secundario:'Recebimentos - Canal Secundário'};
const labels:Record<ReceivingStatus,string> = {
  'Aguardando confirmação':'badge warning',
  'Crédito registrado':'badge', 'Validação negativa':'badge danger', 'Sem confirmação observada':'badge gray',
};
const storageKey=(channel:ReceivingChannel)=>'pix-receiving-period-'+channel;
const instant=60*60*1000;
const useSavedPeriod:CanActivateFn=(route,state)=>{
  if(route.queryParamMap.has('de')&&route.queryParamMap.has('ate'))return true;
  const channel=route.data['channel'] as ReceivingChannel;
  const url=inject(Router).parseUrl(state.url);
  let stored:Period|null=null;
  try {stored=JSON.parse(sessionStorage.getItem(storageKey(channel))??'null');} catch {}
  const now=Date.now();
  const fallback={de:new Date(now-(channel==='principal'?1:24)*instant).toISOString(),
    ate:new Date(now).toISOString(),periodo:channel==='principal'?'hora':'24h'};
  url.queryParams={...url.queryParams,...(stored??fallback)};
  return url;
};

interface ReceivingPageData {total:number;page:number;size:number;issues:string[];rows:ReceivingRow[]}
type Metric = 'pre'|'post'|'full'|'rate';
const metrics: {key:Metric;label:string}[] = [
  {key:'pre',label:'P95 até a notificação'}, {key:'post',label:'P95 da notificação ao crédito'},
  {key:'full',label:'P95 ponta a ponta'}, {key:'rate',label:'Taxa de registro'},
];

@Component({
  providers:[DashboardPeriod],
  selector:'pix-receiving-page',
  imports:[RouterLink,DashboardHero,PixLoading,DataGrid,DataGridRows,RequestExchange,ReceivingTrend,NgTemplateOutlet],
  templateUrl:'./receiving-page.html',
  styleUrl:'./receiving-page.css',
})
export class ReceivingPage {
  readonly busca=input<string>();
  readonly channel=input.required<ReceivingChannel>();
  readonly screen=input.required<'dashboard'|'list'|'detail'>();
  readonly id=input<string>();
  readonly status=input<string>();
  readonly tipo=input<string>();
  readonly dimensao=input<string>();
  readonly categoria=input<string>();
  readonly espera=input<string>();
  readonly situacao=input<string>();
  readonly evento=input<string>();
  readonly faixaDe=input<string>();
  readonly faixaAte=input<string>();
  protected readonly period=inject(PixPeriod);
  protected readonly dashboard=inject(DashboardPeriod);
  protected readonly title=computed(()=>titles[this.channel()]);
  protected readonly principal=computed(()=>this.channel()==='principal');
  protected readonly refundsReceived=computed(() =>
    this.sample()?.series.reduce((total,bucket) => total + bucket.refundCount,0) ?? 0);
  protected readonly root=computed(()=>'/recebimentos/'+this.channel());
  protected readonly path=computed(()=>this.root().slice(1));
  protected readonly result=this.period.watch<ReceivingDashboard>(()=>this.path()+'/resumo',()=>this.screen()==='dashboard'&&this.dashboard.active()?{comparar:1}:null);
  protected readonly search=linkedSignal(()=>this.busca()??'');
  protected readonly filter=linkedSignal(()=>this.status()??'');
  protected readonly type=linkedSignal(()=>this.tipo()??'');
  protected readonly page=linkedSignal({source:()=>[this.period.period(),this.channel(),this.status(),this.tipo(),this.dimensao(),this.espera(),this.faixaDe(),this.search(),this.filter(),this.type(),this.sort(),this.size()],computation:()=>0});
  protected readonly size=signal(100);
  protected readonly sort=signal<{key:keyof ReceivingRow;ascending:boolean}>({key:'startedAt',ascending:false});
  protected readonly list=this.period.watch<ReceivingPageData>(()=>this.path()+'/transacoes',()=>this.screen()==='list'?{
    q:this.search(),status:this.filter(),tipo:this.type(),dimensao:this.dimensao()??'',categoria:this.categoria()??'',
    espera:this.espera()??'',situacao:this.situacao()??'',evento:this.evento()??'',faixaDe:this.faixaDe()??'',faixaAte:this.faixaAte()??'',
    page:this.page(),size:this.size(),sort:this.sort().key,direction:this.sort().ascending?'asc':'desc',
  }:null);
  protected readonly detail=this.period.watch<{row:ReceivingRow;discover?:KibanaDiscoverConfig;issues:string[]}>(()=>this.path()+'/detalhe',
    ()=>this.screen()==='detail'&&this.id()?{id:this.id()!}:null);
  protected readonly badge=labels;
  protected readonly statuses=computed(()=>Object.keys(labels).filter(status=>this.principal()||status!=='Aguardando confirmação'));
  protected readonly money=formatBRL;
  protected readonly digits=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
  protected readonly percent=new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
  protected readonly issue=issueMessage;
  protected readonly methodBadge=httpMethodBadgeClass;
  protected readonly diagnostic=signal(0);
  protected readonly institutionType=signal('all');
  protected readonly institutionId=signal('');
  protected readonly metric=signal<Metric>('pre');
  protected readonly metrics=metrics;
  private readonly sample=computed(()=>{
    const state=this.result();
    return state.status==='ready'?state.data:null;
  });
  protected readonly ranking=computed(()=>this.sample()?.ranking[this.institutionType()]??[]);
  protected readonly institution=computed(()=>this.ranking().find(item=>item.key===this.institutionId())??this.ranking()[0]);
  protected readonly evolution=computed<ReceivingTrendSeries[]>(()=>{
    const rows=this.sample()?.series??[];
    return [
      {label:this.principal()?'Validação observada':'Itens recebidos',values:rows.map(row=>row.entries)},
      ...(!this.principal()?[{label:'Notificações aceitas',values:rows.map(row=>row.notified),dashed:true}]:[]),
      {label:'Créditos registrados',values:rows.map(row=>row.credited),dashed:this.principal()},
    ];
  });
  protected readonly institutionSeries=computed<ReceivingTrendSeries[]>(()=>{
    const entry=this.institution(),previous=this.sample()?.previous;
    return entry?[{label:'Período atual',values:entry.current},
      {label:'Período anterior',values:entry.previous??entry.current.map(()=>null),windows:previous?.series??[],dashed:true}]:[];
  });
  protected readonly comparison=computed<ReceivingTrendSeries[]>(()=>{
    const sample=this.sample(),key=this.metric(),rows=sample?.series??[];
    const countKey = `${key}Count` as const;
    return [{label:'Período atual',values:rows.map(row=>row[key]),samples:rows.map(row=>row[countKey])},
      {label:'Período anterior',values:sample?.previous?.series.map(row=>row[key])??rows.map(()=>null),
        samples:sample?.previous?.series.map(row=>row[countKey]),windows:sample?.previous?.series??[],dashed:true}];
  });
  protected readonly barCharts=computed(()=>{
    const sample=this.sample();
    if (!sample) return null;
    if (this.principal()) {
      const charts = [
        {title:'Créditos recebidos',description:'Identifique os picos de quantidade e valor dos créditos Pix registrados.',label:'Crédito Pix',tone:'one',type:'credito'},
        {title:'Devoluções recebidas',description:'Identifique os picos de quantidade e valor das devoluções registradas.',label:'Devolução recebida',tone:'refund',type:'devolucao'},
      ].map(({title,description,label,tone,type})=>({
        title,description,legend:[{label,tone}],
        buckets:sample.series.map(row=>({
          label:this.shortDate(row.start,row.end),
          segments:[{label,tone,count:type==='credito'?row.creditCount:row.refundCount,
            value:type==='credito'?row.creditValue:row.refundValue,
            filters:{tipo:type,evento:'credito',faixaDe:row.start,faixaAte:row.end}}],
        })),
      }));
      return {main:charts[0],refund:charts[1]};
    }
    const legend = [
      {label:'Sem notificação aceita',tone:'one'},{label:'Notificado sem crédito',tone:'two'},{label:'Validação negativa',tone:'three'},
    ];
    return {main:{title:'Itens por situação e faixa de espera',
      description:'Veja há quanto tempo os itens sem crédito registrado entraram e qual foi a última situação observada.',
      legend,buckets:sample.waiting.map(row=>({label:row.label,segments:legend.map(item=>({
        ...item,count:row.states[item.label]??0,value:null,filters:{espera:row.key,situacao:item.label},
      }))}))},refund:null};
  });
  protected stackCount(bucket:{segments:{count:number}[]}) {
    return bucket.segments.reduce((sum,segment)=>sum+segment.count,0);
  }
  protected stackMax(buckets:{segments:{count:number}[]}[]) {
    return Math.max(0,...buckets.map(bucket=>this.stackCount(bucket)));
  }
  protected readonly diagnosticDimensions=[['batch','Por tamanho do lote'],['stage','Por última etapa registrada'],['reason','Por motivo de validação'],['evidence','Por evidência técnica']];
  protected readonly activeDiagnostic=computed(()=>this.sample()?.diagnostics[this.diagnostic()]);

  constructor(){
    effect(()=>{
      if (this.screen()==='dashboard'&&!this.dashboard.active()) return;
      const channel=this.channel();
      const period=this.period.period();
      try {sessionStorage.setItem(storageKey(channel),JSON.stringify(period));} catch {}
    });
  }
  protected afterPeriod(value:string) { return Date.parse(value)>=Date.parse(this.period.period().ate); }
  protected shortDate(value:string,end:string){
    const duration=Date.parse(this.period.period().ate)-Date.parse(this.period.period().de);
    const showSeconds=Date.parse(end)-Date.parse(value)<60_000;
    return new Intl.DateTimeFormat('pt-BR',{timeZone:this.period.zone,
      ...(duration<=86400000?{hour:'2-digit',minute:'2-digit',...(showSeconds && {second:'2-digit' as const})}:{day:'2-digit',month:'2-digit'})}).format(new Date(value));
  }
  protected withPeriod(filters:Record<string,string|undefined>={}){
    return {...this.period.period(),...filters};
  }
  protected compareValue(current:number|null,previous:number|null|undefined,rate=false){
    if(current==null||previous==null||(!rate&&previous===0))return 'Variação indisponível';
    const delta=rate?(current-previous)*100:(current/previous-1)*100;
    return (delta>0?'+':'')+this.digits.format(delta)+(rate?' p.p.':'%');
  }
  protected institutionChange(entry:{value:number;previous:(number|null)[]|null}){
    const sample=this.sample();
    if(!sample?.previous||sample.issues.length||sample.previous.issues.length)return 'Variação indisponível';
    return this.compareValue(entry.value,entry.previous?.reduce<number>((sum,value)=>sum+(value??0),0));
  }
  protected metricValue(key:Metric,value:number|null){
    return value==null?'Indisponível':key==='rate'?this.percent.format(value):this.digits.format(value/1000)+' s';
  }
  protected metricChange(key:Metric,current:ReceivingDashboard){
    if(current.issues.length||current.previous?.issues.length)return 'Variação indisponível';
    return this.compareValue(current.metrics[key],current.previous?.metrics[key],key==='rate');
  }
  protected tabKey(event:KeyboardEvent,index:number,count:number,update:(index:number)=>void){
    const target={ArrowLeft:(index+count-1)%count,ArrowRight:(index+1)%count,Home:0,End:count-1}[event.key];
    if(target===undefined)return;
    event.preventDefault();
    update(target);
    (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button')[target]?.focus();
  }
  protected readonly diagnosticKey=(index:number)=>this.diagnostic.set(index);
  protected readonly metricKey=(index:number)=>this.metric.set(metrics[index].key);
  protected stageName(event:ReceivingEvent){
    if(event.stage===1)return this.principal()?'Validar conta':'Receber validação assíncrona';
    if(event.documentId)return 'Notificar validação à JD';
    return event.service.endsWith('/devolucao')?'Registrar crédito da devolução':'Registrar crédito Pix';
  }
  protected missing(row:ReceivingRow){
    const stages=new Set(row.events?.map(event=>event.stage));
    return (this.principal()?[1,2]:[1,2,3]).filter(stage=>!stages.has(stage)).join(', ');
  }
  protected identifiers(row:ReceivingRow){
    return [
      [row.original?'EndToEnd da devolução':'EndToEnd',row.endToEnd??row.id],['EndToEnd do pagamento original',row.original],
      ['ID de validação SGCT',row.validationId],['ID da requisição JDPI',row.jdpiId],['ID do crédito SGCT',row.creditId],
      ['Request ID do lote',row.batchId],['Código da devolução',row.refundCode],['Motivo da devolução',row.refundReason],
      ['Motivo da validação',row.validationReason],['Complemento da validação',row.validationReasonDetail],
      ['Horário da validação',row.validationTime],['Horário informado pelo SGCT',row.creditTime],
    ].filter(([,value])=>value!=null&&value!=='');
  }
  protected partyFields(party?:ReceivingRow['payer']){
    return [['Nome',party?.nome],['CPF/CNPJ',party?.documentoFiscal],['Tipo de pessoa',party?.tipoPessoa],
      ['Instituição',party?.nomeISPB],['ISPB',party?.ispb],['Agência',party?.numeroAgencia],
      ['Tipo de conta',party?.tipoConta],['Conta',party?.numeroConta]].filter(([,value])=>value!=null&&value!=='');
  }
  protected discover(config:KibanaDiscoverConfig|undefined,event:ReceivingEvent){
    return config?discoverLink(config,event):null;
  }
}

export const receivingRoutes:Routes=(['principal','secundario'] as const).flatMap(channel=>{
  const prefix='recebimentos/'+channel;
  const route=(path:string,screen:'dashboard'|'detail')=>({
    path,component:ReceivingPage,canActivate:screen==='detail'?[useSavedPeriod]:[],runGuardsAndResolvers:'paramsOrQueryParamsChange' as const,
    data:{channel,screen},title:titles[channel]+' | Plataforma Pix',
  });
  return [route(prefix,'dashboard'),{
    path:prefix+'/transacoes',pathMatch:'full',
    redirectTo:({queryParams})=>inject(Router).createUrlTree(['/transacoes'],{
      queryParams:{...queryParams,tipoTransacao:channel},
    }),
  },route(prefix+'/transacoes/:id','detail')];
});
