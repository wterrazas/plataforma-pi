# Protótipo navegável

Etapa atual da seção 29. O aceite exige cobertura integral e aprovação explícita antes de integrar Elasticsearch, criar persistência ou implementar serviços reais.

| Área | Rotas e fluxos previstos | Seções do prompt | Situação |
| --- | --- | --- | --- |
| Visão geral | Painel operacional e navegação para buscas filtradas | 4, 13 | Início |
| Transações | Pesquisa, ficha, timeline, árvore, sequência, waterfall, payloads e comparação | 7–10 | Consulta e ficha inicial |
| Inteligência | Explorador, calendário, comparativos, rankings, coortes, funis e consultas salvas | 11–13 | Pendente |
| Entidades | Perfil, relacionamentos, grafo e drill-through | 12, 20 | Pendente |
| Fraudes e comportamento | Baselines, score explicável, regras e simulação histórica | 15, 17–18 | Pendente |
| Segurança de APIs | Sinais defensivos, eventos e evidências | 16, 18 | Pendente |
| Performance e qualidade | Saúde, latência, dependências, origem e qualidade dos dados | 6, 14, 25 | Pendente |
| Alertas e investigações | Triagem, deduplicação, evidências, casos e feedback | 19 | Pendente |
| Relatórios e administração | Exportações, jobs, controles de acesso, configurações e auditoria | 21, 24 | Pendente |

As rotas ativas são `/#/`, `/#/transacoes` e `/#/transacoes/:id`. O cenário `REQ-SIM-202` chega à ficha `PIX-SIM-002`, cuja jornada apresenta timeout e resultado financeiro desconhecido. A busca também cobre liquidação, rejeição e ausência de resultados. Os IDs são identificadores de demonstração.

## Referências e escolhas iniciais

- Angular 21 como base inicial verificável. A versão homologada pela empresa segue em aberto.
- Modelo-ui em `3e8708fdadf434ce64c13c248387cc1ecc213972`. O repositório documenta HTML/CSS/JavaScript, sem pacote Angular. A aplicação reaproveita a folha de estilos aprovada e sua composição de menu, cabeçalho, cartões, campos, tabelas e feedback em templates Angular.
- Frontend Design em `c82f95bc9d46711013adb11f692bcd915f559ce0`. A busca por evidência orienta a composição e evita elementos decorativos.
- Web Design Guidelines em `5a37a6329fbad3666c3207392a6a7c0110e92efb`. A revisão inicial cobre rótulos, semântica, foco, idioma e estado vazio. A auditoria integral e a revisão visual permanecem pendentes.

## Evidências do aceite

Completar o inventário de rotas e os cenários positivos e negativos por perfil. Verificar teclado, larguras, temas, estados de carregamento e falha, ausência de rotas quebradas e rastreabilidade do indicador até a evidência. Registrar a aprovação do responsável depois de disponibilizar o protótipo integral.
