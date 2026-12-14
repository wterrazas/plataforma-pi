import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PixLoading } from './loading';
import { InitiationBucket, InitiationSegment, InitiationType, PixPeriod, PixSummary, initiationLabels } from './pix-period';
import { formatBRL } from './transactions';

interface Selection { bucket: InitiationBucket; type: InitiationType; segment: InitiationSegment; x: number; y: number }

@Component({
  selector: 'pix-initiation-chart',
  imports: [RouterLink, PixLoading],
  template: `
    <section class="card" aria-labelledby="initiation-title">
      <div class="head chart-heading">
        <h2 id="initiation-title">Pagamentos Pix por forma de iniciação</h2>
        <p class="chart-description">Veja como o volume se distribui entre chave, QR Code e iniciação manual. Use os segmentos para identificar quais modalidades puxam as altas e quedas do período.</p>
      </div>
      <div class="pad">
        @if (summary(); as sample) {
          @if (sample.total) {
            <ul class="legend" aria-label="Formas de iniciação">
              @for (type of types(); track type) {
                <li><i [class]="type" aria-hidden="true"></i>{{ labels[type] }}</li>
              }
            </ul>
            <div class="plot" (keydown.escape)="dismiss()">
              <div class="columns">
                @for (bucket of sample.initiationSeries; track bucket.start; let index = $index) {
                  <div class="column">
                    <div class="stack">
                      @for (type of types(); track type) {
                        @if (bucket.segments[type]; as segment) {
                          <a tabindex="0" [class]="type" [style.height.%]="100 * segment.count / ceiling()"
                            routerLink="/transacoes"
                            [queryParams]="{tipoTransacao:'pagamento',...period.period(), faixaDe: bucket.start, faixaAte: bucket.end, iniciacao: type}"
                            [attr.aria-label]="description(bucket, type, segment)"
                            (focus)="select($event, bucket, type, segment, true)" (blur)="focused.set(null)"
                            (pointerenter)="select($event, bucket, type, segment, false)" (pointerleave)="hovered.set(null)"></a>
                        }
                      }
                    </div>
                    @if (index % labelStride() === 0) {
                      <span class="tick" aria-hidden="true">{{ dateLabel(bucket.start) }}</span>
                    }
                  </div>
                }
              </div>
              <div class="axis" aria-hidden="true">
                @for (tick of ticks(); track tick) { <span>{{ digits.format(tick) }}</span> }
              </div>
              @if (active(); as point) {
                <div class="pix-tooltip" aria-hidden="true" [style.--point-x.px]="point.x" [style.--point-y.px]="point.y">
                  <div class="pix-tooltip-heading">
                    <strong><i class="pix-tooltip-dot" [class]="point.type"></i>{{ labels[point.type] }}</strong>
                    <small>{{ period.format(point.bucket.start) }} até {{ period.format(point.bucket.end) }}</small>
                  </div>
                  <div class="pix-tooltip-row"><span>Pagamentos</span><strong>{{ digits.format(point.segment.count) }}</strong></div>
                  <div class="pix-tooltip-row"><span>Participação</span><strong>{{ percent.format(point.segment.count / point.bucket.total) }}</strong></div>
                  <div class="pix-tooltip-row"><span>Valor liquidado</span><strong>{{ currency.format(point.segment.settledCents / 100) }}</strong></div>
                  <div class="pix-tooltip-row"><span>Taxa de liquidação</span><strong>{{ percent.format(point.segment.settled / point.segment.count) }}</strong></div>
                </div>
              }
            </div>
          } @else {
            <p role="status">Nenhum pagamento encontrado no período consultado.</p>
          }
        } @else {
          <pix-loading activity="Preparando dados de iniciação" />
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: flex; min-inline-size: 0; container-type: inline-size; }
    .card { flex: 1; margin: 0; display: flex; flex-direction: column; }
    .pad { flex: 1; }
    .legend { display: flex; flex-wrap: wrap; gap: 8px 14px; padding: 0; margin: 0 0 20px; list-style: none; font-size: 12px; }
    .legend li { display: flex; gap: 5px; align-items: center; }
    .legend i { display: inline-block; border-radius: 50%; width: 9px; height: 9px; }
    .CHAVE { background: #2f368e; }
    .QRCODE_ESTATICO { background: #5b61a7; }
    .QRCODE_DINAMICO { background: #8287bd; }
    .MANUAL { background: #a6aace; }
    .OTHER { background: #aaadd0; }
    .UNKNOWN { background: #d5d7e8; }
    :host-context(body.dark) .CHAVE { background: #9aa7ff; }
    :host-context(body.dark) .QRCODE_ESTATICO { background: #7d8de3; }
    :host-context(body.dark) .QRCODE_DINAMICO { background: #6575c2; }
    :host-context(body.dark) .MANUAL { background: #6977a1; }
    :host-context(body.dark) .OTHER { background: #5061a8; }
    :host-context(body.dark) .UNKNOWN { background: #3d4d89; }
    .plot { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; padding-block: 8px 24px; }
    .columns { display: flex; height: 220px; border-bottom: 1px solid var(--line);
      background: repeating-linear-gradient(to bottom, var(--line) 0 1px, transparent 1px 25%); }
    .column { flex: 1; min-width: 0; position: relative; }
    .stack { height: 100%; display: flex; flex-direction: column-reverse; padding-inline: min(7px, 14%); }
    .stack:empty::after { content: ''; block-size: 2px; background: var(--line); }
    .stack a { display: block; width: 100%; }
    .stack a:last-child { border-radius: 4px 4px 0 0; }
    .stack a:is(:hover,:focus-visible) { outline: 2px solid var(--text); outline-offset: -1px; z-index: 1; }
    .tick { position: absolute; top: calc(100% + 7px); left: 50%; transform: translateX(-50%); white-space: nowrap; font-size: 10px; }
    .axis { height: 220px; display: flex; flex-direction: column; justify-content: space-between; font-size: 11px; text-align: right; }
    .axis span { line-height: 1; transform: translateY(-50%); }
    @container (max-width: 420px) { .column:nth-child(even) .tick { display: none; } }
  `],
})
export class InitiationChart {
  readonly summary = input<PixSummary | null>(null);
  protected readonly period = inject(PixPeriod);
  protected readonly labels = initiationLabels;
  protected readonly digits = new Intl.NumberFormat('pt-BR');
  protected readonly percent = new Intl.NumberFormat('pt-BR', {style: 'percent', maximumFractionDigits: 1});
  protected readonly currency = formatBRL;
  protected readonly focused = signal<Selection | null>(null);
  protected readonly hovered = signal<Selection | null>(null);
  protected readonly active = computed(() => this.hovered() ?? this.focused());
  private readonly buckets = computed(() => this.summary()?.initiationSeries ?? []);
  protected readonly types = computed(() => (Object.keys(initiationLabels) as InitiationType[])
    .filter(type => this.buckets().some(bucket => bucket.segments[type])));
  protected readonly ceiling = computed(() => {
    const peak = Math.max(1, ...this.buckets().map(bucket => bucket.total));
    const magnitude = 10 ** Math.floor(Math.log10(peak / 4));
    return Math.max(1, Math.ceil(peak / (4 * magnitude)) * magnitude) * 4;
  });
  protected readonly ticks = computed(() => [4, 3, 2, 1, 0].map(tick => tick * this.ceiling() / 4));
  protected readonly labelStride = computed(() => Math.max(1, Math.ceil(this.buckets().length / 8)));
  private readonly dateFormat = computed(() => {
    const sample = this.summary();
    const duration = sample ? Date.parse(sample.end) - Date.parse(sample.start) : 0;
    const first = this.buckets()[0];
    const showSeconds = first && Date.parse(first.end) - Date.parse(first.start) < 60_000;
    return new Intl.DateTimeFormat('pt-BR', {timeZone: this.period.zone,
      ...(duration <= 86_400_000 ? {hour: '2-digit', minute: '2-digit', ...(showSeconds && {second: '2-digit' as const})} :
        duration <= 259_200_000 ? {day: '2-digit', hour: '2-digit', minute: '2-digit'} : {day: '2-digit', month: '2-digit'}),
    });
  });

  protected dateLabel(value: string): string { return this.dateFormat().format(new Date(value)); }

  protected dismiss(): void {
    this.hovered.set(null);
    this.focused.set(null);
  }

  protected select(event: Event, bucket: InitiationBucket, type: InitiationType, segment: InitiationSegment, keyboard: boolean): void {
    const target = event.currentTarget as HTMLElement;
    const bounds = target.getBoundingClientRect();
    const plot = target.closest('.plot')?.getBoundingClientRect();
    if (!plot) return;
    const selection = {bucket, type, segment, x:bounds.left + bounds.width / 2 - plot.left, y:bounds.top - plot.top};
    (keyboard ? this.focused : this.hovered).set(selection);
  }

  protected description(bucket: InitiationBucket, type: InitiationType, segment: InitiationSegment): string {
    return `${this.labels[type]}, ${this.period.format(bucket.start)} até ${this.period.format(bucket.end)}. ` +
      `${this.digits.format(segment.count)} pagamentos, ${this.percent.format(segment.count / bucket.total)} do intervalo. ` +
      `Valor liquidado ${this.currency.format(segment.settledCents / 100)}. Taxa de liquidação ${this.percent.format(segment.settled / segment.count)}.`;
  }
}
