const stages = [
  ['pix-chave-enderecamento*', '/chaveenderecamento-api/legado/consultar'],
  ['pix-pagamento-instantaneo*', '/pagamentoinstantaneo-api/legado/requisitarEfetivacaoOrdemPagamento'],
  ['pix-pagamento-instantaneo*', '/pagamentoinstantaneo-api/legado/consultarSituacaoOrdemPagamento'],
  ['pix-autorizador*', '/autorizador-api/legado/consultarSituacaoOrdemPagamento'],
  ['pix-autorizador*', '/autorizador-api/legado/efetivarDebitoOrdemPagamento'],
];
const qrStage = ['pix-iniciacao*', '/iniciacaopagamentopix-api/legado/decodificarQRCode'];
export const queryPixSteps = stages.length + 5; // QR, URI, metadados, limites e correlação.
const requestBatchSize = 1000;
const maxConcurrentBatches = 8;
const stageIntervalMs = 15 * 60_000;

export function createStageLogCache() {
  const entries = new Map();
  let size = 0;
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry || entry.expires <= Date.now()) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.hits;
    },
    set(key, hits) {
      const bytes = Buffer.byteLength(JSON.stringify(hits));
      const budget = 64 * 1024 * 1024;
      if (bytes > budget) return;
      if (entries.has(key)) size -= entries.get(key).bytes;
      entries.delete(key);
      entries.set(key, {hits, bytes, expires: Date.now() + 5 * 60_000});
      size += bytes;
      while (size > budget || entries.size > 100) {
        const oldest = entries.keys().next().value;
        size -= entries.get(oldest).bytes;
        entries.delete(oldest);
      }
    },
  };
}

function logStep(source) {
  const name = source.EventId?.Name;
  return {
    time: Date.parse(source['@timestamp']),
    event: /^[A-Za-z][A-Za-z0-9]{0,60}$/.test(name ?? '') ? name :
      source.HttpMethod ? 'Chamada HTTP interna' : 'Registro interno',
    ...(Number.isInteger(source.StatusCode) && {httpStatus:source.StatusCode}),
  };
}

export async function readPaymentSteps({start, end, events, ...connection}) {
  const elastic = elasticClient(connection);
  const indexes = new Map();
  for (const event of events) {
    if (!indexes.has(event.indexPattern)) indexes.set(event.indexPattern, new Map());
    indexes.get(event.indexPattern).set(event.requestId, event);
  }
  await readBatches(requestBatches(indexes), async ({index, rows, ids}) => {
    let page = await elastic('/' + index + '/_search?scroll=2m', {
      size: 1000, sort: ['_doc'], timeout: '20s',
      _source: ['@timestamp','RequestId','EventId','HttpMethod','StatusCode'],
      query: {bool:{filter:[
        {range:{'@timestamp':{gte:start, lt:end}}},
        {terms:{'RequestId.keyword':ids}},
      ]}},
    });
    try {
      while (true) {
        if (page.timed_out || page._shards?.failed) throw Error('Logs da etapa indisponíveis');
        for (const {_source:source} of page.hits.hits) rows.get(source.RequestId).steps.push(logStep(source));
        if (page.hits.hits.length < 1000) break;
        page = await elastic('/_search/scroll', {scroll:'2m',scroll_id:page._scroll_id});
      }
    } finally {
      if (page._scroll_id) await elastic('/_search/scroll', {scroll_id:[page._scroll_id]}, 'DELETE').catch(() => {});
    }
  });
  for (const event of events) {
    const first = Date.parse(event.startedAt);
    event.steps = event.steps.sort((a,b) => a.time - b.time).map(({time,...step}) => ({...step,offsetMs:time-first}));
  }
}

function* requestBatches(indexes) {
  for (const [index, rows] of indexes) {
    const ids = [...rows.keys()];
    for (let offset = 0; offset < ids.length; offset += requestBatchSize) {
      yield { index, rows, ids: ids.slice(offset, offset + requestBatchSize) };
    }
  }
}

async function readBatches(batches, readBatch) {
  const workers = Array.from({length: maxConcurrentBatches}, async () => {
    for (const batch of batches) await readBatch(batch);
  });
  await Promise.all(workers);
}
function field(xml, name) {
  return xml?.match(new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</', 'i'))?.[1] || '';
}

function party(xml, name) {
  const section = xml?.match(new RegExp(
    '<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?' + name + '>', 'i',
  ))?.[1];
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const decode = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, key) => {
    if (key[0] !== '#') return entities[key] ?? match;
    const code = key[1].toLowerCase() === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
  return Object.fromEntries([
    ['nome', field(section, 'nome')],
    ['documentoFiscal', field(section, 'documentoFiscal')],
    ['tipoPessoa', field(section, 'tipoPessoa')],
    ['nomeISPB', field(section, 'nomeISPB')],
    ['ispb', field(section, 'ISPB')],
    ['numeroAgencia', field(section, 'numeroAgencia') || field(section, 'codigoAgencia')],
    ['tipoConta', field(section, 'tipoConta')],
    ['numeroConta', field(section, 'numeroConta')],
  ].filter(([, value]) => value).map(([key, value]) => [key, decode(value)]));
}

function collect(groups, source) {
  if (!source.RequestId) return;
  const row = groups.get(source.RequestId) || {
    requestId: source.RequestId, first: Infinity, last: -Infinity, steps: [],
  };
  groups.set(source.RequestId, row);
  const observed = Date.parse(source['@timestamp']);
  row.first = Math.min(row.first, observed);
  row.last = Math.max(row.last, observed);
  if (source.EventId?.Id === 1 || source.EventId?.Id === 3) {
    row.requestAt = Math.min(row.requestAt ?? Infinity, observed);
  }
  const type = source.messageTemplate === 'RequestBody: {Body}' ? 'request' :
    source.messageTemplate === 'ResponseBody: {Body}' ? 'response' : undefined;
  if (type) {
    const timestamp = Date.parse(source['@timestamp']);
    const timestampKey = type + 'LoggedAt';
    if (timestamp >= (row[timestampKey] ?? -Infinity)) {
      row[type] = typeof source.Body === 'string' ? source.Body : '';
      row[timestampKey] = timestamp;
    }
  }
}

export function elasticClient({base, credentials, signal, fetcher = fetch}) {
  return async (path, body, method = 'POST') => {
    const response = await fetcher(base.replace(/\/$/, '') + path, {
      method,
      headers: {
        authorization: 'Basic ' + Buffer.from(credentials).toString('base64'),
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: method === 'DELETE' ? AbortSignal.timeout(3000) : AbortSignal.any([signal, AbortSignal.timeout(45000)]),
    });
    if (!response.ok) throw Error('Elasticsearch HTTP ' + response.status);
    return response.json();
  };
}

function hideAuthenticationKey(body, endpoint) {
  if (body === undefined || !/\/apicontrolecanais\/v1\/autenticar\/?(?:[?#]|$)/i.test(endpoint ?? '')) return body;
  try {
    return JSON.stringify(JSON.parse(body,(key,value) => key.toLowerCase() === 'chave' ? '[Oculto]' : value));
  } catch {
    return '[Oculto]';
  }
}

export async function readHttpClientLogs({start, end, event, ...connection}) {
  const elastic = elasticClient(connection);
  const calls = [];
  let page = await elastic('/' + event.indexPattern + '/_search?scroll=2m', {
    size: 500, sort: ['_doc'], timeout: '20s',
    _source: ['@timestamp', 'Uri', 'RequestPath', 'ElapsedMilliseconds', 'RequestMethod', 'HttpMethod', 'StatusCode',
      'Context.Request.Method', 'Context.Response.StatusCode',
      'Context.Request.Scheme', 'Context.Request.Host', 'Context.Request.Path', 'Context.Request.QueryString',
      'Context.Request.BodyString', 'Context.Request.Body', 'Context.Response.BodyString', 'Context.Response.Body',
      'Context.Response.ElapsedMilliseconds'],
    query: { bool: { filter: [
      { range: { '@timestamp': { gte: start, lt: end } } },
      { term: { 'RequestId.keyword': event.requestId } },
      { prefix: { 'messageTemplate.keyword': 'HTTP Client' } },
    ] } },
  });
  const body = value => typeof value?.BodyString === 'string' ? value.BodyString :
    value?.Body == null ? undefined : typeof value.Body === 'string' ? value.Body : JSON.stringify(value.Body);
  try {
    while (true) {
      if (page.timed_out || page._shards?.failed) throw Error('Logs HTTP indisponíveis');
      if (!page.hits.hits.length) break;
      for (const {_source: source} of page.hits.hits) {
        const request = source.Context?.Request;
        const response = source.Context?.Response;
        const url = source.Uri || (request?.Scheme && request.Host
          ? request.Scheme + '://' + request.Host + (request.Path ?? '') + (request.QueryString ?? '')
          : source.RequestPath);
        const responded = Date.parse(source['@timestamp']);
        const elapsed = Number(response?.ElapsedMilliseconds ?? source.ElapsedMilliseconds);
        const requested = Number.isFinite(elapsed) && elapsed >= 0 ? responded - elapsed : responded;
        const status = response?.StatusCode ?? source.StatusCode;
        calls.push({ url, requested, responded, method: request?.Method ?? source.RequestMethod ?? source.HttpMethod,
          ...(Number.isInteger(status) && {status}),
          ...(Number.isFinite(elapsed) && elapsed >= 0 && {durationMs:elapsed}),
          request: hideAuthenticationKey(body(request),url), response: body(response) });
      }
      if (page.hits.hits.length < 500) break;
      const next = await elastic('/_search/scroll', { scroll: '2m', scroll_id: page._scroll_id });
      page = next;
    }
  } finally {
    if (page._scroll_id) await elastic('/_search/scroll', { scroll_id: [page._scroll_id] }, 'DELETE').catch(() => {});
  }
  return calls.sort((a, b) => a.requested - b.requested || a.responded - b.responded);
}

export async function queryPix({start, end, base, credentials, timeZone = 'America/Sao_Paulo', signal = new AbortController().signal, maxDocuments = Infinity, fetcher = fetch, onProgress = () => {}, stageCache}) {
  const issues = new Set();
  let reads = 0;
  let examined = 0;
  let completed = 0;
  let activity = 'Consultando logs no Elasticsearch';
  function setActivity(label) {
    activity = label;
    onProgress(completed, activity);
  }
  function finishStep(result) {
    onProgress(++completed, activity);
    return result;
  }
  const range = { range: { '@timestamp': { gte: start, lt: end } } };
  const request = elasticClient({base, credentials, signal, fetcher});
  async function elastic(path, body, method = 'POST') {
    const data = await request(path, body, method);
    if (method !== 'DELETE' && (data.timed_out || data._shards?.failed)) issues.add('fonte-parcial');
    return data;
  }

  async function scroll(index, filters, fields, consume, limit = maxDocuments, timeRange = range, summary) {
    const pageSize = fields.includes('Body') ? 2500 : 5000;
    let page = await elastic('/' + index + '/_search?scroll=2m&allow_no_indices=false', {
      size: Math.min(pageSize, limit, maxDocuments - examined), sort: ['_doc'], track_total_hits: true, timeout: '20s', _source: fields,
      query: { bool: { filter: [timeRange, ...filters] } },
      ...summary?.search,
    });
    const total = page.hits.total.value;
    let count = 0;
    try {
      if (summary && !summary.accept(page)) return null;
      while (page.hits.hits.length) {
        const remaining = Math.min(maxDocuments - examined, limit - count);
        const hits = page.hits.hits.slice(0, Math.max(0, remaining));
        for (const { _source: source, _index: concreteIndex } of hits) consume(source, concreteIndex);
        count += hits.length;
        examined += hits.length;
        if (count >= total) break;
        if (hits.length < page.hits.hits.length || (examined >= maxDocuments && count < total)) {
          issues.add('limite-de-processamento');
          break;
        }
        page = await elastic('/_search/scroll', { scroll: '2m', scroll_id: page._scroll_id });
      }
    } finally {
      if (page._scroll_id) await elastic('/_search/scroll', { scroll_id: [page._scroll_id] }, 'DELETE').catch(() => {});
    }
    if (count !== total && !issues.has('limite-de-processamento')) issues.add('fonte-parcial');
    return count;
  }

  function field(xml, name) {
    return xml?.match(new RegExp('<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>\\s*([^<]*?)\\s*</', 'i'))?.[1] || '';
  }

  function party(xml, name) {
    const section = xml?.match(new RegExp(
      '<(?:[\\w.-]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?' + name + '>', 'i',
    ))?.[1];
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const decode = value => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, key) => {
      if (key[0] !== '#') return entities[key] ?? match;
      const code = key[1].toLowerCase() === 'x' ? Number.parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    });
    return Object.fromEntries([
      ['nome', field(section, 'nome')],
      ['documentoFiscal', field(section, 'documentoFiscal')],
      ['tipoPessoa', field(section, 'tipoPessoa')],
      ['nomeISPB', field(section, 'nomeISPB')],
      ['ispb', field(section, 'ISPB')],
      ['numeroAgencia', field(section, 'numeroAgencia') || field(section, 'codigoAgencia')],
      ['tipoConta', field(section, 'tipoConta')],
      ['numeroConta', field(section, 'numeroConta')],
    ].filter(([, value]) => value).map(([key, value]) => [key, decode(value)]));
  }

  function collect(groups, source, concreteIndex, allowQrRequestTemplate) {
    if (!source.RequestId) return;
    const row = groups.get(source.RequestId) || {
      requestId: source.RequestId, first: Infinity, last: -Infinity, indices: new Set(),
    };
    groups.set(source.RequestId, row);
    if (concreteIndex) row.indices.add(concreteIndex);
    const isRequest = source.messageTemplate === 'RequestBody: {Body}' ||
      (allowQrRequestTemplate && source.messageTemplate === 'RequestBody: {Body}{Status}');
    const type = isRequest ? 'request' :
      source.messageTemplate === 'ResponseBody: {Body}' ? 'response' : undefined;
    if (type) {
      const timestamp = Date.parse(source['@timestamp']);
      const timestampKey = type + 'LoggedAt';
      if (timestamp >= (row[timestampKey] ?? -Infinity)) {
        row[type] = typeof source.Body === 'string' ? source.Body : '';
        row[timestampKey] = timestamp;
      }
    }
  }

  async function read(...args) {
    if (examined >= maxDocuments) {
      issues.add('limite-de-processamento');
      return 0;
    }
    try {
      const count = await scroll(...args);
      reads++;
      return count;
    } catch (error) {
      if (signal.aborted) throw error;
      issues.add('fonte-parcial');
      return 0;
    }
  }

  async function readStage(stage) {
    const [index, path] = stage;
    const rows = new Map();
    // A consulta de situação da JD pode ser correlacionada pela URI mesmo sem log de corpo.
    const eventIds = stage === stages[2] ? [1, 2, 3, 4] : [3, 4];
    const filters = [
      { term: { 'RequestPath.keyword': path } },
      { terms: { 'EventId.Id': eventIds } },
    ];
    const fields = ['@timestamp', 'RequestId', 'EventId', 'messageTemplate', 'Body'];
    const consume = (source, concreteIndex) => collect(rows, source, concreteIndex, stage === qrStage);
    const limit = Math.ceil(maxDocuments / 8);
    const from = Date.parse(start), to = Date.parse(end);
    const bucketEnd = time => (Math.floor(time / stageIntervalMs) + 1) * stageIntervalMs;
    const keyFor = time => path + '/' + time;
    let hasOverlap = false;
    if (stageCache && to - from <= 4 * 60 * 60_000) {
      for (let time = bucketEnd(from) - stageIntervalMs; time < to; time += stageIntervalMs) {
        if (stageCache.get(keyFor(time))) hasOverlap = true;
      }
    }
    if (!hasOverlap) {
      const buckets = new Map();
      const cacheable = stageCache && to - from <= 4 * 60 * 60_000;
      await read(index, filters, fields, (source, concreteIndex) => {
        consume(source, concreteIndex);
        if (!cacheable) return;
        const time = bucketEnd(Date.parse(source['@timestamp'])) - stageIntervalMs;
        if (!buckets.has(time)) buckets.set(time, []);
        buckets.get(time).push([source, concreteIndex]);
      }, limit);
      if (cacheable && !issues.size) {
        for (let time = bucketEnd(from - 1); time + stageIntervalMs <= Math.min(to, Date.now() - 300_000); time += stageIntervalMs) {
          stageCache.set(keyFor(time), buckets.get(time) ?? []);
        }
      }
      return rows;
    }

    let remaining = limit;
    for (let time = from; time < to;) {
      const boundary = bucketEnd(time);
      const until = Math.min(to, boundary);
      const cached = stageCache.get(keyFor(boundary - stageIntervalMs));
      if (remaining <= 0 || examined >= maxDocuments) {
        issues.add('limite-de-processamento');
        break;
      }
      if (cached) {
        reads++;
        for (const [source, concreteIndex] of cached) {
          const observed = Date.parse(source['@timestamp']);
          if (observed < time || observed >= until) continue;
          if (remaining <= 0 || examined >= maxDocuments) {
            issues.add('limite-de-processamento');
            break;
          }
          consume(source, concreteIndex);
          examined++;
          remaining--;
        }
      } else {
        const hits = [];
        remaining -= await read(index, filters, fields, (source, concreteIndex) => {
          consume(source, concreteIndex);
          hits.push([source, concreteIndex]);
        }, remaining, {range:{'@timestamp':{gte:new Date(time).toISOString(), lt:new Date(until).toISOString()}}});
        if (time === boundary - stageIntervalMs && until === boundary && until <= Date.now() - 300_000 && !issues.size) {
          stageCache.set(keyFor(time), hits);
        }
      }
      time = until;
    }
    return rows;
  }

  setActivity(activity);
  const groups = await Promise.all(stages.map(stage => readStage(stage).then(finishStep)));

  const E2E = 'identificadorUnicoTransacao';
  const JD = 'identificadorRequisicaoJDPI';
  const CLIENT = 'identificadorRequisicaoSistemaCliente';
  const AUTH = 'identificadorUnicoTransacaoAutorizador';
  const code = row => field(row.response, 'codigo');
  const status = row => field(row.response, 'situacaoRequisicao');
  const intermediate = row => field(row.response, 'situacaoIntermediarioProcessamento');
  const jdSuccess = row => status(row) === 'DEBITO_EFETIVADO_SUCESSO' &&
    intermediate(row) === 'DEBITO_PROCESSADO_SUCESSO';
  const e2eGroups = new Map();
  const byJd = new Map();
  const byClient = new Map();
  const byAuthorizer = new Map();
  const ambiguous = new Set();

  function register(map, key, id) {
    if (!key) return;
    if (!map.has(key)) map.set(key, id);
    else if (map.get(key) !== id) map.set(key, null);
  }

  function order(row) {
    const id = field(row.response, E2E) || field(row.request, E2E);
    if (!id) return;
    const journey = e2eGroups.get(id) || [[], [], [], [], []];
    e2eGroups.set(id, journey);
    journey[1].push(row);
    register(byJd, field(row.response, JD), id);
    register(byAuthorizer, field(row.response, AUTH), id);
    register(byClient, field(row.response, CLIENT) || field(row.request, CLIENT), id);
  }

  for (const row of groups[1].values()) {
    order(row);
  }

  function attach(stage, row, candidates, direct) {
    const found = new Set(candidates.filter(Boolean));
    if (found.size > 1 || candidates.includes(null)) {
      for (const id of found) ambiguous.add(id);
      return;
    }
    const id = direct || [...found][0];
    if (id) e2eGroups.get(id)?.[stage].push(row);
  }

  for (const row of groups[0].values()) attach(0, row, [], field(row.response, E2E));
  const missingFirstStage = new Set([...e2eGroups].filter(([, [queries]]) => !queries.length).map(([id]) => id));
  const statusWithoutJd = [...groups[2].values()].filter(row =>
    !field(row.response, 'identificadorRequisicaoConsultada') && !field(row.request, JD));
  const pendingStatus = new Map(statusWithoutJd.map(row => [row.requestId, row]));
  const statusBatches = requestBatches([[stages[2][0], pendingStatus]]);
  setActivity('Buscando registros complementares no Elasticsearch');
  const [qrRows] = await Promise.all([
    (missingFirstStage.size ? readStage(qrStage) : Promise.resolve(new Map())).then(finishStep),
    readBatches(statusBatches, ({index, ids}) => read(index, [
      { terms: { 'RequestId.keyword': ids } },
      { exists: { field: 'Uri' } },
    ], ['RequestId', 'Uri'], source => {
      const id = source.Uri?.match(/\/jdpi\/spi\/api\/v2\/op\/([^/?#]+)/i)?.[1];
      if (id && byJd.has(id)) pendingStatus.get(source.RequestId).outboundJd = id;
    })).then(finishStep),
  ]);
  for (const row of qrRows.values()) {
    const id = field(row.response, 'endToEndId');
    if (!missingFirstStage.has(id)) continue;
    row.source = qrStage;
    row.link = 'endToEndId';
    attach(0, row, [], id);
  }
  const statusJd = row => field(row.response, 'identificadorRequisicaoConsultada') ||
    field(row.request, JD) || row.outboundJd;
  for (const row of groups[2].values()) {
    const jd = statusJd(row);
    const id = field(row.response, E2E);
    attach(2, row, [byJd.get(jd), id], undefined);
    row.link = byJd.has(jd) ? 'identificadorRequisicaoJDPI' : E2E;
  }
  for (const row of groups[3].values()) {
    const client = field(row.request, CLIENT);
    const id = field(row.response, E2E);
    attach(3, row, [byJd.get(client), byClient.get(client), id], undefined);
    row.link = byJd.has(client) ? JD : byClient.has(client) ? CLIENT : E2E;
  }
  for (const row of groups[4].values()) {
    const jd = field(row.request, JD);
    const client = field(row.request, CLIENT);
    attach(4, row, [byJd.get(jd), byClient.get(client), field(row.request, 'identificadorUnicoTransacaoOriginal'), byAuthorizer.get(field(row.response, AUTH))], undefined);
    row.link = byJd.has(jd) ? JD : byClient.has(client) ? CLIENT : 'identificadorUnicoTransacaoOriginal';
  }

  const indexes = new Map();
  for (const journey of e2eGroups.values()) {
    for (const [stage, rows] of journey.entries()) {
      for (const row of rows) {
        const [index] = row.source ?? stages[stage];
        if (!indexes.has(index)) indexes.set(index, new Map());
        indexes.get(index).set(row.requestId, row);
      }
    }
  }
  const metadataBatches = [...requestBatches(indexes)];
  let metadataCompleted = 0;
  setActivity('Consultando os logs das etapas por Request ID');
  const timestamp = {'field':'@timestamp'};
  const evidence = {bool:{minimum_should_match:1,should:[
    {terms:{'level.keyword':['Warning','Error','Fatal']}},
    {terms:{'messageTemplate.keyword':['{HttpResponseLog:l}','{HttpRequestLog:l}','{HttpLog:l}','Duration: {Duration}ms']}},
    {prefix:{'messageTemplate.keyword':'Request finished {Protocol}'}},
    {bool:{filter:[
      {prefix:{'messageTemplate.keyword':'HTTP Client'}},
      {range:{StatusCode:{gte:400}}},
    ]}},
    {exists:{field:'TraceId'}},
    {exists:{field:'traceparent'}},
  ]}};
  await readBatches(metadataBatches.values(), async ({index, rows, ids}) => {
    const idsFilter = {terms:{'RequestId.keyword':ids}};
    const summary = {
      search: {
        // As agregações veem a jornada inteira. Só os documentos de evidência são transferidos.
        post_filter:evidence,
        aggs:{requests:{terms:{field:'RequestId.keyword',size:ids.length},aggs:{
          first:{min:timestamp},
          last:{max:timestamp},
          inbound:{filter:{terms:{'EventId.Id':[1,3]}},aggs:{first:{min:timestamp}}},
          response:{filter:{term:{'EventId.Id':4}},aggs:{last:{max:timestamp}}},
          indexes:{terms:{field:'_index',size:100}},
          evidence:{filter:evidence},
        }}},
      },
      accept(data) {
        const buckets = data.aggregations?.requests;
        if (data.timed_out || data._shards?.failed || buckets?.sum_other_doc_count !== 0 ||
            buckets.buckets.some(bucket => bucket.indexes.sum_other_doc_count)) return false;
        const docs = buckets.buckets.reduce((count,bucket) => count + bucket.doc_count,0);
        if (examined + docs > maxDocuments) return false;
        for (const bucket of buckets.buckets) {
          const row = rows.get(bucket.key);
          row.first = bucket.first.value;
          row.last = bucket.last.value;
          row.requestAt = bucket.inbound.first.value ?? undefined;
          row.responseAt = bucket.response.last.value ?? undefined;
          for (const item of bucket.indexes.buckets) row.indices.add(item.key);
        }
        examined += buckets.buckets.reduce((total,bucket) => total + bucket.doc_count - bucket.evidence.doc_count,0);
        this.accepted = true;
        return true;
      },
    };
    const fields = ['@timestamp', 'RequestId', 'EventId', 'StatusCode', 'Method', 'messageTemplate',
      'ElapsedMilliseconds', 'Duration', 'level', 'ExceptionDetail.Type', 'TraceId', 'traceparent'];
    const consume = (source, concreteIndex) => {
      const row = rows.get(source.RequestId);
      if (concreteIndex) row.indices.add(concreteIndex);
      const time = Date.parse(source['@timestamp']);
      row.first = Math.min(row.first, time);
      if (source.EventId?.Id === 1 || source.EventId?.Id === 3) row.requestAt = Math.min(row.requestAt ?? Infinity, time);
      row.last = Math.max(row.last, time);
      if (source.EventId?.Id === 4) row.responseAt = Math.max(row.responseAt ?? -Infinity, time);
      const template = source.messageTemplate ?? '';
      const inboundResponse = template === '{HttpResponseLog:l}' || template.startsWith('Request finished {Protocol}');
      if (inboundResponse && Number.isInteger(source.StatusCode) && time >= (row.httpAt ?? -Infinity)) {
        row.httpStatus = source.StatusCode;
        row.httpAt = time;
      }
      if (template.startsWith('HTTP Client') && Number.isInteger(source.StatusCode) && source.StatusCode >= 400) {
        row.outboundErrors = (row.outboundErrors ?? 0) + 1;
      }
      if ((inboundResponse || template === '{HttpRequestLog:l}' || template === '{HttpLog:l}') &&
          /^[A-Z]{3,10}$/.test(source.Method ?? '')) row.method = source.Method;
      const duration = template === 'Duration: {Duration}ms' ? source.Duration :
        template.startsWith('Request finished {Protocol}') ? source.ElapsedMilliseconds : undefined;
      if (Number.isFinite(duration) && duration >= 0) row.loggedDurationMs = duration;
      const trace = source.TraceId || /^\w{2}-([a-f\d]{32})-/i.exec(source.traceparent ?? '')?.[1];
      if (!row.traceId && /^[a-f\d]{32}$/i.test(trace ?? '')) row.traceId = trace;
      if (source.level === 'Warning' || source.level === 'Error' || source.level === 'Fatal') {
        const diagnostic = row.diagnostic ??= {warnings:0, errors:0};
        if (source.level === 'Warning') diagnostic.warnings++;
        else diagnostic.errors++;
        const exception = source.ExceptionDetail?.Type;
        if (exception && /^[\w.+]{1,120}$/.test(exception)) diagnostic.exception = exception;
      }
    };
    let count = null;
    if (examined < maxDocuments) {
      try {
        count = await scroll(index,[idsFilter],fields,consume,maxDocuments,range,summary);
      } catch (error) {
        if (signal.aborted) throw error;
        // Só repita a leitura se a consulta compacta ainda não tiver alterado os registros.
        if (summary.accepted) {
          issues.add('fonte-parcial');
          count = 0;
        }
      }
    }
    if (count === null) await read(index,[idsFilter],fields,consume);
    else reads++;
    onProgress(completed + ++metadataCompleted / metadataBatches.length, activity);
  });
  finishStep();

  // Procure cabeçalhos imediatamente anteriores somente para definir a inclusão da ordem.
  const orderRows = [...e2eGroups.values()].flatMap(journey => journey[1]);
  const initial = Date.parse(start);
  const nearStart = new Map(orderRows.filter(row => row.first < initial + 300_000).map(row => [row.requestId,row]));
  const nearIds = [...nearStart.keys()];
  setActivity('Verificando o início das ordens de pagamento');
  for (let position = 0; position < nearIds.length; position += 3000) {
    await read(stages[1][0], [
      { terms: { 'RequestId.keyword': nearIds.slice(position, position + 3000) } },
      { term: { 'EventId.Id': 1 } },
    ], ['@timestamp','RequestId'], source => {
      const row = nearStart.get(source.RequestId);
      row.requestAt = Math.min(row.requestAt ?? Infinity, Date.parse(source['@timestamp']));
    }, maxDocuments, { range: { '@timestamp': { gte: new Date(initial - 300_000).toISOString(), lt: start } } });
  }

  finishStep();
  setActivity('Processando e correlacionando as transações');
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone });
  const knownStatus = value => /^[A-Z][A-Z0-9_]{0,80}$/.test(value) ? value : '';
  const labels = [E2E, E2E, JD, CLIENT, AUTH];
  const counts = { matched: Array(5).fill(0), complete: 0, debitConfirmed: 0, ambiguous: ambiguous.size };
  const records = [];
  const payloads = Object.create(null);

  for (const [id, journey] of e2eGroups) {

    const [queries, orders, jdChecks, authChecks, debits] = journey;
    // A seleção usa o primeiro log de requisição da solicitação de pagamento.
    const initiated = Math.min(...orders.map(row => row.requestAt ?? row.first));
    if (!(initiated >= Date.parse(start) && initiated < Date.parse(end))) continue;
    for (const [stage, rows] of journey.entries()) {
      rows.sort((a, b) => a.first - b.first);
      counts.matched[stage] += Number(rows.length > 0);
    }
    const order = orders.find(row => code(row) === '0') || orders[0];
    const auth = field(order.response, AUTH);
    const jd = field(order.response, JD);
    const client = field(order.response, CLIENT) || field(order.request, CLIENT);
    const finalDebit = auth && debits.find(row => code(row) === '0' && field(row.response, AUTH) === auth);
    const authCheck = finalDebit && authChecks.find(row => status(row) === 'REQUISICAO_ACEITA' && (row.responseAt ?? row.last) <= finalDebit.first);
    const jdCheck = authCheck && jdChecks.find(row => jdSuccess(row) && (row.responseAt ?? row.last) <= authCheck.first &&
      statusJd(row) === jd && Boolean(jd));
    const complete = !ambiguous.has(id) && jdCheck && (order.responseAt ?? order.last) <= jdCheck.first &&
      queries.some(row => code(row) === '0' && (row.responseAt ?? row.last) <= order.first);
    counts.complete += Number(Boolean(complete));
    counts.debitConfirmed += Number(Boolean(finalDebit));
    const payerDetails = party(order.request, 'dadosPagador');
    const recipientDetails = party(order.request, 'dadosRecebedor');
    const value = field(order.request, 'valor').replace(',', '.');
    const amount = value && Number.isFinite(Number(value)) ? Number(value) : null;
    const requests = journey.flat().filter(row => Number.isFinite(row.first));
    const first = Math.min(...requests.map(row => row.first));
    const last = Math.max(...requests.map(row => row.last));
    const events = journey.flatMap((rows, stage) => rows.filter(row => Number.isFinite(row.first)).map((row, position) => {
      const [indexPattern, service] = row.source ?? stages[stage];
      if (row.request !== undefined || row.response !== undefined) {
        payloads[service + '#' + row.requestId] = { request: row.request, response: row.response };
      }
      const result = [knownStatus(intermediate(row)), knownStatus(status(row))].filter(Boolean).join(' · ') ||
        (code(row) === '0' ? 'Resposta com código 0' : row.response ? 'Resposta sem confirmação' : 'Resposta ausente');
      return {
        requestId: row.requestId,
        service, result, startedAt: new Date(row.first).toISOString(), startMs: row.first - first, durationMs: row.last - row.first,
        attempt: position + 1, stage: stage + 1,
        indices: [...row.indices].sort(), indexPattern,
        method: row.method, httpStatus: row.httpStatus, loggedDurationMs: row.loggedDurationMs,
        outboundErrors: row.outboundErrors,
        responseRecorded: row.response !== undefined || row.responseAt !== undefined || row.httpStatus !== undefined,
        traceId: row.traceId, diagnostic: row.diagnostic,
        correlation: { kind: 'Confirmada', evidence: 'Vínculo por ' + (row.link || labels[stage]) },
      };
    })).sort((a, b) => a.startMs - b.startMs);
    records.push({
      id, date: date.format(initiated), initiatedAt: new Date(initiated).toISOString(), amount,
      initiationType: field(order.request, 'tipoIniciacaoPagamento') || orders.map(row => field(row.request, 'tipoIniciacaoPagamento')).find(Boolean),
      payer: payerDetails.nome || 'Indisponível', recipient: recipientDetails.nome || 'Indisponível',
      payerDetails, recipientDetails,
      // O autorizador só efetiva o débito após a liquidação.
      status: finalDebit ? 'Liquidada' : 'Desconhecida', complete: Boolean(complete),
      identifiers: {
        [E2E]: id,
        ...(jd && { [JD]: jd }),
        ...(client && { [CLIENT]: client }),
        ...(auth && { [AUTH]: auth }),
      },
      startedAt: new Date(first).toISOString(),
      finishedAt: new Date(last).toISOString(),
      events,
    });
  }
  if (!reads) throw Error('Fonte indisponível');
  finishStep();
  return {records, counts, payloads, issues: [...issues]};
}
