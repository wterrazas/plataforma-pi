# Protótipo navegável

O protótipo usa seis operações sintéticas de outubro e novembro de 2026. Casos, regras e auditoria vivem na sessão do navegador. A aprovação explícita segue como condição para começar a integração com Elasticsearch, persistência ou serviços reais.

| Área | Rota | Fluxo disponível | Seções do prompt |
| --- | --- | --- | --- |
| Visão geral | `/#/` | Indicadores com navegação para busca filtrada | 4, 13 |
| Transações | `/#/transacoes` | Busca por ID ou Request-ID, filtros, paginação e contexto analítico | 7–10 |
| Ficha técnica | `/#/transacoes/:id` | Linha do tempo, árvore, sequência, tempos de waterfall, JSON sintético, comparação e vínculo a caso | 7–10 |
| Inteligência | `/#/inteligencia` | Comparação mensal pela mesma faixa de dias, agrupamento por resultado, consulta salva na tela e acesso aos registros | 11–13 |
| Entidades | `/#/entidades` | Perfil do pagador, relações com recebedores e filtro de transações | 12, 20 |
| Fraudes e regras | `/#/fraudes` | Criação, pausa e teste histórico por valor com justificativa do sinal | 15, 17–18 |
| Segurança | `/#/seguranca` | Triagem de sinais de disponibilidade com navegação para evidência | 16, 18 |
| Performance e qualidade | `/#/performance` | Duração máxima por serviço, lacunas e estados de carregamento, erro, fonte parcial e recuperação | 6, 14, 25 |
| Alertas e investigações | `/#/investigacoes` | Fila, filtro, atualização de situação e nota em diálogo, evidência e vínculo deduplicado por operação | 19 |
| Relatórios | `/#/relatorios` | Seleção de mês, CSV sintético e registro na auditoria | 21 |
| Administração e auditoria | `/#/administracao` | Restrição e acesso à trilha da sessão por perfil simulado | 24 |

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

## Critérios de andamento

O painel usa quatro marcos de peso igual na prototipação. A base Angular, a cobertura navegável inicial das áreas e a verificação em navegador foram concluídas. O último marco reúne a revisão da cobertura integral, a entrega das evidências completas e o aceite. As descrições do painel passaram a explicitar essa diferença entre a primeira cobertura de cada área e o aceite integral.

## Escopo pendente para aceite

- Completar calendários de dias úteis e feriados, coortes, funis, pivôs e métricas avançadas com cenários reconciliáveis.
- Enriquecer rastreamento com paralelismo, retentativas, vínculos inferidos, identificador financeiro tardio e visualização gráfica de duração. O waterfall atual é tabular.
- Completar perfis operacionais e estados por tela, grafos, regras combinadas, cenários defensivos adicionais, trilha de alertas e relatórios assíncronos.
- Revisar contraste, leitor de tela, teclado e composição visual em todas as rotas, temas e larguras, com evidências registradas. Disponibilizar o pacote de aceite e solicitar a aprovação explícita após o fechamento dos critérios.

## Referências e escolhas iniciais

- Angular 21 como base inicial verificável. A versão homologada pela empresa segue em aberto.
- Modelo-ui em `3e8708fdadf434ce64c13c248387cc1ecc213972`. Os templates Angular usam a folha de estilos aprovada e a composição de menu, cabeçalho, cartões, campos, tabelas e feedback da biblioteca HTML/CSS/JavaScript.
- Frontend Design em `c82f95bc9d46711013adb11f692bcd915f559ce0`. A busca por evidência orienta a composição e o caminho entre áreas.
- Web Design Guidelines em `5a37a6329fbad3666c3207392a6a7c0110e92efb`. A revisão aplicada cobre rótulos, semântica, foco, idioma, teclado e estados. O teste de navegador é funcional e de acessibilidade básica.
