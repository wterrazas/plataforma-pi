# Plataforma Pix

Protótipo Angular da plataforma de observabilidade e investigação de transações Pix. Os registros e as jornadas desta versão são sintéticos.

## Executar

Use Node.js compatível com Angular 21. O primeiro build foi preparado com Node.js 24.

```sh
npm ci
npm start
npm run build
```

A aplicação usa rotas por fragmento e pode ser servida por hospedagem estática. A biblioteca visual é [modelo-ui](https://github.com/wterrazas/modelo-ui/tree/3e8708fdadf434ce64c13c248387cc1ecc213972). A folha `modelo-ui.css` provém do bloco de estilos de `reference/modelo-banpara-hero-original.html`. A folha do painel provém de `src/andamento.css`.

## Continuidade

- [Escopo do protótipo e critérios](docs/prototipo.md)
- [Candidato navegável para revisão](https://plataforma-pix-andamento.time-de-dese-5242.chatgpt.site/prototipo/index.html#/)
- [Painel no Sites](https://plataforma-pix-andamento.time-de-dese-5242.chatgpt.site)
- [Dados de andamento](painel/andamento.json)

A cada interação com o projeto, atualize as evidências e critérios no JSON, faça commit e push e publique o painel atualizado no mesmo Site. Gere o painel com `node painel/build.mjs`. O resultado fica em `dist/painel`.

Para atualizar o painel junto com o candidato no mesmo Site:

```sh
npm run build -- --base-href /prototipo/ --output-path dist/revisao
node painel/build.mjs dist/painel dist/revisao/browser
```
