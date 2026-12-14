import { PixLoading } from './loading';
﻿import { Component, DestroyRef, inject, input, signal } from '@angular/core';
import { PixPeriod } from './pix-period';
import { httpMethodBadgeClass, type TraceEvent } from './transactions';

interface Exchange {
  request?: string;
  response?: string;
  calls?: readonly {
    url?: string;
    requested: number;
    responded: number;
    method?: string;
    status?: number;
    durationMs?: number;
    request?: string;
    response?: string;
  }[];
}

interface ExchangeStep {
  title: string;
  body?: string;
  substep?: number;
  url?: string;
  at?: number;
  method?: string;
  status?: number;
  durationMs?: number;
}

interface Token {
  text: string;
  tone?: 'key' | 'value' | 'number' | 'literal' | 'comment';
}

interface BodyView {
  kind: 'JSON' | 'XML' | 'Texto';
  lines: readonly Token[][];
}

function formatBody(body: string): BodyView {
  let kind: BodyView['kind'] = 'Texto';
  let formatted = body;
  try {
    JSON.parse(body);
    const tokens = body.match(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+/g) ?? [];
    let depth = 0;
    formatted = tokens.map((token, index) => {
      const previous = tokens[index - 1];
      const next = tokens[index + 1];
      if (token === '{' || token === '[') {
        if (next === '}' || next === ']') return token;
        return token + '\n' + '  '.repeat(++depth);
      }
      if (token === '}' || token === ']') {
        if (previous === '{' || previous === '[') return token;
        return '\n' + '  '.repeat(--depth) + token;
      }
      if (token === ',') return ',\n' + '  '.repeat(depth);
      return token === ':' ? ': ' : token;
    }).join('');
    kind = 'JSON';
  } catch {
    if (body.trimStart().startsWith('<')) {
      kind = 'XML';
      let depth = 0;
      formatted = body.trim()
        .replace(/(<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->)|>\s*</g,
          (_match, verbatim: string | undefined) => verbatim ?? '>\n<')
        .split(/\r?\n/)
        .map(line => {
          const trimmed = line.trim();
          if (trimmed.startsWith('</')) depth = Math.max(0, depth - 1);
          const display = '  '.repeat(depth) + trimmed;
          if (/^<[^/!?][^>]*>\s*$/.test(trimmed) && !trimmed.endsWith('/>')) depth++;
          return display;
        }).join('\n');
    }
  }

  return {
    kind,
    lines: formatted.split(/\r?\n/).map(line => {
      if (kind === 'JSON') {
        return [...line.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|./g)]
          .flatMap(([text, string, colon, number, literal]): Token[] =>
            string ? [{ text: string, tone: colon ? 'key' : 'value' }, ...(colon ? [{ text: colon }] : [])] :
              [{ text, tone: number ? 'number' : literal ? 'literal' : undefined }]);
      }
      if (kind === 'XML') {
        return [...line.matchAll(/<!--.*?-->|<(?:[^'"<>]|"[^"]*"|'[^']*')*>|[^<]+|</g)]
          .flatMap(([part]): Token[] => {
            if (part.startsWith('<!--')) return [{ text: part, tone: 'comment' }];
            if (!part.startsWith('<')) return [{ text: part, tone: part.trim() ? 'value' : undefined }];
            return [...part.matchAll(/(<\/?[\w:?.-]+|[\w:.-]+(?=\s*=))|("[^"]*"|'[^']*')|./g)]
              .map(([text, key, value]): Token => ({ text, tone: key ? 'key' : value ? 'value' : undefined }));
          });
      }
      return [{ text: line }];
    }),
  };
}

@Component({
  selector: 'app-request-exchange',
  imports: [PixLoading],
  template: `
    <details (toggle)="toggle($event)">
      <summary>Request, response e sub-etapas</summary>
      <ng-content />
      @if (state() === 'loading') {
        <pix-loading activity="Consultando request, response e chamadas internas" />
      } @else if (state() === 'failed') {
        <p role="status">Os registros estão indisponíveis. <button type="button" class="btn secondary" (click)="load()">Tentar novamente</button></p>
      } @else if (state() === 'ready') {
        @for (entry of entries(); track $index) {
          <div class="body-panel">
            <div class="body-heading">
              <div>
                @if (entry.substep; as number) { <span class="badge blue">Sub-etapa {{ number }}</span> }
                <h4>{{ $index + 1 }}. {{ entry.title }}</h4>
                @if (entry.substep) { <code class="exchange-url">{{ entry.url || 'URL ausente no log' }}</code> }
                @if (entry.method || entry.status != null || entry.durationMs != null) {
                  <div class="exchange-metrics">
                    @if (entry.method) { <span [class]="methodBadgeClass(entry.method)">{{ entry.method.toUpperCase() }}</span> }
                    @if (entry.status != null) { <span class="badge badge-outline" [class.danger]="entry.status >= 400" [class.gray]="entry.status < 400">HTTP {{ entry.status }}</span> }
                    @if (entry.durationMs != null) { <span>{{ elapsed.format(entry.durationMs) }} ms</span> }
                  </div>
                }
                @if (entry.timestamp) { <time>{{ entry.timestamp }}</time> }
              </div>
              @if (entry.view; as view) { <span>{{ view.kind }}</span> }
            </div>
            @if (entry.view; as view) {
              <div class="body-code" tabindex="0" role="region" [attr.aria-label]="entry.title + ' em ' + view.kind">
                <div class="body-lines">
                  @for (line of view.lines; track $index) {
                    <div class="body-line">
                      <span class="line-number" aria-hidden="true">{{ $index + 1 }}</span>
                      <code class="line-source">@for (token of line; track $index) {<span [class]="token.tone || ''">{{ token.text }}</span>}</code>
                    </div>
                  }
                </div>
              </div>
            } @else {
              <p>{{ entry.present ? 'Corpo vazio no log.' : 'Corpo ausente no log.' }}</p>
            }
          </div>
        }
      }
    </details>
  `,
  styles: [`
    :host {
      display: block;
      min-inline-size: 0;
      max-inline-size: 100%;
      contain: inline-size;
      --code-bg: #f7f7f7;
      --code-header: #efefef;
      --code-border: #cdd2d8;
      --code-text: #344050;
      --code-muted: #596673;
      --code-key: #287236;
      --code-value: #955000;
      --code-number: #92369b;
      --code-literal: #1e637e;
      --code-comment: #596673;
    }

    :host-context(body.dark) {
      --code-bg: #20252b;
      --code-header: #252b32;
      --code-border: var(--line);
      --code-text: #edf2f9;
      --code-muted: #8d98a5;
      --code-format: #b4bdca;
      --code-key: #55acff;
      --code-value: #fff09a;
      --code-number: #ffc871;
      --code-literal: #d2b5ff;
      --code-comment: #a6b1be;
    }
    details { margin-top: 12px; }
    summary { width: fit-content; }
    .body-panel { margin-top: 12px; border: 1px solid var(--code-border); border-radius: 6px; overflow: hidden; }
    .body-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px;
      padding: 8px 12px; background: var(--code-header); color: var(--code-text); }
    .body-heading h4 { margin: 0; }
    .body-heading > div { display: grid; gap: 4px; min-inline-size: 0; justify-items: start; }
    .exchange-url { overflow-wrap: anywhere; }
    .body-heading time { font-size: 12px; }
    .body-heading span:not(.badge) { font-size: 12px; color: var(--code-format, var(--code-muted)); }
    .exchange-metrics { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
    .body-panel p { margin: 0; padding: 8px 12px; }
    .body-code {
      padding: 8px 0;
      max-block-size: 22rem;
      max-inline-size: 100%;
      overflow: auto;
      color: var(--code-text);
      background: var(--code-bg);
      font: 13px/1.55 Consolas, "Liberation Mono", monospace;
    }
    .body-lines { inline-size: max-content; min-inline-size: 100%; }
    .line-source { font: inherit; white-space: pre; }
    .line-source > span { display: inline; }
    .body-line { display: grid; grid-template-columns: 3.5rem 1fr; padding-right: 12px; min-height: 1.55em; }
    .line-number { color: var(--code-muted); text-align: right; padding-right: 12px; user-select: none; }
    .key { color: var(--code-key); }
    .value { color: var(--code-value); }
    .number { color: var(--code-number); }
    .literal { color: var(--code-literal); }
    .comment { color: var(--code-comment); }
  `],
})
export class RequestExchange {
  readonly event = input.required<TraceEvent>();
  readonly operationId = input.required<string>();
  readonly endpoint = input('corpos');
  readonly eventId = input<string>();
  readonly synthetic = input(false);
  private readonly period = inject(PixPeriod);
  private readonly abort = new AbortController();
  protected readonly state = signal<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  protected readonly elapsed = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:1});
  protected readonly methodBadgeClass = httpMethodBadgeClass;
  protected readonly entries = signal<(ExchangeStep & { present: boolean; view?: BodyView; timestamp?: string })[]>([]);

  constructor() { inject(DestroyRef).onDestroy(() => this.abort.abort()); }

  protected toggle(change: Event): void {
    if ((change.currentTarget as HTMLDetailsElement).open && this.state() === 'idle') void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set('loading');
    try {
      const event = this.event();
      const exchange: Exchange = !this.synthetic() ? await this.period.fetch<Exchange>(this.endpoint(),{
        id:this.operationId(),requestId:event.requestId,service:event.service,...(this.eventId()?{eventId:this.eventId()!}:{}),
      },this.abort.signal) : {
        request: JSON.stringify({ requestId: event.requestId, simulated: true }),
        response: JSON.stringify({ result: event.result, elapsedMs: event.durationMs, simulated: true }),
      };
      const api = event.service.split('/').find(Boolean) || event.service;
      const outbound = (exchange.calls ?? []).flatMap((call, index) => [
        { title: 'Request enviado', substep: index + 1, url: call.url, at: call.requested, body: call.request, method:call.method },
        { title: 'Response recebido', substep: index + 1, url: call.url, at: call.responded, body: call.response,
          status:call.status, durationMs:call.durationMs },
      ]).sort((a, b) => a.at - b.at);
      const steps: ExchangeStep[] = [
        { title: 'Request recebido pela API ' + api, body: exchange.request },
        ...outbound,
        { title: 'Response fornecido pela API ' + api, body: exchange.response },
      ];
      this.entries.set(steps.map(({ body, ...step }) => ({
        ...step,
        present: body !== undefined,
        view: body?.trim() ? formatBody(body) : undefined,
        timestamp: Number.isFinite(step.at) ? this.period.format(new Date(step.at!).toISOString()) : undefined,
      })));
      this.state.set('ready');
    } catch {
      this.state.set('failed');
    }
  }
}
