const statuses = ['Débito confirmado', 'Liquidada', 'Rejeitada', 'Aguardando confirmação', 'Desconhecida', 'Não mapeado'];
const iso = value => new Date(value).toISOString();

export function confirmationWindow(end, observedAt = null) {
  const cutoff = Date.parse(end);
  const grace = 120_000;
  const until = observedAt === null ? cutoff : Math.min(observedAt,cutoff + grace);
  const open = observedAt !== null && observedAt < cutoff + grace;
  return {end:iso(until),open,awaits: started => open && started >= cutoff-grace && started < cutoff};
}

export function periodFrom(params) {
  const start = params.get('de');
  const end = params.get('ate');
  const instant = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/;
  const calendarDate = value => {
    const date = new Date(value.slice(0,10) + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value.slice(0,10);
  };
  if (!instant.test(start ?? '') || !instant.test(end ?? '') || !calendarDate(start) || !calendarDate(end) ||
      !Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(start) >= Date.parse(end)) return null;
  return { start: iso(start), end: iso(end) };
}

export const outcome = row => statuses.includes(row.status) ? row.status : 'Não mapeado';
const unknownOutcome = row => ['Desconhecida','Não mapeado'].includes(outcome(row));
export function barWindows(start, end, preferredStep) {
  const duration = end - start;
  const preferredCount = Math.ceil(duration / preferredStep);
  const count = Math.min(duration, Math.max(6, preferredCount));
  const boundary = index => start + (count > preferredCount
    ? Math.floor(index * duration / count)
    : Math.min(duration, index * preferredStep));
  return Array.from({length:count}, (_, index) => ({
    start:iso(boundary(index)), end:iso(boundary(index + 1)),
  }));
}

export function previousPeriod({start, end}) {
  return {start: iso(2 * Date.parse(start) - Date.parse(end)), end: start};
}

function percentile95(durations) {
  if (!durations.length) return null;
  durations.sort((a,b) => a-b);
  return durations[Math.ceil(durations.length * .95) - 1];
}
const confirmedDebit = status => status === 'Liquidada' || status === 'Débito confirmado';
const initiationType = row => {
  const type = row.initiationType?.trim().toUpperCase();
  if (!type) return 'UNKNOWN';
  return ['CHAVE', 'QRCODE_ESTATICO', 'QRCODE_DINAMICO', 'MANUAL'].includes(type) ? type : 'OTHER';
};

export function summarize(records, period, issues, coverage) {
  const totals = Object.fromEntries(statuses.map(status => [status, 0]));
  const start = Date.parse(period.start), end = Date.parse(period.end);
  const minutes = 60_000, hours = 60 * minutes, days = 24 * hours;
  const duration = end - start;
  const unit = duration <= 2 * hours ? minutes : duration <= 3 * days ? hours : days;
  const granularity = Math.max(1, Math.ceil(duration / unit / 32));
  const step = granularity * unit;
  const initiationStep = duration <= 2 * hours ? 5 * minutes :
    duration <= 3 * days ? Math.ceil(duration / hours / 24) * hours : Math.ceil(duration / days / 30) * days;
  const initiationSeries = barWindows(start,end,initiationStep).map(window => ({
    ...window,
    total: 0,
    segments: {},
  }));
  const initiationEnds = initiationSeries.map(bucket => Date.parse(bucket.end));
  const trusted = !issues.length && coverage;
  const series = Array.from({ length: Math.ceil(duration / step) }, (_, index) => {
    const from = start + index * step;
    const to = Math.min(end, from + step);
    const covered = trusted && from >= Date.parse(coverage.start) && to <= Date.parse(coverage.end);
    return { start: iso(from), end: iso(to), total: covered ? 0 : null, settled: covered ? 0 : null };
  });
  const comparisonBuckets = series.map(() => ({cents:0, missing:0, durations:[]}));
  const durations = [];
  const months = new Map();
  const stages = Array(5).fill(0);
  let first = Infinity, last = -Infinity, debitCents = 0, confirmedWithoutValue = 0, complete = 0;
  let settledCents = 0, settledWithoutValue = 0;
  for (const row of records) {
    const status = outcome(row);
    const timestamp = Date.parse(row.initiatedAt);
    first = Math.min(first, timestamp);
    last = Math.max(last, timestamp);
    totals[status]++;
    const month = row.date?.slice(0,7) ?? row.initiatedAt.slice(0,7);
    const monthly = months.get(month) ?? {month, total:0, debit:0, debitCents:0, settled:0, settledCents:0, unknown:0};
    if (!months.has(month)) months.set(month,monthly);
    monthly.total++;
    monthly.unknown += Number(status === 'Desconhecida' || status === 'Não mapeado');
    for (const stage of new Set(row.events.map(event=>event.stage))) {
      if (Number.isInteger(stage) && stage >= 1 && stage <= 5) stages[stage-1]++;
    }
    complete += Number(row.complete);
    const settled = status === 'Liquidada';
    const initiationBucket = timestamp >= start
      ? initiationSeries[initiationEnds.findIndex(boundary => timestamp < boundary)] : undefined;
    if (initiationBucket) {
      const type = initiationType(row);
      const segment = initiationBucket.segments[type] ??= {count: 0, settled: 0, settledCents: 0};
      initiationBucket.total++;
      segment.count++;
      if (settled) {
        segment.settled++;
        if (row.amount != null) segment.settledCents += Math.round(row.amount * 100);
      }
    }
    if (settled) {
      monthly.settled++;
      if (row.amount == null) settledWithoutValue++;
      else {
        const cents = Math.round(row.amount * 100);
        monthly.settledCents += cents;
        settledCents += cents;
      }
    }
    const debit = confirmedDebit(status);
    if (debit) {
      monthly.debit++;
      if (row.amount == null) confirmedWithoutValue++;
      else {
        const cents = Math.round(row.amount * 100);
        monthly.debitCents += cents;
        debitCents += cents;
      }
    }
    const index = Math.floor((timestamp - start) / step);
    const bucket = series[index];
    bucket.total = (bucket.total ?? 0) + 1;
    if (settled || bucket.settled !== null) bucket.settled = (bucket.settled ?? 0) + Number(settled);
    const metrics = comparisonBuckets[index];
    if (settled) {
      if (row.amount == null) metrics.missing++;
      else metrics.cents += Math.round(row.amount * 100);
    }
    const elapsed = Date.parse(row.finishedAt) - Date.parse(row.startedAt);
    if (row.complete && Number.isFinite(elapsed) && elapsed >= 0) {
      metrics.durations.push(elapsed);
      durations.push(elapsed);
    }
  }
  const covered = trusted && start >= Date.parse(coverage.start) && end <= Date.parse(coverage.end);
  function metrics(total, settled, cents, missing, times) {
    return {
      payments: total,
      value: total === null || missing ? null : cents / 100,
      rate: total ? (settled ?? 0) / total : null,
      p95: percentile95(times),
    };
  }
  return {
    ...period, total: records.length, totals, complete, debitValue: debitCents / 100,
    debitConfirmed: totals['Liquidada'] + totals['Débito confirmado'], confirmedWithoutValue,
    settledValue: settledCents / 100, settledWithoutValue,
    first: records.length ? iso(first) : null, last: records.length ? iso(last) : null, issues,
    coverage: coverage ? { ...coverage, state: covered ? 'complete' : 'partial' } : { state: 'unknown' },
    metrics: metrics(records.length || (covered ? 0 : null), totals['Liquidada'], settledCents, settledWithoutValue, durations),
    comparisonSeries: series.map(({start,end,total,settled},index) => {
      const {cents,missing,durations} = comparisonBuckets[index];
      return {start,end, ...metrics(total,settled,cents,missing,durations)};
    }),
    months: [...months.values()].sort((a,b)=>a.month.localeCompare(b.month))
      .map(({debitCents,settledCents,...row})=>({...row,debitValue:debitCents/100,settledValue:settledCents/100})),
    stages, series, initiationSeries, granularity, unit: unit === minutes ? 'minutos' : unit === hours ? 'horas' : 'dias',
  };
}

const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });

function recipientIspb(row) {
  const raw = String(row.recipientDetails?.ispb ?? '').trim();
  return /^\d{1,8}$/.test(raw) ? raw.padStart(8,'0') : 'UNKNOWN';
}

function lastRecordedStage(row) {
  let last;
  let end = -Infinity;
  for (const event of row.events) {
    const eventEnd = event.startMs + event.durationMs;
    if (eventEnd > end || (eventEnd === end && event.startMs > last?.startMs)) {
      last = event;
      end = eventEnd;
    }
  }
  if (!last?.stage) return 'NONE';
  if (last.stage === 1) return last.service.endsWith('/decodificarQRCode') ? 'QR' : 'KEY';
  return String(last.stage);
}

const evidenceChecks = {
  API_HTTP:event => event.httpStatus >= 400,
  OUTBOUND_HTTP:event => event.outboundErrors > 0,
  WARNING:event => event.diagnostic?.warnings > 0 || event.diagnostic?.errors > 0,
  NO_RESPONSE:event => event.responseRecorded === false,
};

const diagnosticStatuses = ['','Liquidada','Rejeitada','Desconhecida'];

export function transactionDiagnostics(records) {
  const grouped = new Map(diagnosticStatuses.map(status => [status, {
    status,total:0,blocks:{iniciacao:new Map(),ultimaEtapa:new Map(),ispbRecebedor:new Map(),evidencia:new Map()},
  }]));
  function add(map,key,label) {
    const entry = map.get(key) ?? {key,count:0};
    entry.count++;
    if (label && !entry.label) entry.label = label;
    map.set(key,entry);
  }
  for (const row of records) {
    const ispb = recipientIspb(row);
    const stage = lastRecordedStage(row);
    const initiation = initiationType(row);
    const evidence = Object.keys(evidenceChecks).filter(key => row.events.some(evidenceChecks[key]));
    const institution = ispb === 'UNKNOWN' ? 'Não identificada' : row.recipientDetails?.nomeISPB?.trim();
    for (const status of ['',outcome(row)]) {
      const group = grouped.get(status);
      if (!group) continue;
      group.total++;
      add(group.blocks.iniciacao,initiation);
      add(group.blocks.ultimaEtapa,stage);
      add(group.blocks.ispbRecebedor,ispb,institution);
      for (const key of evidence) add(group.blocks.evidencia,key);
    }
  }
  return [...grouped.values()].map(({status,total,blocks}) => ({
    status,total,
    blocks:Object.fromEntries(Object.entries(blocks).map(([key,items]) => {
      const sorted = [...items.values()].sort((a,b) => b.count - a.count || a.key.localeCompare(b.key));
      return [key,key === 'ispbRecebedor' ? sorted.slice(0,5) : sorted];
    })),
  }));
}

function institutionTotals({records, summary}) {
  const institutions = new Map();
  const start = Date.parse(summary.start);
  const step = Date.parse(summary.comparisonSeries[0].end) - start;
  for (const row of records) {
    if (row.status !== 'Liquidada') continue;
    const ispb = recipientIspb(row);
    if (ispb === 'UNKNOWN') continue;
    const party = row.recipientDetails;
    const institution = institutions.get(ispb) ?? {ispb,name:'',cents:0,known:0,missing:0,buckets:new Map()};
    institutions.set(ispb,institution);
    institution.name ||= party.nomeISPB?.trim() ?? '';
    const index = Math.floor((Date.parse(row.initiatedAt) - start) / step);
    const bucket = institution.buckets.get(index) ?? {cents:0,missing:0};
    institution.buckets.set(index,bucket);
    if (row.amount == null) {
      institution.missing++;
      bucket.missing++;
    } else {
      const cents = Math.round(row.amount * 100);
      institution.known++;
      institution.cents += cents;
      bucket.cents += cents;
    }
  }
  return institutions;
}

export function institutionRanking(current, previous) {
  const observed = current.institutionTotals ??= institutionTotals(current);
  const earlier = previous ? previous.institutionTotals ??= institutionTotals(previous) : null;
  const values = (summary, institution) => summary.comparisonSeries.map((row,index) => {
    const bucket = institution?.buckets.get(index);
    return {start:row.start,end:row.end,
      value: row.payments === null || bucket?.missing ? null : (bucket?.cents ?? 0) / 100};
  });
  const comparable = previous && current.summary.metrics.payments !== null && previous.summary.metrics.payments !== null &&
    !current.summary.issues.length && !previous.summary.issues.length &&
    current.summary.coverage.state !== 'partial' && previous.summary.coverage.state !== 'partial';
  return [...observed.values()].filter(item => item.known)
    .sort((a,b) => b.cents - a.cents || a.ispb.localeCompare(b.ispb)).slice(0,5)
    .map(institution => {
      const prior = earlier?.get(institution.ispb);
      return {
        ispb:institution.ispb,
        name:institution.name || 'ISPB ' + institution.ispb,
        value:institution.cents / 100,
        share:current.summary.settledValue > 0 ? institution.cents / 100 / current.summary.settledValue : null,
        previousValue:comparable && !institution.missing && !prior?.missing ? (prior?.cents ?? 0) / 100 : null,
        series:values(current.summary,institution),
        previousSeries:previous ? values(previous.summary,prior) : null,
      };
    });
}

const keys = new Set(['id','payer','recipient','initiatedAt','amount','status']);

export function listPage(records, params) {
  const size = [25,50,100].includes(Number(params.get('size'))) ? Number(params.get('size')) : 100;
  const page = Math.max(0, Math.min(1_000_000, Number.parseInt(params.get('page'),10) || 0));
  const search = (params.get('q') ?? '').trim().toUpperCase();
  const status = params.get('status');
  const journey = params.get('fluxo');
  const initiation = params.get('iniciacao');
  const stage = params.get('ultimaEtapa');
  const receiver = params.get('ispbRecebedor');
  const evidence = params.get('evidencia');
  const from = Date.parse(params.get('faixaDe'));
  const to = Date.parse(params.get('faixaAte'));
  const hasBucket = Number.isFinite(from) && Number.isFinite(to) && from < to;
  const key = keys.has(params.get('sort')) ? params.get('sort') : 'initiatedAt';
  const direction = params.get('direction') === 'desc' ? -1 : 1;
  const data = records.filter(row =>
    (!initiation || initiationType(row) === initiation) &&
    (!stage || lastRecordedStage(row) === stage) &&
    (!receiver || recipientIspb(row) === receiver) &&
    (!evidence || (Object.hasOwn(evidenceChecks,evidence) && row.events.some(evidenceChecks[evidence]))) &&
    (!hasBucket || (Date.parse(row.initiatedAt) >= from && Date.parse(row.initiatedAt) < to)) &&
    (!status || (status === 'sem-resultado' ? unknownOutcome(row) :
      status === 'Débito confirmado' ? confirmedDebit(outcome(row)) : outcome(row) === status)) &&
    (!params.get('entidade') || row.payer === params.get('entidade')) &&
    (!params.get('recebedor') || row.recipient === params.get('recebedor')) &&
    (!params.get('data') || row.date === params.get('data')) &&
    (!params.get('mes') || row.date.startsWith(params.get('mes'))) &&
    (!journey || row.complete === (journey === 'complete')) &&
    (!search || row.id.toUpperCase().includes(search) ||
      Object.values(row.identifiers).some(id => id.toUpperCase().includes(search)) ||
      row.events.some(event => event.requestId.toUpperCase().includes(search))));
  data.sort((a, b) => {
    const left = a[key], right = b[key];
    if (left == null && right != null) return 1;
    if (right == null && left != null) return -1;
    const comparison = typeof left === 'number' && typeof right === 'number' ? left-right :
      collator.compare(String(left ?? ''), String(right ?? ''));
    return direction * comparison || (a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
  });
  const current = Math.min(page, Math.max(0, Math.ceil(data.length / size)-1));
  return {total:data.length,page:current,size, rows:data.slice(current * size, (current+1)*size)
    .map(({id, date, initiatedAt, payer, recipient, status, amount, complete}) =>
      ({id,date,startedAt:initiatedAt,payer,recipient,status:outcome({status}),amount,complete,events:[]}))};
}

export function analyze(records, pivotLimit = 25) {
  const payers = new Map();
  for (const row of records) {
    const payer = payers.get(row.payer) ?? {payer:row.payer,total:0,debit:0,settled:0,rejected:0,unknown:0,
      totalCents:0,settledCents:0,unknownCents:0,missing:0,months:new Set()};
    if (!payers.has(row.payer)) payers.set(row.payer,payer);
    const status = outcome(row);
    payer.total++;
    payer.debit += Number(confirmedDebit(status));
    payer.settled += Number(status === 'Liquidada');
    payer.rejected += Number(status === 'Rejeitada');
    const unknown = status === 'Desconhecida' || status === 'Não mapeado';
    payer.unknown += Number(unknown);
    const cents = Math.round((row.amount ?? 0) * 100);
    if (!Number.isFinite(row.amount)) payer.missing++;
    payer.totalCents += cents;
    if (status === 'Liquidada') payer.settledCents += cents;
    if (unknown) payer.unknownCents += cents;
    payer.months.add(row.date.slice(0,7));
  }
  const cohorts = new Map();
  for (const payer of payers.values()) {
    const month = [...payer.months].sort()[0];
    const row = cohorts.get(month) ?? {month,total:0,returning:0};
    if (!cohorts.has(month)) cohorts.set(month,row);
    row.total++;
    row.returning += Number(payer.months.size > 1);
  }
  const pivot = [...payers.values()].sort((a,b)=>b.total-a.total || collator.compare(a.payer,b.payer))
    .slice(0,pivotLimit).map(({months,totalCents,settledCents,unknownCents,missing,...row})=>({
      ...row,share:row.total/records.length,
      totalValue:totalCents/100,settledValue:settledCents/100,unknownValue:unknownCents/100,
      ...(pivotLimit===Infinity?{missing}:{}),
    }));
  return {pivot,payers:payers.size,cohorts:[...cohorts.values()].sort((a,b)=>a.month.localeCompare(b.month))};
}

export function paymentIntelligence(records, issues) {
  const groups = new Map();
  const totals = [
    {label:'Pagamentos iniciados',count:0,cents:0,known:0,filters:{}},
    {label:'Valor liquidado',count:0,cents:0,known:0,filters:{status:'Liquidada'}},
    {label:'Valor sem resultado conhecido',count:0,cents:0,known:0,filters:{status:'sem-resultado'}},
    {label:'Rejeitadas',count:0,cents:0,known:0,filters:{status:'Rejeitada'}},
  ];
  const add = (group,row) => {
    group.count++;
    if (Number.isFinite(row.amount)) {
      group.known++;
      group.cents += Math.round(row.amount * 100);
    }
  };
  for (const row of records) {
    add(totals[0],row);
    if (outcome(row)==='Liquidada') add(totals[1],row);
    if (outcome(row)==='Rejeitada') add(totals[3],row);
    if (!unknownOutcome(row)) continue;
    add(totals[2],row);
    const iniciacao = initiationType(row), ultimaEtapa = lastRecordedStage(row);
    const key = ultimaEtapa + ':' + iniciacao;
    if (!groups.has(key)) groups.set(key,{label:ultimaEtapa,detail:iniciacao,count:0,cents:0,known:0,
      filters:{status:'sem-resultado',iniciacao,ultimaEtapa}});
    add(groups.get(key),row);
  }
  const metric = ({cents,known,count,...group})=>({...group,count,missing:count-known,value:known ? cents/100 : null});
  return {total:records.length,issues,summary:totals.map(metric),primary:[...groups.values()].map(group=>({
    ...metric(group),share:group.count/totals[2].count,
  })),secondary:[],pivot:analyze(records,Infinity).pivot};
}
