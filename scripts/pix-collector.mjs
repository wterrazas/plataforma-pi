import { setTimeout as wait } from 'node:timers/promises';
import { createArchive } from './pix-archive.mjs';
import { sqlArchive } from './pix-archive-sql.mjs';

const env=process.env;
const store=sqlArchive(env);
if (!store || !env.PIX_SQL_USER || !env.PIX_SQL_PASSWORD || !env.PIX_ELASTIC_URL || !env.PIX_ELASTIC_AUTH) {
  throw Error('Configure SQL Server e Elasticsearch antes de iniciar o coletor.');
}
const archive=createArchive({store,env});
let stopping=false;
process.on('SIGINT',()=>{stopping=true;});
process.on('SIGTERM',()=>{stopping=true;});
while (!stopping) {
  try { await archive.tick(); }
  catch { console.error('Não foi possível completar o ciclo de ingestão. Uma nova tentativa será feita.'); }
  if (!stopping) await wait(5000);
}
process.exitCode=0;
