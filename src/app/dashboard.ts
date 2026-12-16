import { InitiationChart } from './initiation-chart';
import { Component, ElementRef, computed, effect, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { PixLoading } from './loading';
import { RouterLink } from '@angular/router';
import { ComparisonMetrics, InstitutionRankingRow, PixDashboard, PixPeriod } from './pix-period';
import { DashboardHero, DashboardPeriod } from './dashboard-hero';
import { DemoAccess, profileLanding } from './access';
import { formatBRL } from './transactions';

type Metric = keyof ComparisonMetrics;
type ChartMetric = Metric | 'evolution' | 'institution';
const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 2});
const axisNumber = new Intl.NumberFormat('pt-BR', {notation:'compact',maximumFractionDigits:1});
const changes = new Intl.NumberFormat('pt-BR', {maximumFractionDigits: 1, signDisplay:'exceptZero'});

@Component({
  providers: [DashboardPeriod],
  imports: [RouterLink, DashboardHero, InitiationChart, PixLoading],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Overview {
  protected readonly period = inject(PixPeriod);
  private readonly access = inject(DemoAccess);
  protected readonly landing = computed(() => profileLanding[this.access.profile()]);
  protected readonly dashboard = inject(DashboardPeriod);
  protected readonly result = this.period.watch<PixDashboard>('resumo', () => this.dashboard.active()?{comparar:1}:null);
  private readonly current = this.period.watch<PixDashboard>('resumo', () => this.dashboard.active()?{painel:1}:null);
  protected readonly currency = formatBRL;
  protected readonly percent = new Intl.NumberFormat('pt-BR',{style:'percent',maximumFractionDigits:1});
  protected readonly tabs: readonly {key: Metric; label: string}[] = [
    {key:'payments',label:'Pagamentos iniciados'},
    {key:'value',label:'Valor liquidado'},
    {key:'rate',label:'Taxa de liquidação'},
    {key:'p95',label:'Tempo de conclusão (P95)'},
  ];
  protected readonly metric = signal<Metric>('payments');
  protected readonly metricLabel = computed(() => this.tabs.find(tab => tab.key === this.metric())?.label);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('trend');
  private readonly evolutionCanvas = viewChild<ElementRef<HTMLCanvasElement>>('evolution');
  private readonly institutionCanvas = viewChild<ElementRef<HTMLCanvasElement>>('institutionTrend');
  protected readonly summary = computed(() => {
    const state = this.result();
    if (state.status === 'ready') return state.data;
    const current = this.current();
    return current.status === 'ready' ? current.data : null;
  });

  private readonly margins = { left: 8, right: 58, top: 12, bottom: 30 };
  protected readonly comparisonChart = {width:signal(0), index:signal<number | null>(null), points:signal<(number|null)[][]>([])};
  protected readonly evolutionChart = {width:signal(0), index:signal<number | null>(null), points:signal<(number|null)[][]>([])};
  protected readonly institutionChart = {width:signal(0), index:signal<number | null>(null), points:signal<(number|null)[][]>([])};
  protected readonly institutionId = linkedSignal(() => this.summary()?.institutions[0]?.ispb ?? '');
  protected readonly institution = computed(() => this.summary()?.institutions.find(item => item.ispb === this.institutionId()));
  protected readonly institutionPoint = computed(() => {
    const index = this.institutionChart.index();
    const institution = this.institution();
    if (index === null || !institution?.series[index]) return null;
    return {row:institution.series[index], previous:institution.previousSeries?.[index],
      ...this.coordinates(this.institutionChart,index,institution.series.length)};
  });
  protected readonly selected = computed(() => {
    const index = this.comparisonChart.index();
    const sample = this.summary();
    const rows = sample?.comparisonSeries;
    if (index === null || !rows?.[index]) return null;
    return {row: rows[index], previous:sample?.previous?.comparisonSeries[index],
      ...this.coordinates(this.comparisonChart, index, rows.length)};
  });
  protected readonly evolutionPoint = computed(() => {
    const index = this.evolutionChart.index();
    const rows = this.summary()?.series;
    if (index === null || !rows?.[index]) return null;
    return {row: rows[index], ...this.coordinates(this.evolutionChart, index, rows.length)};
  });

  private coordinates(chart: typeof this.comparisonChart, index: number, length: number) {
    const [primary, secondary] = chart.points();
    const firstY = primary?.[index];
    const secondY = secondary?.[index];
    return {x:this.plotX(index,length,chart.width()), y:firstY ?? secondY ?? 32, firstY, secondY};
  }

  protected metricValue(metric: Metric, value: number | null | undefined): string {
    if (value == null) return 'Indisponível';
    if (metric === 'value') return this.currency.format(value);
    if (metric === 'rate') return this.percent.format(value);
    return metric === 'p95' ? number.format(value / 1000) + ' s' : number.format(value);
  }

  protected variation(sample: PixDashboard, metric: Metric) {
    const old = sample.previous;
    const current = sample.metrics[metric];
    const previous = old?.metrics[metric];
    if (sample.issues.length || old?.issues.length || sample.coverage.state === 'partial' ||
        old?.coverage.state === 'partial') return null;
    return this.metricChange(metric,current,previous);
  }

  protected metricChange(metric: Metric, current: number | null | undefined, previous: number | null | undefined) {
    if (current == null || previous == null || (previous === 0 && metric !== 'rate')) return null;
    const delta = metric === 'rate' ? (current - previous) * 100 : (current - previous) / previous * 100;
    const display = Math.round(delta * 10) / 10;
    return {label: changes.format(display) + (metric === 'rate' ? ' p.p.' : '%'),
      indicator: display === 0 ? '' : display > 0 ? '▲' : '▼',
      direction: display === 0 ? '' : (display > 0) === (metric !== 'p95') ? 'better' : 'worse'};
  }

  protected moveTab(event: KeyboardEvent, index: number): void {
    const last = this.tabs.length - 1;
    const target = {ArrowLeft:(index + last) % this.tabs.length, ArrowRight:(index + 1) % this.tabs.length, Home:0, End:last}[event.key];
    if (target === undefined) return;
    event.preventDefault();
    this.metric.set(this.tabs[target].key);
    (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button')[target]?.focus();
  }

  protected moveInstitution(event: KeyboardEvent, index: number): void {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const institutions = this.summary()?.institutions ?? [];
    if (!institutions.length) return;
    event.preventDefault();
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    const target = (next + institutions.length) % institutions.length;
    this.institutionId.set(institutions[target].ispb);
    (event.currentTarget as HTMLElement).closest('ul')?.querySelectorAll('button')[target]?.focus();
  }

  protected pointAt(event: PointerEvent, chart = this.comparisonChart): void {
    const length = this.seriesLength(chart);
    if (!length) return;
    const span = Math.max(1, chart.width() - this.margins.left - this.margins.right);
    const index = Math.round((event.offsetX - this.margins.left) / span * (length - 1));
    chart.index.set(Math.max(0, Math.min(length - 1, index)));
  }

  protected clearPoint(chart = this.comparisonChart): void { chart.index.set(null); }

  protected showFirstPoint(chart = this.comparisonChart): void {
    if (chart.index() === null && this.seriesLength(chart)) chart.index.set(0);
  }

  private seriesLength(chart: typeof this.comparisonChart): number {
    if (chart === this.institutionChart) return this.institution()?.series.length ?? 0;
    const sample = this.summary();
    return (chart === this.evolutionChart ? sample?.series.length : sample?.comparisonSeries.length) ?? 0;
  }

  protected movePoint(event: KeyboardEvent, chart = this.comparisonChart): void {
    const length = this.seriesLength(chart);
    if (!length) return;
    if (event.key === 'Escape') return this.clearPoint(chart);
    const cursor = chart.index() ?? 0;
    const target = { ArrowLeft: cursor - 1, ArrowRight: cursor + 1, Home: 0, End: length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    chart.index.set(Math.max(0, Math.min(length - 1, target)));
  }

  constructor() {
    this.observeChart(this.canvas, this.comparisonChart, () => this.metric());
    this.observeChart(this.evolutionCanvas, this.evolutionChart, () => 'evolution');
    this.observeChart(this.institutionCanvas, this.institutionChart, () => 'institution');
  }

  private observeChart(
    element: () => ElementRef<HTMLCanvasElement> | undefined,
    chart: typeof this.comparisonChart,
    selectedMetric: () => ChartMetric,
  ): void {
    effect(cleanup => {
      const canvas = element()?.nativeElement;
      const sample = this.summary();
      const metric = selectedMetric();
      const institution = metric === 'institution' ? this.institution() : undefined;
      chart.index.set(null);
      if (!canvas || !sample || !this.seriesLength(chart)) return;
      const render = () => {
        const layout = this.draw(canvas,sample,metric,institution);
        chart.width.set(layout?.width ?? 0);
        chart.points.set(layout?.points ?? []);
      };
      const observer = new ResizeObserver(render);
      const theme = new MutationObserver(render);
      observer.observe(canvas);
      theme.observe(canvas.ownerDocument.body, { attributes: true, attributeFilter: ['class'] });
      render();
      const reducedMotion = canvas.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const reveal = metric !== 'evolution' && metric !== 'institution' && !reducedMotion ? canvas.animate(
        [{clipPath:'inset(0 100% 0 0)'}, {clipPath:'inset(0 0 0 0)'}],
        {duration:440,easing:'ease-out'},
      ) : undefined;
      cleanup(() => { observer.disconnect(); theme.disconnect(); reveal?.cancel(); });
    });
  }

  private plotX(index: number, length: number, width: number): number {
    const span = Math.max(0, width - this.margins.left - this.margins.right);
    return this.margins.left + span * (length === 1 ? 0.5 : index / (length - 1));
  }

  private draw(canvas: HTMLCanvasElement, sample: PixDashboard, metric: ChartMetric, institution?: InstitutionRankingRow) {
    const context = canvas.getContext('2d');
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!context || !width || !height) return;
    const dpi = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    canvas.width = width * dpi;
    canvas.height = height * dpi;
    context.scale(dpi, dpi);

    const rows = institution?.series ?? (metric === 'evolution' ? sample.series : sample.comparisonSeries);
    const current = metric === 'evolution' ? sample.series.map(row => row.total) :
      metric === 'institution' ? (institution?.series ?? []).map(row => row.value) : sample.comparisonSeries.map(row => row[metric]);
    const secondary = metric === 'evolution' ? sample.series.map(row => row.settled) :
      metric === 'institution' ? (institution?.previousSeries ?? []).map(row => row.value) :
        (sample.previous?.comparisonSeries ?? []).map(row => row[metric]);
    const { left, right, top, bottom: inset } = this.margins;
    const bottom = height - inset;
    const style = getComputedStyle(canvas);
    const peak = Math.max(metric === 'p95' ? 1 : metric === 'rate' ? .04 : 1,
      ...current.map(value => value ?? 0), ...secondary.map(value => value ?? 0));
    const scale = 10 ** Math.floor(Math.log10(peak / 4));
    const step = metric === 'rate' ? .25 : Math.max(1, Math.ceil(peak / (4 * scale)) * scale);
    const x = (index: number) => this.plotX(index, rows.length, width);
    const y = (value: number) => bottom - value / (step * 4) * (bottom - top);

    context.font = '11px Segoe UI, sans-serif';
    context.fillStyle = style.getPropertyValue('--text');
    context.textAlign = 'left';
    context.strokeStyle = style.getPropertyValue('--line');
    context.setLineDash([4, 4]);
    for (let mark = 0; mark <= 4; mark++) {
      const value = mark * step;
      context.beginPath();
      context.moveTo(left, y(value));
      context.lineTo(width - right, y(value));
      context.stroke();
      const label = metric === 'value' || metric === 'institution' ? 'R$ ' + axisNumber.format(value) : metric === 'p95'
        ? number.format(value / 1000) + ' s' : metric === 'rate' ? this.percent.format(value) : axisNumber.format(value);
      context.fillText(label, width - right + 7, y(value) + 4);
    }

    const dates = new Intl.DateTimeFormat('pt-BR', {
      timeZone: this.period.zone,
      ...(sample.unit === 'minutos' ? { hour: '2-digit', minute: '2-digit' } :
        sample.unit === 'horas' ? { day: '2-digit', hour: '2-digit', minute: '2-digit' } :
          { day: '2-digit', month: '2-digit' }),
    });
    context.textAlign = 'center';
    const labels = Math.min(rows.length, Math.max(2, Math.floor((width - left - right) / 76)));
    for (let tick = 0; tick < labels; tick++) {
      const i = Math.round(tick * (rows.length - 1) / Math.max(1, labels - 1));
      context.fillText(dates.format(new Date(rows[i].start)), x(i), bottom + 21);
    }

    const secondaryColor = metric === 'evolution' ? '--chart-settled' : '--chart-previous';
    for (const [values, color, dashed] of [[current,'--chart-total',false], [secondary,secondaryColor,true]] as const) {
      const segments: { x: number; y: number }[][] = [];
      let segment: { x: number; y: number }[] = [];
      values.forEach((value, index) => {
        if (value === null) {
          if (segment.length) segments.push(segment);
          segment = [];
        } else {
          segment.push({ x: x(index), y: y(value) });
        }
      });
      if (segment.length) segments.push(segment);
      const stroke = style.getPropertyValue(color).trim();
      context.strokeStyle = stroke;
      context.lineWidth = dashed ? 2 : 2.5;
      context.lineJoin = 'round';
      context.lineCap = 'round';
      context.setLineDash(dashed ? [5, 4] : []);
      const gradient = context.createLinearGradient(0, top, 0, bottom);
      gradient.addColorStop(0, stroke);
      gradient.addColorStop(1, 'transparent');
      for (const points of segments) {
        context.beginPath();
        context.moveTo(points[0].x, points[0].y);
        for (const point of points.slice(1)) context.lineTo(point.x, point.y);
        context.stroke();
        if (!dashed && points.length > 1) {
          context.lineTo(points[points.length - 1].x, bottom);
          context.lineTo(points[0].x, bottom);
          context.closePath();
          context.fillStyle = gradient;
          context.globalAlpha = 0.14;
          context.fill();
          context.globalAlpha = 1;
        }
        if (points.length === 1) {
          context.beginPath();
          context.arc(points[0].x, points[0].y, 3, 0, Math.PI * 2);
          context.fillStyle = stroke;
          context.fill();
        }
      }
    }
    return {width, points:[current,secondary].map(values => values.map(value => value === null ? null : y(value)))};
  }
}
