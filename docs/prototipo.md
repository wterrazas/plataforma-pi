# Protótipo navegável

O protótipo usa seis operações sintéticas de outubro e novembro de 2026. Casos, regras e auditoria vivem na sessão do navegador. O responsável aprovou a versão publicada em 7 de dezembro de 2026. O trabalho com dados reais depende da autorização para a próxima etapa.

| Área | Rota | Fluxo disponível | Seções do prompt |
| --- | --- | --- | --- |
| Visão geral | `/#/` | Hero, quatro indicadores, evolução diária, resultado financeiro e busca filtrada | 4, 13 |
| Transações | `/#/transacoes` | Busca por ID ou Request-ID, filtros, paginação e contexto analítico | 7–10 |
| Ficha técnica | `/#/transacoes/:id` | Linha do tempo, árvore, sequência, waterfall, JSON/XML, comparação, retentativas, correlação inferida e evidência | 7–10 |
| Inteligência | `/#/inteligencia` | Comparação mensal, calendário, pivô por pagador, coortes, funil e acesso aos registros | 11–13 |
| Entidades | `/#/entidades` | Perfil do pagador, relações com recebedores e filtro de transações | 12, 20 |
| Fraudes e regras | `/#/fraudes` | Criação, pausa e teste histórico por valor e resultado com justificativa do sinal | 15, 17–18 |
| Segurança | `/#/seguranca` | Triagem de disponibilidade e autorização, com evidência e abertura de caso | 16, 18 |
| Performance e qualidade | `/#/performance` | P95 e duração máxima por serviço, lacunas e estados de carregamento, erro, fonte parcial e recuperação | 6, 14, 25 |
| Alertas e investigações | `/#/investigacoes` | Fila, filtro, atualização de situação e nota em diálogo, evidência e vínculo deduplicado por operação | 19 |
| Relatórios | `/#/relatorios` | CSV sintético por mês, fila assíncrona simulada, falha, nova tentativa e auditoria | 21 |
| Administração e auditoria | `/#/administracao` | Retenção demonstrativa, edição por administrador e leitura por auditor | 24 |

## Dashboard

O filtro por mês controla os quatro indicadores e os dois gráficos. Transações registradas contam operações distintas. O volume soma apenas as liquidações confirmadas em BRL. A taxa divide as liquidações por todas as operações da janela, incluindo as de resultado desconhecido. A rosca traz a contagem e o percentual de cada resultado financeiro com acesso à consulta filtrada. O gráfico de evolução mostra os dias com registros e oferece uma tabela acessível com links por data. A busca do cabeçalho aceita o identificador da operação ou Request-ID.

## Verificação em navegador

Build de produção com Angular 21 e teste com Chromium. Execute a partir da raiz:

```sh
npm ci
npm run build
python -m http.server 4300 --bind 127.0.0.1 --directory dist/plataforma-pix/browser
```

Em outro terminal, com Playwright Python instalado e Chromium disponível:

```sh
python verificacao/prototipo.py
```

Use `CHROMIUM_PATH` caso o executável esteja em outro caminho. O roteiro percorre as 11 rotas e verifica busca vazia, paginação, timeout sem confirmação financeira, modos da jornada, comparação, edição de caso, filtro analítico preservado, entidade, regra, erro e recuperação parcial, download CSV, permissão, teclado e viewport de 390 × 844 com tema escuro.

## Candidato para revisão

[Abrir o protótipo privado no Sites](https://plataforma-pix-prototipo.time-de-dese-5242.chatgpt.site/). Os cenários abaixo usam registros demonstrativos.

| Cenário | Como conferir | Resultado esperado |
| --- | --- | --- |
| PIX-P01 | Buscar REQ-SIM-202 e inspecionar a ficha | Duas tentativas sem confirmação e resultado desconhecido |
| PIX-P02 | Abrir PIX-SIM-001 e alternar entre árvore e waterfall | Chamadas concorrentes, vínculo inferido sinalizado e identificador financeiro na liquidação |
| PIX-P03 | Selecionar quinto dia útil, coortes, pivô ou funil | A janela altera as contagens. O detalhe mantém os filtros de origem |
| PIX-P04 | Editar CASO-01, registrar uma nota e abrir a auditoria como Auditoria | Caso atualizado e ação registrada na sessão |
| PIX-P05 | Simular erro de fonte ou de relatório e recuperar | Mensagem acionável e retorno à consulta ou exportação |
| PIX-P06 | Tentar editar a retenção como Operações, Auditoria e Administração | Operações recebe restrição, Auditoria lê e Administração edita |

A verificação automatizada cobriu 44 combinações das 11 rotas, dois temas e viewports de 1440 × 900 e 390 × 844. Execute com Playwright Python, Chromium e um arquivo local do axe-core 4.14.1:

```sh
PIX_AXE_SCRIPT=/caminho/para/axe.min.js python verificacao/acessibilidade.py
```

A verificação também detecta transbordamento horizontal no documento. O teste funcional cobre navegação por teclado e retorno de foco do diálogo. Inspeção com leitor de tela e revisão manual de todas as variantes seguem pendentes.

## Critérios de andamento

Os três marcos anteriores preservam 25% cada. O último quarto foi detalhado em disponibilização do candidato com evidências reproduzíveis (12,5%) e aceite explícito da versão publicada (12,5%). O painel registra o fechamento da etapa de prototipação após o aceite. A revisão com leitor de tela dedicado permanece como verificação de acessibilidade em aberto.

## Fechamento dos cenários de aceite

| Cenário | Como conferir | Resultado esperado |
| --- | --- | --- |
| PIX-P07 | Em Inteligência, selecionar o calendário regional simulado, começar no dia 2 e abrir novembro | A consulta preserva a faixa e o calendário |
| PIX-P08 | Em PIX-SIM-001, abrir a árvore de chamadas | Cache no segundo nível, conflito e evento órfão assinalados como candidatos |
| PIX-P09 | Em Entidades, escolher dois saltos a partir de ALFA | DELTA tem fan-in de dois pagadores e permite explorar BETA |
| PIX-P10 | Em Fraudes, testar os dois primeiros dias e limiar de duas operações | ALFA é recorrente no limiar, índice 100/100, com vínculo a caso |
| PIX-P11 | Registrar a avaliação de CASO-01 e abrir sua trilha | A trilha mostra o perfil, a mudança de situação e a avaliação |
| PIX-P12 | Selecionar os oito perfis e abrir Administração e auditoria | Somente Administração edita a retenção, e Auditoria consulta a trilha |

O calendário regional, a referência histórica de outubro e o cálculo de frequência servem à amostra sintética. O índice é intensidade frente ao limiar, sem interpretação probabilística. A rede navega até dois saltos. Os testes exercitam a árvore de acessibilidade exposta pelo Chromium, a navegação por teclado e o axe-core. A validação com leitor de tela dedicado segue pendente.

## Aceite registrado

Em 7 de dezembro de 2026, o responsável confirmou “Aceito” para o [protótipo Angular publicado](https://plataforma-pix-prototipo.time-de-dese-5242.chatgpt.site/) correspondente ao [commit 2ed6106](https://github.com/wterrazas/plataforma-pi/commit/2ed6106). O aceite encerra a prototipação. A verificação específica com leitor de tela dedicado e a revisão manual de todas as variantes permanecem abertas. Integrações com dados reais começam em uma etapa autorizada.

## Referências e escolhas iniciais

- Angular 21 como base inicial verificável. A versão homologada pela empresa segue em aberto.
- Modelo-ui em `3e8708fdadf434ce64c13c248387cc1ecc213972`. Os templates Angular usam a folha de estilos aprovada e a composição de menu, cabeçalho, cartões, campos, tabelas e feedback da biblioteca HTML/CSS/JavaScript.
- Frontend Design em `c82f95bc9d46711013adb11f692bcd915f559ce0`. A busca por evidência orienta a composição e o caminho entre áreas.
- Web Design Guidelines em `5a37a6329fbad3666c3207392a6a7c0110e92efb`. A revisão aplicada cobre rótulos, semântica, foco, idioma, teclado e estados. A auditoria automatizada cobre critérios axe-core associados à WCAG 2.2 AA e precisa ser complementada por verificação manual.
