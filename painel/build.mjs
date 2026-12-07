import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve(process.argv[2] ?? 'dist/painel');
const preview = process.argv[3];
const data = JSON.parse(readFileSync(new URL('./andamento.json', import.meta.url)));
if (data.phases.reduce((total, phase) => total + phase.weight, 0) !== 100 ||
    data.phases.some(phase => !phase.checks.length)) {
  throw new Error('Os pesos devem somar 100 e cada etapa precisa de critérios.');
}
const percent = value => new Intl.NumberFormat('pt-BR', {
  style: 'percent', maximumFractionDigits: 2,
}).format(value);
const escaped = value => String(value).replace(/[&<>"]/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
})[char]);

const previewPath = data.prototypeUrl ?? (preview ? '/prototipo/index.html#/' : null);
const phases = data.phases.map(phase => {
  const total = phase.checks.reduce((sum, [, , weight = 1]) => sum + weight, 0);
  const done = phase.checks.reduce((sum, [, verified, weight = 1]) => sum + (verified ? weight : 0), 0);
  return { ...phase, done, total, ratio: done / total };
});
const overall = phases.reduce((sum, phase) => sum + phase.weight * phase.ratio, 0) / 100;
const cards = phases.map(phase => `
  <details>
    <summary>${escaped(phase.title)} · <strong>${percent(phase.ratio)}</strong> · peso ${phase.weight}%</summary>
    <progress class="stage-progress" value="${phase.done}" max="${phase.total}"
      aria-label="${escaped(phase.title)}"></progress>
    <ul>${phase.checks.map(([label, done, weight]) =>
      `<li>${done ? 'Verificado' : 'Pendente'} · ${escaped(label)}${weight ? ' · ' + percent(weight / phase.total) : ''}</li>`).join('')}</ul>
  </details>`).join('');

mkdirSync(out, { recursive: true });
for (const file of ['modelo-ui.css', 'modelo-ui-andamento.css']) {
  copyFileSync(new URL('../public/' + file, import.meta.url), resolve(out, file));
}
if (preview) cpSync(resolve(preview), resolve(out, 'prototipo'), { recursive: true });
writeFileSync(resolve(out, 'index.html'), `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Andamento da Plataforma Pix</title>
  <link rel="stylesheet" href="modelo-ui.css">
  <link rel="stylesheet" href="modelo-ui-andamento.css">
  <style>
    .stage-progress { width: 100%; accent-color: var(--primary); }
    .progress-metric { font-variant-numeric: tabular-nums; }
    @media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
  </style>
</head>
<body>
<main class="progress-page">
  <header><h1>Andamento da Plataforma Pix</h1>
    <p>Atualizado em <time datetime="${escaped(data.updated)}">${new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'long', timeZone: 'UTC',
    }).format(new Date(data.updated))}</time></p>
  </header>
  <section aria-labelledby="panorama">
    <h2 id="panorama">Visão geral</h2>
    <div class="progress-grid">
      <div class="progress-metric">Progresso do projeto<strong>${percent(overall)}</strong></div>
      <div class="progress-metric">Protótipo navegável<strong>${percent(phases[1].ratio)}</strong></div>
    </div>
    ${previewPath ? `<p><a href="${escaped(previewPath)}">Abrir protótipo para revisão</a></p>` : ''}
    <p>Próxima entrega: ${escaped(data.next)}</p>
    <p>A aprovação explícita do protótipo libera o início das funcionalidades reais.</p>
  </section>
  <section aria-labelledby="etapas">
    <h2 id="etapas">Etapas e critérios</h2>
    <p>O percentual de cada etapa soma o peso dos critérios verificados. Quando nenhum peso aparece, os critérios têm peso igual. O geral soma os percentuais multiplicados pelos pesos. Os pesos representam uma estimativa de escopo.</p>
    ${cards}
  </section>
  <section aria-labelledby="entregas">
    <h2 id="entregas">Entregas registradas</h2>
    <ul>${data.history.map(entry => `<li>${escaped(entry)}</li>`).join('')}</ul>
    <p><a href="https://github.com/wterrazas/plataforma-pi/commits/main/">Ver histórico no GitHub</a></p>
  </section>
</main>
</body>
</html>
`);
