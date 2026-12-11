import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { PIX_TIME_ZONE } from './app/pix-period';

async function start(): Promise<void> {
  const config = await fetch('/api/pix/config', { signal: AbortSignal.timeout(3000) }).then(async response =>
    response.ok && response.headers.get('content-type')?.includes('application/json') ? await response.json() : null,
  ).catch(() => null);
  await bootstrapApplication(App, {
    providers: [...appConfig.providers, { provide: PIX_TIME_ZONE, useValue: config?.timeZone ?? 'America/Belem' }],
  });
}

start().catch(error => console.error(error));
