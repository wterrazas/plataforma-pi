import { Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DemoAccess, profileLanding } from './access';
import { formatBRL, SyntheticTransactions } from './transactions';

@Component({
  imports: [RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Overview {
  private readonly access = inject(DemoAccess);
  private readonly records = inject(SyntheticTransactions).records;
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('trend');
  protected readonly landing = computed(() => profileLanding[this.access.profile()]);
  protected readonly currency = formatBRL;
  protected readonly percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 });
  protected readonly months = [...new Set(this.records.map(item => item.date.slice(0, 7)))].sort();
  protected readonly monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  protected displayMonth(month: string): string { return this.monthLabel.format(new Date(month + '-01')); }
  private readonly dateLabel = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  protected readonly month = signal('');
  protected readonly recordsInPeriod = computed(() => this.records.filter(item => item.date.startsWith(this.month())));
  protected readonly total = computed(() => this.recordsInPeriod().length);
  protected readonly statuses = computed(() => [
    { name: 'Liquidadas', value: 'Liquidada', color: 'settled' },
    { name: 'Rejeitadas', value: 'Rejeitada', color: 'rejected' },
    { name: 'Resultado desconhecido', value: 'Desconhecida', color: 'unknown' },
  ].map(item => {
    const count = this.recordsInPeriod().filter(record => record.status === item.value).length;
    return { ...item, count, share: this.total() ? count / this.total() : 0 };
  }));
  protected readonly settled = computed(() => this.statuses()[0]);
  protected readonly unknown = computed(() => this.statuses()[2]);
  protected readonly settledValue = computed(() => this.recordsInPeriod().reduce((total, record) =>
    total + (record.status === 'Liquidada' ? Math.round(record.amount * 100) : 0), 0) / 100);
  protected readonly trendData = computed(() => [...new Set(this.recordsInPeriod().map(item => item.date))].sort()
    .map(date => {
      const records = this.recordsInPeriod().filter(item => item.date === date);
      return { date, label: this.dateLabel.format(new Date(date)), total: records.length,
        settled: records.filter(item => item.status === 'Liquidada').length };
    }));
  protected readonly ring = computed(() => {
    const [settled, rejected] = this.statuses();
    const first = settled.share * 100;
    const second = (settled.share + rejected.share) * 100;
    return `conic-gradient(var(--chart-total) 0 ${first}%, var(--chart-rejected) ${first}% ${second}%, var(--chart-unknown) ${second}%)`;
  });

  constructor() {
    effect(onCleanup => {
      const canvas = this.canvas()?.nativeElement;
      const rows = this.trendData();
      if (!canvas) return;
      const render = () => this.draw(canvas, rows);
      const observer = new ResizeObserver(render);
      observer.observe(canvas);
      const theme = new MutationObserver(render);
      theme.observe(canvas.ownerDocument.body, { attributes: true, attributeFilter: ['class'] });
      onCleanup(() => { observer.disconnect(); theme.disconnect(); });
      render();
    });
  }

  private draw(canvas: HTMLCanvasElement, rows: ReturnType<typeof this.trendData>): void {
    const context = canvas.getContext('2d');
    if (!context || !rows.length) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const dpi = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpi);
    canvas.height = Math.round(height * dpi);
    context.scale(dpi, dpi);
    const styles = getComputedStyle(canvas);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const top = 15, bottom = height - 29, left = 32, right = width - 22;
    const max = Math.max(2, ...rows.map(row => row.total));
    const x = (i: number) => left + i * (right - left) / Math.max(1, rows.length - 1);
    const y = (value: number) => bottom - value / max * (bottom - top);
    context.font = '12px Segoe UI, Arial, sans-serif';
    context.fillStyle = color('--text');
    context.strokeStyle = color('--line');
    context.setLineDash([4, 4]);
    for (let value = 0; value <= max; value++) {
      context.fillText(String(value), 8, y(value) + 4);
      context.beginPath();
      context.moveTo(left, y(value));
      context.lineTo(right, y(value));
      context.stroke();
    }
    context.textAlign = 'center';
    rows.forEach((row, index) => context.fillText(row.label, x(index), height - 7));
    for (const [key, token, dashed] of [['total', '--chart-total', false], ['settled', '--chart-settled', true]] as const) {
      context.strokeStyle = color(token);
      context.fillStyle = color(token);
      context.lineWidth = 2.5;
      context.setLineDash(dashed ? [6, 4] : []);
      context.beginPath();
      rows.forEach((row, index) => index ? context.lineTo(x(index), y(row[key])) : context.moveTo(x(index), y(row[key])));
      context.stroke();
      rows.forEach((row, index) => {
        if (dashed) {
          context.fillRect(x(index) - 2.5, y(row[key]) - 2.5, 5, 5);
        } else {
          context.beginPath();
          context.arc(x(index), y(row[key]), 3, 0, Math.PI * 2);
          context.fill();
        }
      });
    }
  }
}
