# Plataforma Pix

Protótipo Angular da plataforma de observabilidade e investigação de transações Pix. O protótipo inclui consultas ao Elasticsearch e visualizações de demonstração.

## Executar

Use Node.js compatível com Angular 21. O primeiro build foi preparado com Node.js 24.

```sh
npm ci
npm start
npm run build
```

## Coleta de logs Pix

A rota `/#/ingestao` abre em demonstração quando `PIX_SQL_SERVER` está ausente.
Nesse modo, pausar e retomar altera somente os controles da tela.

Para execução real, aplique `scripts_ddl.sql` e configure na API e no coletor
`PIX_SQL_SERVER`, `PIX_SQL_USER`, `PIX_SQL_PASSWORD`, `PIX_ELASTIC_URL` e
`PIX_ELASTIC_AUTH`. Os padrões são porta SQL 1433 e base `bp_sustentar`.
`PIX_SQL_PORT` e `PIX_SQL_DATABASE` permitem configurar esses valores.
Use o mesmo `PIX_ELASTIC_CLUSTER_ID` nos dois processos. Na API, configure também
`PIX_INGEST_CONTROL_TOKEN` para autorizar as ações da tela. Passe segredos
por variáveis de ambiente, sem incluí-los no repositório.

Suba a API com `npm run pix:api` e o processo independente com
`npm run pix:collector`. Os fluxos começam pausados. Ao retomar um fluxo,
a tela permite informar a data inicial do histórico no fuso de Belém.
O histórico progride por janelas, enquanto a coleta recente busca 15 minutos
a cada 2 minutos. A tabela de execuções distingue documentos lidos de novos.

A leitura híbrida reaproveita os logs do SQL Server e consulta o Elasticsearch
para as lacunas. Nesta etapa, os correlacionadores existentes reconstroem
as jornadas durante a consulta. Os resultados correlacionados ainda não são
materializados nas tabelas de operação, etapa e lote. A capacidade para
janelas longas deve ser medida no SQL Server antes de habilitar a carga histórica.

A aplicação usa rotas por fragmento e pode ser servida por hospedagem estática. A biblioteca visual é [modelo-ui](https://github.com/wterrazas/modelo-ui/tree/3e8708fdadf434ce64c13c248387cc1ecc213972). A folha `modelo-ui.css` provém do bloco de estilos de `reference/modelo-banpara-hero-original.html`. A folha do painel provém de `src/andamento.css`.

## Continuidade

- [Escopo do protótipo e critérios](docs/prototipo.md)
- [Candidato navegável para revisão](https://plataforma-pix-prototipo.time-de-dese-5242.chatgpt.site/)
- [Painel no Sites](https://plataforma-pix-andamento.time-de-dese-5242.chatgpt.site)
- [Dados de andamento](painel/andamento.json)

A cada interação com o projeto, atualize as evidências e critérios no JSON, faça commit e push e publique o painel atualizado no mesmo Site. Gere o painel com `node painel/build.mjs`. O resultado fica em `dist/painel`.

Para atualizar o painel junto com o candidato no mesmo Site:

```sh
npm run build -- --base-href /prototipo/ --output-path dist/revisao
node painel/build.mjs dist/painel dist/revisao/browser
```

## Consulta por período no Elasticsearch

Execute a API e o Angular em dois terminais. Configure `PIX_ELASTIC_URL` e `PIX_ELASTIC_AUTH` somente no ambiente do terminal da API (o segundo usa o formato usuário:senha).

```sh
npm run pix:api
npm start
```

Abra o dashboard, escolha o período e clique em **Aplicar**. Sem período selecionado, Pagamentos abre em **Últimos 15 minutos**. O link inclui `de` e `ate`, em ISO 8601, e pode ser reutilizado para reproduzir a consulta. O proxy local encaminha `/api/pix/**` para a API em loopback na porta 4301. Em outra hospedagem, configure a mesma rota reversa com acesso autenticado. O servidor local foi configurado para desenvolvimento em loopback e não implementa autenticação de usuários.

A API consulta `pix-chave-enderecamento*`, `pix-pagamento-instantaneo*` e `pix-autorizador*` em modo somente leitura. A referência de inclusão é o primeiro log da requisição da ordem de pagamento, com a janela `[de, ate)` em UTC. A consulta auxiliar busca cabeçalhos por RequestId até cinco minutos antes da janela para detectar ordens já iniciadas. As demais etapas da jornada são correlacionadas dentro da janela selecionada. Um vínculo cujo outro extremo não foi encontrado pode deixar a jornada incompleta. Retransmissões com RequestIds distintos fora dessa janela de correlação podem não ser reconhecidas como a mesma ordem. O EndToEnd é deduplicado dentro de cada consulta. O sucesso em `/efetivarDebitoOrdemPagamento`, com o identificador do autorizador correspondente, comprova a liquidação prévia neste fluxo e mantém a operação nos indicadores de débito confirmado.

O backend usa scroll para ler lotes de logs e aplicar a correlação. A lista usa paginação no servidor sobre o conjunto correlacionado e um desempate estável pelo EndToEnd. Dashboard e Inteligência usam os indicadores calculados sobre todo esse conjunto. A Inteligência oferece comparativo mensal, etapas, pivô dos 25 nomes com maior volume e coortes por primeiro mês observado na janela. Um limite de documentos (`PIX_MAX_LOG_DOCUMENTS`, padrão 750 mil), incluindo limites por leitura de etapa, protege o processo. Quando atingido, o resultado é identificado como parcial. O período pedido é preservado mesmo acima de 30 dias. A cache em memória é limitada a duas consultas e expira em cinco minutos. A API entrega os corpos de uma única chamada sob demanda. A fonte validada usa Elasticsearch 7.9.2. PIT combinado com search_after exige 7.10 ou superior, por isso a ingestão da janela usa scroll.

A interface e a API usam o fuso de Belém (`America/Belem`). A cobertura fica indeterminada por padrão. Configure `PIX_COVERAGE_FROM` e `PIX_COVERAGE_TO` apenas quando houver evidência operacional de cobertura contínua. A série deixa lacunas quando a ausência de operações não puder ser confirmada.

Para manter os atalhos ao Kibana Discover, defina `PIX_KIBANA_DISCOVER_URL` e `PIX_KIBANA_INDEX_PATTERN_ID` no ambiente da API. O importador legado permanece disponível para exportação local e não é usado pelo Angular.

### Recebimentos Pix

Os canais ficam em `/recebimentos/principal` e `/recebimentos/secundario`. Cada canal mantém seu próprio período na sessão e suas consultas são armazenadas em caches separados. A API usa as mesmas variáveis de conexão ao Elasticsearch e ao Kibana descritas acima.

Uma entrada aparece na listagem quando há um evento vinculado no período selecionado. As séries de volume contam cada operação no horário do respectivo evento. A taxa de registro e os percentis do canal assíncrono usam a população de itens cuja entrada foi observada no período. As durações usam somente pares de eventos observados.

A busca de evidências pode retroceder 15 minutos no Canal Principal e 24 horas no Canal Secundário. Configure `PIX_RECEIVING_MAIN_LOOKBACK_MINUTES` e `PIX_RECEIVING_ASYNC_LOOKBACK_MINUTES` para ajustar esse limite. O fim da consulta coincide com o fim do período selecionado. Créditos sem evidência suficiente para identificar o canal ficam fora dos totais dos dois dashboards.

No Canal Secundário, os créditos são pesquisados em lotes de EndToEnd no campo analisado `Body`, com confirmação do identificador no payload. A notificação do robô é associada por EndToEnd e ID de validação SGCT. O atalho para o log do robô usa o índice concreto e o ID do documento.

```sh
node --test scripts/pix-period.test.mjs scripts/pix-receiving.test.mjs
```

### Retomar o desenvolvimento

Ao concluir uma interação que altere o projeto, registre as mudanças em um commit e publique-o na branch `main` de `wterrazas/plataforma-pi` no GitHub.

- Abra **Pagamentos**, **Recebimentos - Canal Principal** ou **Recebimentos - Canal Secundário** pelo menu **Visão geral**. Pagamentos inicia em **Últimos 15 minutos**. Os canais de recebimento têm períodos independentes.
- Em desenvolvimento, use `node --watch scripts/pix-api.mjs` no terminal da API para recarregar alterações de backend. Execute `npm start` no outro terminal. Credenciais do Elasticsearch e configuração do Kibana ficam nas variáveis de ambiente.
- Pagamentos carrega o resumo atual antes dos gráficos comparativos. As consultas reaproveitam blocos de logs e buscam a lista detalhada da jornada ao abrir a operação.
- O Canal Principal usa [a Lista de Participantes do STR](https://dadosabertos.bcb.gov.br/dataset/lista-de-participantes-do-str) para os rótulos de instituição. A cópia local `scripts/participantes-str.json` registra a data de obtenção. Os filtros usam o ISPB.
- Para conferir as alterações, rode os testes acima e `npm run build`. A API consulta o Elasticsearch em modo somente leitura.
