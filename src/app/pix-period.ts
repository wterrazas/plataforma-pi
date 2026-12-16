import { DOCUMENT } from '@angular/common';
import { Component, Injectable, InjectionToken, computed, effect, inject, input, output, signal } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import type { KibanaDiscoverConfig } from './kibana-discover';
import type { ObservedTransaction } from './pix-snapshot';

export interface Period { de: string; ate: string; periodo: string }
export interface SeriesRow { start: string; end: string; total: number | null; settled: number | null }
export interface ComparisonMetrics {
  payments: number | null;
  value: number | null;
  rate: number | null;
  p95: number | null;
}
export interface ComparisonRow extends ComparisonMetrics { start: string; end: string }
export const initiationLabels = {
  CHAVE: 'Chave', QRCODE_ESTATICO: 'QR Code estático', QRCODE_DINAMICO: 'QR Code dinâmico',
  MANUAL: 'Manual', OTHER: 'Outros', UNKNOWN: 'Não identificado',
};
export type InitiationType = keyof typeof initiationLabels;
export interface InitiationSegment { count: number; settled: number; settledCents: number }
export interface InitiationBucket {
  start: string;
  end: string;
  total: number;
  segments: Partial<Record<InitiationType, InitiationSegment>>;
}
export interface PixSummary {
  start: string;
  end: string;
  total: number;
  totals: Record<string, number>;
  complete: number;
  settledValue: number;
  settledWithoutValue: number;
  first: string | null;
  last: string | null;
  issues: string[];
  coverage: { state: string; start?: string; end?: string };
  series: SeriesRow[];
  metrics: ComparisonMetrics;
  comparisonSeries: ComparisonRow[];
  initiationSeries: InitiationBucket[];
  months: {month:string;total:number;settled:number;settledValue:number;unknown:number}[];
  stages: number[];
  granularity: number;
  unit: string;
}
export interface InstitutionSeriesRow { start: string; end: string; value: number | null }
export interface InstitutionRankingRow {
  ispb: string;
  name: string;
  value: number;
  share: number | null;
  previousValue: number | null;
  series: InstitutionSeriesRow[];
  previousSeries: InstitutionSeriesRow[] | null;
}
export type DiagnosticDimension = 'iniciacao' | 'ultimaEtapa' | 'ispbRecebedor' | 'evidencia';
export interface DiagnosticRow { key: string; count: number; label?: string }
export interface DiagnosticTab {
  status: string;
  total: number;
  blocks: Record<DiagnosticDimension, DiagnosticRow[]>;
}
export const diagnosticStages: Record<string,string> = {
  KEY:'Consulta de chave', QR:'Decodificação de QR Code', '2':'Solicitação da ordem',
  '3':'Consulta no pagamento instantâneo', '4':'Consulta no autorizador', '5':'Efetivação do débito',
  NONE:'Sem etapa registrada',
};
export const diagnosticEvidence: Record<string,string> = {
  API_HTTP:'Erro HTTP da API', OUTBOUND_HTTP:'Erro HTTP em chamada interna',
  WARNING:'Aviso ou erro no log', NO_RESPONSE:'Ausência de resposta registrada',
};
export interface PixDashboard extends PixSummary {
  previous: PixSummary | null;
  institutions: InstitutionRankingRow[];
  diagnostics: DiagnosticTab[];
}
export interface PixPage { total: number; page: number; size: number; rows: ObservedTransaction[]; issues: string[] }
export interface PixDetail { row: ObservedTransaction; discover?: KibanaDiscoverConfig; issues: string[] }
export const PIX_TIME_ZONE = new InjectionToken<string>('Pix time zone', {providedIn:'root',factory:()=> 'America/Belem'});

const presets = [
  ['15m','Últimos 15 minutos'],
  ['hora','Última hora'], ['hoje','Hoje'], ['24h','Últimas 24 horas'],
  ['7d','Últimos 7 dias'], ['30d','Últimos 30 dias'], ['personalizado','Período personalizado'],
];
export const transactionKinds = {
  pagamento:'Pagamento', principal:'Recebimento - Canal Principal', secundario:'Recebimento - Canal Secundário',
} as const;
export function transactionKind(value: string | undefined) {
  return value === 'pagamento' || value === 'principal' || value === 'secundario' ? value : '';
}
const hour = 3_600_000;
const iso = (value: number) => new Date(value).toISOString();

export function localInput(value: number, zone: string): string {
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',
  });
  return formatter.format(value).replace(' ','T');
}

export function localInstant(text: string, zone: string): number {
  const target = Date.parse(text.length === 16 ? text+':00Z' : text+'Z');
  if (!Number.isFinite(target)) return NaN;
  let instant = target;
  for (let offset = 0; offset < 3; offset++) {
    const displayed = Date.parse(localInput(instant,zone)+'Z');
    if (displayed === target) return instant;
    instant += target - displayed;
  }
  return NaN;
}

function makePeriod(mode: string, zone: string, start = '', end = ''): Period | null {
  const now = Date.now();
  const finish = mode === 'personalizado' ? localInstant(end,zone) : now;
  const midnight = localInput(now,zone).slice(0,10)+'T00:00:00';
  const begin = mode === 'personalizado' ? localInstant(start,zone) :
    mode === 'hoje' ? localInstant(midnight,zone) : now - ({'15m':0.25,'24h':24,'7d':168,'30d':720}[mode] ?? 1)*hour;
  return Number.isFinite(begin) && Number.isFinite(finish) && begin < finish
    ? {de:iso(begin),ate:iso(finish),periodo:mode} : null;
}

type Load<T> = { status:'loading'; percent?: number; activity?: string } | { status:'ready'; data:T } | { status:'error'; message:string };

@Injectable({providedIn:'root'})
export class PixPeriod {
  readonly zone = inject(PIX_TIME_ZONE);
  private readonly dates = new Intl.DateTimeFormat('pt-BR',{timeZone:this.zone,dateStyle:'short',timeStyle:'medium'});
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);
  private readonly query = signal(this.router.routerState.snapshot.root.queryParamMap);
  private readonly lastPaymentPeriod = signal<Period | null>(null);
  readonly paymentPeriod = this.lastPaymentPeriod.asReadonly();
  readonly explicitPeriod = computed(() => {
    const query=this.query(), de=query.get('de'), ate=query.get('ate');
    return de && ate ? {de,ate,periodo:query.get('periodo') ?? 'personalizado'} : null;
  });
  readonly period = computed<Period>(() => {
    const query = this.query();
    const de = query.get('de'), ate = query.get('ate');
    if (de !== null || ate !== null) return {de:de ?? '',ate:ate ?? '',periodo:query.get('periodo') ?? 'personalizado'};
    return this.paymentPeriod() ?? makePeriod('15m',this.zone)!;
  }, {equal:(a,b)=>a.de===b.de && a.ate===b.ate && a.periodo===b.periodo});

  constructor() {
    this.route.queryParamMap.subscribe(params => this.query.set(params));
    this.router.events.subscribe(event => {
      if (!(event instanceof NavigationEnd)) return;
      const query = this.router.routerState.snapshot.root.queryParamMap;
      if (!this.router.url.startsWith('/recebimentos/') &&
          !['principal','secundario'].includes(query.get('tipoTransacao') ?? '') && query.has('de') && query.has('ate')) {
        this.lastPaymentPeriod.set(this.period());
      }
      if (!query.has('de') && !query.has('ate') && ['/transacoes/'].some(path =>
        this.router.url.split('?')[0] === path || (path === '/transacoes/' && this.router.url.startsWith(path)))) {
        queueMicrotask(() => {
          if (this.router.url === event.urlAfterRedirects) {
            void this.router.navigate([], {queryParams:this.paymentPeriod() ?? this.period(),queryParamsHandling:'merge',replaceUrl:true});
          }
        });
      }
    });
  }

  apply(mode: string, start: string, end: string, extra = {}, replaceQuery = false): Period | null {
    const period = makePeriod(mode,this.zone,start,end);
    if (!period) return null;
    void this.router.navigate([], {queryParams: {...period,page:null,faixaDe:null,faixaAte:null,...extra},queryParamsHandling:replaceQuery ? 'replace' : 'merge'});
    return period;
  }

  format(instant: string) {
    return this.dates.format(new Date(instant));
  }

  async fetch<T>(path: string, params: Record<string,string | number>, abort?: AbortSignal, period = this.period()): Promise<T> {
    const { de, ate } = period;
    const url = new URL('/api/pix/'+path,this.document.baseURI);
    url.search = new URLSearchParams({de,ate,...Object.fromEntries(Object.entries(params).map(([key,value])=>[key,String(value)]))}).toString();
    let response = await fetch(url,{signal:abort});
    for (let retry=0; response.status === 429 && retry < 3; retry++) {
      await response.body?.cancel();
      await new Promise<void>(resolve => setTimeout(resolve, 400 * (retry+1)));
      abort?.throwIfAborted();
      response = await fetch(url,{signal:abort});
    }
    if (!response.headers.get('content-type')?.includes('application/json')) throw Error('API Pix indisponível.');
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Consulta indisponível.');
    return result as T;
  }

  watch<T>(
    path: string | (() => string),
    params: () => Record<string,string|number> | null = () => ({}),
    periodSource: () => Period = this.period,
  ) {
    const result = signal<Load<T>>({status:'loading'});
    effect(cleanup => {
      const period = periodSource();
      const parameters = params();
      if (!parameters) return;
      const resource = typeof path === 'string' ? path : path();
      const abort = new AbortController();
      result.set({status:'loading'});
      let poll: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const stopPolling = () => {
        done = true;
        clearTimeout(poll);
      };
      const checkProgress = async () => {
        try {
          const progressPath = resource.slice(0,resource.lastIndexOf('/')+1) + 'progresso';
          const {percent,activity} = await this.fetch<{percent:number; activity:string}>(progressPath,parameters,abort.signal,period);
          if (!done && Number.isInteger(percent) && percent >= 0 && percent < 100) {
            result.update(state => state.status === 'loading' && percent >= (state.percent ?? 0)
              ? {status:'loading',percent,activity} : state);
          }
        } catch {
          // A consulta de dados determina o resultado da tela.
        }
        if (!done) poll = setTimeout(checkProgress,750);
      };
      const scheduled = setTimeout(() => {
        poll = setTimeout(checkProgress,250);
        void this.fetch<T>(resource,parameters,abort.signal,period).then(data => {
          stopPolling();
          if (!abort.signal.aborted) result.set({status:'ready',data});
        }, (error: Error) => {
          stopPolling();
          if (!abort.signal.aborted) result.set({status:'error',message:error instanceof TypeError ? 'API Pix indisponível.' : error.message});
        });
      },120);
      cleanup(() => { clearTimeout(scheduled); stopPolling(); abort.abort(); });
    });
    return result.asReadonly();
  }
}

@Component({
  selector:'pix-transaction-kind-picker',
  template:`
    <div class="field">
      <label for="transaction-type">Tipo de transação</label>
      <select id="transaction-type" required #kind [value]="value()" (change)="select(kind.value)">
        <option value="">Selecione o tipo</option>
        @for (option of kinds; track option[0]) {
          <option [value]="option[0]" [selected]="value() === option[0]">{{ option[1] }}</option>
        }
      </select>
    </div>
  `,
})
export class TransactionKindPicker {
  readonly value = input('');
  readonly changed = output<ReturnType<typeof transactionKind>>();
  protected readonly kinds = Object.entries(transactionKinds);
  protected select(value: string) { this.changed.emit(transactionKind(value)); }
}

@Component({
  selector:'pix-period-picker',
  template:`
    <form class="actions" (submit)="apply($event)">
      <ng-content />
      <div class="field"><label for="pix-period">Período</label>
        <select id="pix-period" #preset [value]="mode()" (change)="mode.set(preset.value)">
          @for (option of presets; track option[0]) {
            <option [value]="option[0]" [selected]="mode() === option[0]">{{ option[1] }}</option>
          }
        </select>
      </div>
      @if (mode() === 'personalizado') {
        <div class="field"><label for="pix-from">Início</label>
          <input id="pix-from" type="datetime-local" step="1" required #from [value]="start()" (input)="start.set(from.value)">
        </div>
        <div class="field"><label for="pix-to">Fim</label>
          <input id="pix-to" type="datetime-local" step="1" required #to [value]="end()" (input)="end.set(to.value)">
        </div>
      }
      <button class="btn" type="submit" [disabled]="disabled()">{{ buttonLabel() }}</button>
      @if (showTimeZone()) { <small class="muted">Fuso {{ period.zone }}</small> }
    </form>
    @if (invalid()) { <p role="alert">O início deve anteceder o fim. Confira as datas e horas informadas.</p> }
  `,
})
export class PeriodPicker {
  readonly applied = output<Period>();
  readonly showTimeZone = input(true);
  readonly disabled = input(false);
  readonly buttonLabel = input('Aplicar');
  readonly initialMode = input<string>();
  readonly extra = input<Record<string,string>>({});
  readonly replaceQuery = input(false);
  protected readonly period = inject(PixPeriod);
  protected readonly presets = presets;
  protected readonly mode = signal(this.period.period().periodo);
  protected readonly start = signal('');
  protected readonly end = signal('');
  protected readonly invalid = signal(false);

  constructor() {
    effect(() => {
      const period = this.period.period();
      this.mode.set(this.initialMode() ?? period.periodo);
      this.start.set(Number.isFinite(Date.parse(period.de)) ? localInput(Date.parse(period.de),this.period.zone) : '');
      this.end.set(Number.isFinite(Date.parse(period.ate)) ? localInput(Date.parse(period.ate),this.period.zone) : '');
      this.invalid.set(false);
    });
  }

  protected apply(event: Event): void {
    event.preventDefault();
    if (this.disabled()) return;
    const applied = this.period.apply(this.mode(),this.start(),this.end(),this.extra(),this.replaceQuery());
    this.invalid.set(!applied);
    if (applied) this.applied.emit(applied);
  }
}

@Component({
  selector:'pix-queried-period',
  template:`
    <p class="queried-period">
      <strong>Período consultado</strong>
      @if (formatted(); as range) {
        <span><time [attr.datetime]="range.de">{{ range.start }}</time> até
          <time [attr.datetime]="range.ate">{{ range.end }}</time></span>
      } @else {
        <span>Nenhuma busca realizada.</span>
      }
    </p>
  `,
  styles:`
    .queried-period { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 10px; margin:12px 0; font-size:.875rem; }
  `,
})
export class QueriedPeriod {
  readonly active = input(true);
  private readonly period = inject(PixPeriod);
  protected readonly formatted = computed(() => {
    if (!this.active()) return null;
    const {de,ate} = this.period.period();
    if (!Number.isFinite(Date.parse(de)) || !Number.isFinite(Date.parse(ate))) return null;
    return {de,ate,start:this.period.format(de),end:this.period.format(ate)};
  });
}

export function issueMessage(issues: string[]): string {
  return [
    ...(issues.includes('fonte-parcial') ? ['A consulta retornou dados parciais. Parte da fonte não respondeu.'] : []),
    ...(issues.includes('limite-de-processamento') ? ['Limite de processamento atingido. Os dados encontrados representam parte do período.'] : []),
  ].join(' ');
}
