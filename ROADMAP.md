# Roadmap de implementação

## Controle de execução

Fonte oficial: README.md. Regras: AGENTS.md. Decisões: ARCHITECTURE.md.
Prazo informado: 30/11/2026 às 17h30 (Brasília).
Executar uma tarefa autorizada por vez. Cada item abaixo é uma unidade de trabalho revisável; testes acompanham a implementação. A fase 10 complementa os testes locais com cenários distribuídos.
Não iniciar diferenciais antes dos requisitos obrigatórios.

- Status: PENDING, IN_PROGRESS, BLOCKED, DONE.
- Prioridade: P0 (fundamentos e garantias críticas), P1 (demais requisitos obrigatórios), P2 (opcional).
- Marcar [x] somente quando os critérios e a Definition of Done forem comprovados.
- Registrar ao final de cada tarefa as validações, resultados e impedimentos, sem duplicar o histórico Git.

## Progresso geral

| Fase | Status | Concluídas |
|---|---|---|
| 01 - Setup | DONE | 4/4 |
| 02 - Domínio | DONE | 4/4 |
| 03 — Persistência | DONE | 4/4 |
| 04 — Carteiras | DONE | 2/2 |
| 05 — Processamento | DONE | 4/4 |
| 06 — HTTP e consultas | DONE | 3/3 |
| 07 — SQS e Inbox | DONE | 2/2 |
| 08 — Outbox e referências | DONE | 2/2 |
| 09 — Observabilidade | DONE | 2/2 |
| 10 — Validação distribuída | DONE | 4/4 |
| 11 — Entrega | DONE | 2/2 |

Total: 33/33 tarefas. Implementação e validação concluídas.
Planejamento inicial: AGENTS.md e ARCHITECTURE.md concluídos; bootstrap validado.

## Fase 01 — Setup e validação da stack

Referências: README §§4, 5; ARCHITECTURE §§1–2, 10; AGENTS §2.

- [x] **TASK-01.01 — Bootstrap (P0)** — Configurar Bun 1.4.5, NestJS, TypeScript strict, scripts de execução, typecheck e bun:test. Validar inicialização, decorators e injeção de dependências. Fixar versões compatíveis e versionar lockfile.
- [x] **TASK-01.02 — Infraestrutura local (P0)** — Depende de 01.01. Configurar Docker Compose, PostgreSQL, MiniStack, variáveis validadas, .env.example, volumes, usuários de aplicação/migrations e imagens fixadas. Validar conectividade e inicialização reproduzível.
- [x] **TASK-01.03 — Validação de integrações (P0)** — Depende de 01.02. Confirmar compatibilidade MikroORM, driver PostgreSQL, AWS SDK, Decimal.js e cliente Prometheus com Bun; validar operações básicas, transação, precisão NUMERIC e mensageria FIFO/DLQ no emulador. Documentar incompatibilidades antes de trocar versões.
- [x] **TASK-01.04 — Base modular (P0)** — Depende de 01.03. Estabelecer estrutura de módulos, composição de dependências e configuração de testes isolados. Critério: aplicação executável e typecheck/testes básicos passando.

## Fase 02 — Domínio financeiro

Depende de fase 01. Referências: README §§6–7; ARCHITECTURE §§3, 9; AGENTS §3.

- [x] **TASK-02.01 — Money (P0)** — Implementar Value Object imutável, representação decimal e validações de moeda, formato, precisão e limites. Critério: operações aritméticas exatas, serialização, entradas inválidas e conflitos de moeda cobertos por testes.
- [x] **TASK-02.02 — Wallet e ledger (P0)** — Depende de 02.01. Modelar estado, factories, reidratação e invariantes. Critério: saldo não negativo, versão correta e movimentações com histórico correspondente; testes unitários.
- [x] **TASK-02.03 — WagerTransaction (P0)** — Depende de 02.01–02.02. Modelar tipos, estados, referências, resultado e rejeições conforme regras aprovadas. Critério: testes de transições, operações válidas e inválidas, reversões, estados terminais e zero.
- [x] **TASK-02.04 — Mensagens e eventos (P0)** — Depende de 02.03. Modelar InboxMessage, OutboxMessage e envelopes versionados dos quatro eventos obrigatórios. Critério: contratos serializáveis, identidades estáveis e testes de lifecycle.

## Fase 03 — Persistência e integridade

Depende de fase 02. Referências: README §§5–6, 8, 13; ARCHITECTURE §§4–6.

- [x] **TASK-03.01 — Modelos e migrations (P0)** — Criar mapeamentos, tabelas, relacionamentos e índices conforme arquitetura; migrations reversíveis. Critério: aplicar e reverter em banco de teste, preservar precisão monetária.
- [x] **TASK-03.02 — Constraints e imutabilidade (P0)** — Depende de 03.01. Aplicar garantias no schema e privilégios restritos. Critério: testes reais de unicidade, não negatividade, reversões, abertura, ledger imutável e proteção dos estados terminais.
- [x] **TASK-03.03 — Repositórios e Unit of Work (P0)** — Depende de 03.01. Implementar contratos e adaptadores, reidratação e contexto transacional isolado. Critério: operações de persistência e rollback comprovadas em PostgreSQL.
- [x] **TASK-03.04 — Controle transacional (P0)** — Depende de 03.02–03.03. Validar aquisição de locks, isolamento e retries conforme arquitetura. Critério: testes demonstram ausência de atualizações perdidas e recuperação de falhas transitórias.

## Fase 04 — Carteiras

Depende de fase 03. Referências: README §§6.2, 9; ARCHITECTURE §§3–5, 9.

- [x] **TASK-04.01 — Criar carteira (P0)** — Caso de uso e endpoint de criação, abertura positiva com transação e ledger, abertura zero sem movimento e conflito por duplicidade. Critério: criação atômica, versão inicial correta e testes de integração.
- [x] **TASK-04.02 — Consultar carteira (P1)** — Depende de 04.01. Contrato GET /wallets/:walletId e tratamento de inexistência. Critério: resposta fiel ao contrato e valores monetários exatos.

## Fase 05 — Processamento financeiro

Depende de fase 04. Referências: README §§7–9, 11; ARCHITECTURE §§5–9.

- [x] **TASK-05.01 — Idempotência e validação (P0)** — Implementar canonicalização, reserva de identidades e snapshots conforme decisões aprovadas. Critério: igualdade semântica dos contratos, replay consistente, conflito de payload e identidade externa.
- [x] **TASK-05.02 — Operações financeiras (P0)** — Depende de 05.01. Implementar caso de uso compartilhado para BET, WIN, LOSS, REFUND e ROLLBACK. Critério: regras de negócio, referências, rejeições, limites e saldo/ledger corretos.
- [x] **TASK-05.03 — Atomicidade e eventos (P0)** — Depende de 05.02. Integrar persistência de resultado, ledger e Outbox à unidade transacional; validar estados pendentes e terminais. Critério: nenhuma alteração parcial ou evento perdido em falha de persistência. Integrar Inbox na fase 07.
- [x] **TASK-05.04 — Concorrência e replay (P0)** — Depende de 05.03. Validar concorrência real sobre PostgreSQL, saldo disputado, duplicidade e respostas históricas. Critério: efeitos únicos e saldo final consistente com ledger.

## Fase 06 — HTTP, consultas e reconciliação

Depende de fase 05. Referências: README §9; ARCHITECTURE §§8, 11.

- [x] **TASK-06.01 — Submissão HTTP (P0)** — Expor caso de uso financeiro, validação de contratos, Idempotency-Key, mapeamento de erros e ponto de extensão de autenticação. Critério: status e respostas consistentes, sem efeitos em replays/conflitos.
- [x] **TASK-06.02 — Consultas e paginação (P1)** — Implementar consultas de transação por ID interno e identidade externa e ledger paginado por cursor estável/opaco. Critério: paginação sem duplicação, contratos corretos e erros de recurso inexistente.
- [x] **TASK-06.03 — Reconciliação (P0)** — Implementar endpoint e consulta consistente de saldo/ledger. Critério: divergência real sinalizada sem correção automática; ausência de falso positivo sob concorrência.

## Fase 07 — SQS e Inbox

Depende de fase 05 e infraestrutura da fase 01. Referências: README §10; ARCHITECTURE §§7–8.

- [x] **TASK-07.01 — Consumidor e deduplicação (P0)** — Integrar consumidor ao caso de uso compartilhado e Inbox na unidade transacional. Critério: ACK após commit, reentrega segura e conflito de conteúdo detectado.
- [x] **TASK-07.02 — Recuperação de mensagens (P0)** — Depende de 07.01. Integrar política de backoff, visibilidade, DLQ e graceful shutdown. Critério: falhas classificadas corretamente, recuperação após interrupção e nenhuma confirmação prematura.

## Fase 08 — Outbox e referências pendentes

Depende de fase 05. Referências: README §§7.1, 11; ARCHITECTURE §§5, 7, 9.

- [x] **TASK-08.01 — Publisher Outbox (P0)** — Integrar publicação dos eventos persistidos, concorrência, confirmação, retry e recuperação conforme arquitetura. Critério: múltiplos publishers, preservação de eventos e identidade estável após falhas.
- [x] **TASK-08.02 — Worker de referências (P0)** — Reprocessar operações pendentes conforme TTL, backoff e regras de referência aprovadas. Critério: entrega fora de ordem, expiração auditável, concorrência e eventos de resultado.

## Fase 09 — Observabilidade

Depende de fases 06–08; instrumentar incrementalmente desde o setup. Referências: README §12; ARCHITECTURE §10.

- [x] **TASK-09.01 — Logs e health (P1)** — Logs JSON com identificadores aplicáveis e sem dados sensíveis; endpoints de liveness/readiness. Critério: distinção de disponibilidade do processo e dependências, HTTP 503 quando aplicável.
- [x] **TASK-09.02 — Métricas (P1)** — Expor /metrics com transações/status, duplicatas, retries, DLQ, conflitos de lock, outbox lag, duração e divergências. Critério: indicadores observáveis em testes, sem labels de alta cardinalidade.

## Fase 10 — Validação integrada e distribuída

Depende de fases 01–09. Referências: README §§8, 13–14.

- [x] **TASK-10.01 — Cobertura unitária e de integração (P0)** — Revisar cobertura de Money, Wallet, regras, moedas, idempotência, migrations, constraints e atomicidade Wallet/Ledger/Inbox/Outbox com containers reais.
- [x] **TASK-10.02 — Cenários de concorrência (P0)** — Validar 50 submissões paralelas idênticas, duas apostas de 80.00 sobre 100.00 (uma processada, uma rejeitada, saldo 20.00 e um débito), carteiras distintas em paralelo e três ou mais processos/instâncias reais.
- [x] **TASK-10.03 — Cenários de recuperação (P0)** — Validar interrupção após commit antes do ACK, dois publishers concorrentes, publicação após reinício, REFUND/ROLLBACK recebido antes da referência, retries/DLQ e indisponibilidade temporária.
- [x] **TASK-10.04 — Consistência final (P0)** — Depende de 10.01–10.03. Comprovar saldo igual ao ledger em todos os cenários financeiros, executar typecheck e suíte completa; registrar resultados e falhas reais. Não substituir serviços reais por mocks.

## Fase 11 — Documentação e entrega

Depende de fases anteriores. Referências: README §14; AGENTS §§6–7.

- [x] **TASK-11.01 — Instruções de execução (P1)** — Complementar README preservando a especificação original; documentar setup, configurações, migrations, comandos de execução e testes, exemplos e limitações. Atualizar arquitetura conforme implementação real.
- [x] **TASK-11.02 — Revisão final (P0)** — Conferir todos os requisitos e falhas eliminatórias, executar instalação reproduzível e validações finais, revisar arquivos sensíveis e estado do Git. Registrar explicitamente requisitos não atendidos e preparar entrega.

## Diferenciais opcionais

Somente após os obrigatórios, mediante autorização: teste de carga com bun run test:load, contabilidade de partidas dobradas, dashboard e OpenTelemetry. Não integram a contagem principal. Autenticação foi excluída por decisão arquitetural aprovada; seu ponto de extensão continua obrigatório.

## Registro de execução

TASK-01.01 — DONE: Bun 1.4.5 confirmado, bun.lock gerado, instalação congelada bem-sucedida, typecheck sem erros e teste de inicialização/injeção passou (1/1). Docker e integrações serão validados nas próximas tarefas.

TASK-01.02 — BLOCKED: Compose com PostgreSQL 18.7 e MiniStack 1.5.37, volume PostgreSQL, inicialização do usuário restrito, .env.example e validação de ambiente criados. docker compose config --quiet passou; docker compose up -d --wait bloqueado por permissão no daemon. Conectividade, papéis do banco e inicialização real ainda não comprovados. Provisionamento das filas e integração do SDK serão validados na TASK-01.03. Typecheck passou; teste inicial de bootstrap excedeu 5s na primeira execução (5/6 passaram); execução com timeout de 20s passou 6/6.

TASK-01.02 — DONE (validação local informada pelo desenvolvedor): containers PostgreSQL 18.7 e MiniStack 1.5.37 healthy; PostgreSQL acessível na porta externa 5433 com wager_app no banco wagering; health do MiniStack confirma SQS disponível. Typecheck e 6 testes passaram na execução anterior. Validação detalhada de privilégios por tabela e SDK permanece nas fases seguintes.

TASK-01.03 — BLOCKED: smoke tests de PostgreSQL, Decimal.js, Prometheus e SQS criados. Bun add falhou com EBADF no diretório temporário; dependências ainda precisam ser instaladas pelo desenvolvedor. Testes de integração ainda não executados. Filas de teste são isoladas e removidas ao final; provisionamento das filas definitivas e validação integral de rollback/DLQ ainda pendentes.

TASK-01.03 — IN_PROGRESS: desenvolvedor confirmou instalação e smoke tests iniciais. Adicionados setup:queues, teste de rollback e teste de redrive efetivo. Typecheck passou; 8 testes unitários passaram localmente. Aguardando execução do provisionamento e dos testes de integração no ambiente do desenvolvedor (rede local restrita nesta sessão).

TASK-01.03 — DONE: desenvolvedor confirmou execução bem-sucedida do provisionamento repetido e da suíte completa (12 testes esperados), incluindo rollback SQL e redrive. Listagem das três filas definitivas confirmada. Typecheck passou nesta sessão; testes de integração executados pelo desenvolvedor devido às restrições locais do agente.

TASK-01.04 — DONE: módulos Wagering, Messaging, Health e Config compostos no AppModule; configuração injetada e validada na inicialização. Typecheck e 8 testes unitários passaram com .env.example. Integrações externas já validadas pelo desenvolvedor na tarefa anterior, não reexecutadas nesta sessão. Sem novas dependências.

TASK-02.01 — DONE: Money imutável com Decimal.js (40 dígitos), validação de escala e moeda usando Intl.supportedValuesOf, limite NUMERIC(20,2), operações e serialização. Typecheck e 14 testes unitários passaram (6 novos de Money). Integrações externas não reexecutadas nesta tarefa.

TASK-02.02 — DONE: Wallet e WalletLedgerEntry com factories, abertura positiva/zero, movimentações com ledger correspondente, versão, reidratação e validações de saldo, moeda e limites. Typecheck e 22 testes unitários passaram (8 novos). Garantias de unicidade/atomicidade distribuída serão testadas na persistência; integrações não reexecutadas.

TASK-02.03 — DONE: WagerTransaction, FailureCode, factories, estados terminais, snapshot, validações de valor/referência e direção do ledger. Typecheck e 29 testes unitários passaram (7 novos). Orquestração, unicidade das reversões, retries e persistência pertencem às fases seguintes. Integrações não reexecutadas.

TASK-02.04 — DONE: InboxMessage, OutboxMessage, IntegrationEvent e quatro eventos obrigatórios com envelopes versionados, MoneyProps, identidade estável e Full Jitter configurável. Typecheck e 33 testes unitários passaram (4 novos). Publicação, persistência e concorrência serão implementadas posteriormente. Integrações não reexecutadas.

TASK-03.01 - BLOCKED: cinco modelos EntitySchema, configuração MikroORM e migration SQL 001 reversível, com chaves primárias, FKs e índices de consulta. Scripts migration:up/down criados; sem novas dependências. Typecheck e 34 testes unitários passaram. Teste de aplicação/reversão em schema isolado e precisão monetária bloqueado por EACCES na conexão PostgreSQL local (porta 5433); aguarda validação do desenvolvedor. Constraints financeiras, unicidade de negócio e privilégios ficam na TASK-03.02.

TASK-03.01 - DONE: desenvolvedor confirmou todos os testes, incluindo aplicação e reversão da migration em schema isolado e precisão monetária. Migration 001 aplicada no banco local; seis tabelas confirmadas, incluindo schema_migrations, com proprietário wager_migrator.

TASK-03.02 - BLOCKED: migration 002 reversível com constraints, índices únicos parciais, triggers de imutabilidade e privilégios por tabela; executor suporta múltiplas versões e reverte somente a última. Typecheck e 34 testes unitários passaram. Dois testes de integração bloqueados por EACCES na porta 5433; aguardando aplicação da migration e validação local.

TASK-03.02 - DONE: desenvolvedor confirmou os testes de integração e aplicação da migration 002.

TASK-03.03 - BLOCKED: contratos de repositórios, adaptadores MikroORM, mapeamentos explícitos e Unit of Work com fork isolado e transação compartilhada. Typecheck e 36 testes unitários passaram. Teste de integração dos cinco registros e rollback bloqueado por EACCES na porta 5433. Locking, reserva concorrente de identidade e workers permanecem nas tarefas específicas.

TASK-03.03 - DONE: desenvolvedor confirmou o teste de persistência e rollback dos cinco registros.

TASK-03.04 - BLOCKED: Unit of Work com READ COMMITTED, lock_timeout configurável, bloqueios pessimistas por carteira e transação, exigência de lock para atualização da carteira e retry integral com Full Jitter para SQLSTATE 40P01, 55P03 e 40001. Typecheck e 38 testes unitários passaram. Teste de concorrência e recuperação de lock timeout em schema isolado bloqueado por EACCES na porta 5433. Instrumentação de logs e métricas será integrada na fase 09.

TASK-03.04 - DONE: desenvolvedor confirmou validação do teste de concorrência e retry.

TASK-04.01 - BLOCKED: caso de uso CreateWallet e POST /wallets, validação de contrato e moeda, abertura positiva com OPENING e ledger, eventos Outbox atômicos, conflito de unicidade e módulo de persistência. Teste HTTP com PostgreSQL real bloqueado por EACCES na porta 5433. Aguardando validação local.

TASK-04.01 - Validação estática aprovada e 40 testes unitários passaram; corrigida tipagem do teste HTTP.

TASK-04.01 - DONE: desenvolvedor confirmou todos os testes, incluindo integração HTTP e PostgreSQL.

TASK-04.02 - BLOCKED: caso de uso GetWallet e GET /wallets/:walletId com validação de UUID, resposta monetária exata e WALLET_NOT_FOUND. Typecheck e 41 testes unitários passaram; teste HTTP ampliado para consulta de saldo zero, saldo máximo, inexistência e UUID inválido. Integração bloqueada por EACCES na porta 5433.

TASK-04.02 - DONE: desenvolvedor confirmou todos os testes de consulta HTTP.

TASK-05.01 - BLOCKED: validação compartilhada, SHA-256 canônico, reserva SQL ON CONFLICT DO NOTHING RETURNING, identificação de replay e conflitos e resposta baseada no snapshot. Typecheck e 44 testes unitários passaram. Integração PostgreSQL bloqueada por EACCES na porta 5433; processamento financeiro permanece na TASK-05.02.

TASK-05.01 - DONE: desenvolvedor confirmou teste de integração de idempotência.

TASK-05.02 - BLOCKED: ProcessWager compartilhado com lock da wallet, reserva de identidade, validações de contexto e referência, reversões, rejeições e persistência de saldo/ledger/resultado. Typecheck e 44 testes unitários passaram. Teste integrado dos cinco tipos, replay e pendência bloqueado por EACCES na porta 5433. Eventos Outbox das apostas serão integrados na TASK-05.03.

TASK-05.02 - DONE: desenvolvedor confirmou todos os testes de operações financeiras.

TASK-05.03 - BLOCKED: ProcessWager registra os quatro eventos na mesma Unit of Work financeira, preserva correlationId e evita duplicação em replay ou nova espera de referência. Typecheck e 44 testes unitários passaram; testes de integração de eventos, rollback por falha de Outbox e regressão financeira bloqueados por EACCES na porta 5433. Inbox permanece na fase 07.

TASK-05.03 - DONE: desenvolvedor confirmou testes de eventos e rollback.

TASK-05.04 - BLOCKED: teste integrado de concorrência com três instâncias independentes de MikroORM, duas apostas de 80 sobre saldo 100, 12 submissões idênticas, carteiras distintas, replay histórico e reconciliação SQL de saldo/ledger e eventos. Typecheck e 44 testes unitários passaram. Integração bloqueada por EACCES na porta 5433; cenários de 50 submissões e processos independentes ficam na fase 10.

TASK-05.04 - Correção: reserva SQL respeita schema configurado no ORM quando o EntityManager não possui override explícito, solucionando a causa da FK 23503 relatada no teste isolado. Typecheck e 45 testes unitários passaram, incluindo regressão de schema; integração aguarda nova execução local (EACCES nesta sessão).

TASK-05.04 - DONE: desenvolvedor confirmou aprovação do teste de concorrência após correção do schema.

TASK-06.01 - BLOCKED: POST /wagering/transactions com ProcessWager compartilhado, header Idempotency-Key, mapeamento HTTP por estado, filtro global e ponto de extensão AuthGuard (sem autenticação efetiva conforme decisão aprovada). Typecheck e 46 testes unitários passaram. Teste HTTP ampliado para sucesso, replay, conflito, rejeição, pendência e carteira inexistente; integração bloqueada por EACCES na porta 5433.

TASK-06.01 - DONE: desenvolvedor confirmou testes HTTP.

TASK-06.02 - BLOCKED: consultas por ID interno e identidade externa, ledger paginado por cursor Base64URL vinculado à wallet, ordenação createdAt/id, limite padrão 50 e máximo 100. Typecheck e 47 testes unitários passaram. Teste HTTP ampliado com paginação, inexistência e cursor inválido; conexão PostgreSQL bloqueada por EACCES.

TASK-06.02 - DONE: desenvolvedor confirmou testes de consultas e paginação.

TASK-06.03 - BLOCKED: POST reconciliation, consulta SQL única em READ COMMITTED sem lock financeiro, soma e diferença NUMERIC exatas, resposta fiel ao contrato, log e contador Prometheus de divergências. Typecheck e 48 testes unitários passaram. Testes HTTP de divergência e concorrência bloqueados por EACCES na porta 5433; exposição do registro de métricas fica na fase 09.

TASK-06.03 - DONE: desenvolvedor confirmou testes de reconciliação HTTP e concorrência.

TASK-07.01 - BLOCKED: consumidor SQS iniciado no bootstrap, validação e hash de Inbox, reserva atômica por consumerName/messageId, ProcessWager compartilhado e ACK após commit. Typecheck e 49 testes unitários passaram. Integração PostgreSQL/MiniStack bloqueada por EACCES na porta 5433. Backoff, classificação refinada de falhas, extensão de visibilidade e shutdown serão completados na TASK-07.02.

TASK-07.01 - DONE: desenvolvedor confirmou teste integrado SQS e Inbox.

TASK-07.02 - BLOCKED: classificação de falhas, retry de visibilidade com Full Jitter e receive count, extensão periódica, redrive nativo sem ACK indevido, registro FAILED condicionado à existência de transação não terminal e shutdown aguardando processamento antes de fechar ORM. Typecheck e 51 testes unitários passaram. Integrações SQS/PostgreSQL bloqueadas por EACCES nas portas 4566/5433; teste atualizado para verificar DLQ real.

TASK-07.02 - DONE: desenvolvedor confirmou testes de recuperação e DLQ.

TASK-08.01 - BLOCKED: publisher com SKIP LOCKED, lotes determinísticos, envio FIFO por aggregateId/eventId, confirmação após SQS, retry persistente sem descarte e shutdown. Typecheck e 51 testes unitários passaram. Teste integrado de publishers concorrentes e recuperação de confirmação perdida bloqueado por EACCES na porta 5433.

TASK-08.01 - DONE: desenvolvedor confirmou teste de publishers concorrentes e recuperação.

TASK-08.02 - BLOCKED: worker de referências pendentes com seleção sem lock, wallet antes de wager, revalidação do estado e agendamento, Full Jitter, TTL e códigos de expiração, eventos atômicos. Typecheck e 52 testes unitários passaram. Teste de entrega fora de ordem, expiração e concorrência bloqueado por EACCES na porta 5433.

TASK-08.02 - DONE: desenvolvedor confirmou testes do worker de referências.

TASK-09.01 - BLOCKED: logs JSON NestJS sem payload financeiro, identificadores de resultado HTTP/SQS, endpoints abertos health/live e health/ready com PostgreSQL e três filas SQS, timeouts e HTTP 503. Typecheck e 53 testes unitários passaram. Teste HTTP real bloqueado por EACCES na conexão local.

TASK-09.01 - DONE: desenvolvedor confirmou teste HTTP dos health checks.

TASK-09.02 - BLOCKED: endpoint /metrics, contadores e histogramas por status/origem, retries, contenção, divergências, gauges de estado persistido, DLQ e Outbox lag sem labels de alta cardinalidade. Typecheck e 54 testes unitários passaram; teste HTTP real bloqueado por EACCES. Gauges compartilhados documentados no ARCHITECTURE.md.

TASK-09.02 - DONE: desenvolvedor confirmou testes de métricas.

TASK-10.01 - BLOCKED: revisão de cobertura README seção 13: Money e Wallet (money/wallet.test), regras e moedas (wager-transaction/process-wager.test), idempotência (wager-idempotency.test), migrations/constraints (migrations/integrity.test), atomicidade (repositories/wager-events/sqs-consumer.test), redelivery/DLQ (sqs-consumer/sqs.test), publishers (outbox-publisher.test). Complementados conflitos unitários de identidade, referências incompatíveis/terminais, overflow, moeda e rollback conjunto Inbox/Wallet/Ledger/Outbox. Typecheck e 56 testes unitários passaram; testes de integração alterados bloqueados por EACCES na porta 5433. Cenários de 50 submissões, processos reais e reinício serão tratados em 10.02/10.03.

TASK-10.01 - DONE: desenvolvedor confirmou os testes adicionais de cobertura.

TASK-10.02 - BLOCKED: teste concorrente ampliado para 50 submissões e três processos Bun independentes com barreira de início e PID distintos, disputa de saldo, carteiras distintas, replay e reconciliação. Typecheck e 56 testes unitários passaram; fixture de processo executada com lote vazio com sucesso. Integração bloqueada por EACCES na porta 5433.

TASK-10.02 - DONE: desenvolvedor confirmou teste com 50 submissões e três processos independentes.

TASK-10.03 - BLOCKED: fixture de processo Bun recebe mensagem, confirma commit sem ACK e aguarda encerramento pelo teste; novo processo recebe reentrega e publica eventos persistidos. Teste inclui fila isolada indisponível, retry de publicação, reconciliação e identidade de eventos; referência ROLLBACK fora de ordem adicionada. Publishers concorrentes e DLQ já cobertos nas tarefas anteriores. Typecheck e 56 testes unitários passaram; integração bloqueada por EACCES na porta 5433.

TASK-10.03 - DONE: desenvolvedor confirmou testes de recuperação real e referências fora de ordem.

TASK-10.04 - BLOCKED: revisão de consistência dos cenários financeiros; acrescentada reconciliação explícita a testes de repositórios, idempotência, locks, eventos e HTTP (restauração somente da divergência artificial do schema de teste). Typecheck e suíte completa executados: 56 passaram, 20 falharam por EACCES em PostgreSQL/MiniStack/HTTP local, 76 testes em 38 arquivos. Os 20 testes de integração precisam passar juntos no ambiente do desenvolvedor antes da conclusão desta tarefa.

TASK-10.04 - DONE: desenvolvedor confirmou suíte completa de 76 testes e typecheck.

TASK-11.01 - DONE: README complementado com setup, configuração, migrations, filas, exemplos HTTP, testes, réplicas, observabilidade e limitações, preservando especificação original. ARCHITECTURE atualizado para versões, estrutura, métricas e resultados reais. Typecheck, 56 testes unitários e docker compose config --quiet passaram; suíte integrada confirmada pelo desenvolvedor na tarefa anterior e não reexecutada nesta alteração exclusivamente documental.
TASK-11.02 - BLOCKED: revisão final realizada sem mudanças no código da aplicação. Instalação congelada: Bun 1.4.5, 153 instalações verificadas, sem alterações de lockfile; typecheck, docker compose config --quiet e git diff --check passaram. Suíte final nesta sessão: 56 testes aprovados e 20 integrações bloqueadas por EACCES (PostgreSQL, MiniStack e HTTP local). A suíte de 76 testes já havia sido confirmada pelo desenvolvedor na TASK-10.04, sobre o mesmo código funcional; falta confirmação da última execução integrada.

### Checklist de entrega

| Requisito eliminatório | Evidência revisada |
|---|---|
| Dinheiro sem ponto flutuante | Money encapsula Decimal.js; NUMERIC(20,2) e strings; usos de Number limitados a contagem, tempo e configuração. |
| Saldo não negativo e concorrência | Lock pessimista por wallet, CHECK SQL e teste de duas apostas concorrentes. |
| Ausência de movimentações duplicadas | Identidades únicas, reserva atômica, snapshots e teste de 50 submissões. |
| Idempotência persistente | WagerTransaction e Inbox com constraints, sem cache local como garantia. |
| Múltiplas instâncias | Teste de três processos Bun independentes confirmado pelo desenvolvedor. |
| Eventos após commit | Outbox transacional e publisher SKIP LOCKED; testes de recuperação confirmados pelo desenvolvedor. |
| Ledger auditável | Triggers e privilégios de imutabilidade; reconciliação SQL sem alteração financeira. |
| Integrações reais | PostgreSQL e MiniStack em containers, sem substituir a infraestrutura por mocks. |

- Arquivos sensíveis: .env e node_modules ignorados; somente .env.example versionado. Busca de padrões comuns de tokens e chaves privadas nos arquivos versionados sem correspondências. Não representa auditoria de segurança completa.
- Limitações conhecidas: autenticação efetiva e diferenciais opcionais não implementados conforme escopo aprovado, entrega de eventos at-least-once, MiniStack não validado contra AWS real, métricas locais por instância e gauges compartilhados, ausência de teste de carga e validação de produção.
- Nenhum requisito eliminatório identificado como não atendido na revisão estática e nos resultados locais anteriormente confirmados. A consistência entre tabelas depende da unidade transacional e é verificada por reconciliação; não há correção automática.
- Não realizados commit, push, alteração de branch ou limpeza de dados pelo agente.

TASK-11.02 - DONE: desenvolvedor confirmou a última execução integral da suíte (76 testes aprovados, nenhuma falha). Revisão final e roadmap concluídos. Entrega remota não executada.

Validação manual 12.6 - PENDENTE: corrigida a classificação de indisponibilidade do PostgreSQL no filtro HTTP e consumidor SQS, incluindo erros encapsulados pelo driver. Typecheck e 59 testes unitários passaram; 20 testes de integração bloqueados por EACCES neste ambiente. Aguardando repetição da validação manual e execução integrada pelo desenvolvedor.

Validação manual 12.6 - DONE: desenvolvedor confirmou HTTP 503 durante indisponibilidade, recuperação e replay sem duplicidade; confirmou a suíte completa após a correção (79 testes).

Validação manual final - DONE: desenvolvedor confirmou as 14 etapas de testes manuais, incluindo reconciliação e observabilidade. README e ARCHITECTURE revisados para refletir os resultados e a classificação de falhas de infraestrutura. A revisão documental preservou o enunciado original; a instalação em ambiente limpo permanece como verificação final de entrega.
