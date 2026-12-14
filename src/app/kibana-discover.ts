import type { TraceEvent } from './transactions';

export interface KibanaDiscoverConfig {
  url: string;
  indexPatternId: string;
}

const columns = ['Body', 'messageTemplate', 'RequestId', 'RequestPath', 'StatusCode'];
const fiveMinutes = 5 * 60 * 1000;

function quote(value: string): string {
  return "'" + value.replace(/[!']/g, '!$&') + "'";
}

export function discoverLink(config: KibanaDiscoverConfig, event: TraceEvent): string | null {
  const indices = event.indices ?? [];
  const indexFilter = indices.length
    ? '_index: (' + indices.map(index => JSON.stringify(index)).join(' or ') + ')'
    : event.indexPattern ? '_index: ' + event.indexPattern : null;
  if (!indexFilter) return null;

  const started = Date.parse(event.startedAt ?? '');
  if (!Number.isFinite(started)) return null;
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !config.indexPatternId) return null;

  const from = new Date(started - fiveMinutes).toISOString();
  const to = new Date(started + event.durationMs + fiveMinutes).toISOString();
  const globalState = '(time:(from:' + quote(from) + ',to:' + quote(to) + '))';
  // Discover adds the Time column from the index pattern's configured time field.
  const lookup = event.documentId ? '_id: ' + JSON.stringify(event.documentId) : 'RequestId.keyword: ' + JSON.stringify(event.requestId);
  const appState = '(columns:!(' + columns.join(',') + '),filters:!(),index:' + quote(config.indexPatternId) +
    ',query:(language:kuery,query:' + quote(lookup + ' and ' + indexFilter) +
    "),sort:!(!('@timestamp',asc)))";
  url.hash = '/?_g=' + encodeURIComponent(globalState) + '&_a=' + encodeURIComponent(appState);
  return url.href;
}
