import { queryPix } from './pix-elastic.mjs';
﻿import { readFile, writeFile, rename } from 'node:fs/promises';

const [start, end] = process.argv.slice(2);
const { PIX_ELASTIC_URL: base, PIX_ELASTIC_AUTH: credentials } = process.env;
if (!base || !credentials || !Number.isFinite(Date.parse(start)) || Date.parse(end) <= Date.parse(start) ||
    !Number.isFinite(Date.parse(end))) {
  throw Error('Informe PIX_ELASTIC_URL, PIX_ELASTIC_AUTH e os limites ISO da janela.');
}

const {records, counts, payloads, issues} = await queryPix({start, end, base, credentials});
if (issues.length) throw Error('Consulta incompleta');
async function saveLocal(filename, data) {
  const target = new URL('../public/' + filename, import.meta.url);
  const temporary = new URL(target.href + '.tmp');
  await writeFile(temporary, JSON.stringify(data));
  await rename(temporary, target);
}
await saveLocal('pix-elastic-payloads.local.json', payloads);
const { PIX_KIBANA_DISCOVER_URL, PIX_KIBANA_INDEX_PATTERN_ID } = process.env;
const previousSnapshot = new URL('../public/pix-elastic.local.json', import.meta.url);
const discover = PIX_KIBANA_DISCOVER_URL && PIX_KIBANA_INDEX_PATTERN_ID
  ? { url: PIX_KIBANA_DISCOVER_URL, indexPatternId: PIX_KIBANA_INDEX_PATTERN_ID }
  : await readFile(previousSnapshot, 'utf8').then(contents => JSON.parse(contents).discover, error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
await saveLocal('pix-elastic.local.json', { start, end, counts, records, discover });
console.log(JSON.stringify({ operations: records.length, ...counts }));
