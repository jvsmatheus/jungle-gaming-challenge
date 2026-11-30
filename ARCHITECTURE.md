# Arquitetura do projeto

Este documento registra minhas decisões de projeto e as características da implementação entregue. Os resultados das validações estão no ROADMAP.md.

## 1. Visão geral da arquitetura

### Decisão e justificativa

- Optei por um monólito modular em camadas, orientado a DDD, com inversão de dependências nas fronteiras de infraestrutura.
- Escolhi executar múltiplas instâncias da mesma aplicação, compartilhando PostgreSQL e SQS, para permitir escalabilidade horizontal sem introduzir transações distribuídas entre serviços.
- Priorizei a reutilização dos casos de uso entre HTTP, consumidores e workers, a testabilidade e a independência do domínio.

### Camadas e módulos

| Camada | Responsabilidade que defini |
|---|---|
| Domain | Entidades, value objects e invariantes, sem dependência de frameworks ou ORM. |
| Application | Orquestração dos casos de uso e contratos de dependências. |
| Infrastructure | Implementações de persistência, mensageria e transações. |
| Presentation | Controllers, contratos de entrada e delegação aos casos de uso; validações compartilhadas na aplicação. |

- Organizei o domínio financeiro no módulo wagering (wallets, transações, ledger e reconciliação), a integração de filas em messaging, os health checks em health, componentes realmente compartilhados em shared e configurações em config.
- Escolhi os módulos NestJS como pontos de composição e injeção de dependências. A aplicação depende do domínio e de contratos, e a infraestrutura implementa esses contratos.
- Mantive o domínio financeiro em um módulo para reduzir acoplamento entre módulos e facilitar a unidade transacional.

Estrutura implementada:

    src/
      main.ts
      app.module.ts
      modules/
        wagering/
          domain/
          application/
          infrastructure/
          presentation/
          wagering.module.ts
        messaging/
        health/
      shared/
      config/
    migrations/
    tests/
      unit/
      integration/
      fixtures/

### Alternativas e consequências

- Descartei camadas com dependência direta do ORM no domínio, arquiteturas hexagonal e Clean Architecture completas e microsserviços, por considerar desnecessário o acoplamento ou a complexidade adicional neste escopo.
- Aceitei escalar a aplicação como um todo e preservar cuidadosamente as fronteiras entre módulos. Não adotei CQRS ou Event Sourcing.

## 2. Escolhas tecnológicas

| Tecnologia | Versão utilizada | Justificativa da escolha |
|---|---|---|
| Bun | 1.4.5 | Runtime obrigatório, ferramentas integradas, compatibilidade e correções de segurança. |
| TypeScript | 5.9.3 (strict mode) | Identificação antecipada de erros de tipos. |
| NestJS | 12.6.3 | Modularização e injeção de dependências. |
| PostgreSQL | 18.7 | Maturidade, transações ACID, locks, constraints e precisão decimal. |
| MikroORM | 7.2.10 | Unit of Work, Identity Map e controle transacional explícitos. |
| AWS SDK | 3.1162.0, client-sqs | Cliente modular para integração com SQS. |
| MiniStack | 1.5.37 | Licença MIT e reprodução local sem tokens de licenciamento. |
| Decimal.js | 10.6.0 | Aritmética decimal encapsulada em Money. |
| @prometheus-io/client | 0.16.1 | Exposição padronizada de métricas, validada localmente com Bun. |
| Docker Compose | Estável | Ambiente isolado e reproduzível. |

- Preferi MikroORM a TypeORM pelo suporte explícito a Unit of Work e Identity Map; descartei LocalStack pela complexidade de licenciamento.
- Preferi fixar PostgreSQL 18 para manter a versão validada no ambiente local e Decimal.js a BigInt para evitar conversões manuais entre centavos e strings.
- Escolhi fixar versões e imagens, versionar bun.lock e package.json, usar instalações congeladas e externalizar configurações para facilitar a avaliação.
- Reconheço que Bun e MiniStack possuem limitações de compatibilidade e que Decimal.js acrescenta uma dependência. Validei as versões fixadas e a integração local durante o setup.

## 3. Modelagem do domínio

| Componente | Responsabilidade que defini |
|---|---|
| Money | Value Object imutável para dinheiro e moeda. |
| Wallet | Aggregate Root, saldo e versão. |
| WagerTransaction | Identidade, referências, estados e resultado da operação. |
| WalletLedgerEntry | Histórico financeiro imutável. |
| InboxMessage | Registro de mensagens recebidas. |
| OutboxMessage | Registro de eventos a publicar. |
| IntegrationEvent | Classe abstrata com subclasses concretas e envelope versionado. |

- Escolhi walletId como unidade de consistência e concorrência. Centralizei conceitualmente créditos e débitos na Wallet e deixei a coordenação entre entidades nos casos de uso.
- Evitei carregar todo o histórico na Wallet; consultas de referências e ledger são responsabilidades dos repositórios.
- Adotei factories estáticas, construtores não públicos e rehydrate separado para preservar invariantes sem repetir validações de transições em estados persistidos.
- Separei contratos de entrada e modelos de persistência do domínio; aceitei o custo dos mapeamentos explícitos em troca da independência do framework.
- Representei player, provider, game e round por identificadores, sem CRUDs adicionais.

### Ciclo de vida

- Considerei PENDING o estado inicial. Os estados PENDING e PENDING_REFERENCE podem alcançar PROCESSED, REJECTED ou FAILED; PENDING pode evoluir para PENDING_REFERENCE. A permanência em PENDING_REFERENCE durante uma nova tentativa não representa uma nova transição terminal.
- Preservei a imutabilidade dos estados terminais e do ledger para garantir previsibilidade e auditabilidade.

## 4. Persistência

- Escolhi cinco tabelas de negócio: wallets, wager_transactions, wallet_ledger_entries, inbox_messages e outbox_messages, além de schema_migrations para controle de versões. Adotei UUIDs para IDs internos, snake_case e TIMESTAMPTZ.
- Optei por NUMERIC(20,2) com moeda separada e conversão por strings entre persistência e Money. O limite positivo representável é 999999999999999999.99; escolhi precisão de 40 dígitos significativos no Decimal.js como margem conservadora para cálculos intermediários, sem ampliar o limite persistido. Optei por validar limites antes da persistência: INVALID_MONEY para entradas acima do limite e BALANCE_LIMIT_EXCEEDED para créditos que ultrapassem o saldo máximo.
- Optei pela validação estrita de duas casas decimais nos contratos monetários, conforme o desafio. Descartei normalizar entradas com escala inválida para evitar divergências entre HTTP e SQS.
- Escolhi migrations versionadas e reversíveis, executadas antes das réplicas, sem sincronização automática do schema.
- Optei por arquivos SQL de subida e descida executados pelo MikroORM, com registro de versões em schema_migrations e transação por execução. Mantive os relacionamentos como identificadores escalares nos modelos, com FKs no PostgreSQL, evitando carregamento implícito de entidades. Não adicionei dependências para migrations.

| Garantia | Mecanismo escolhido |
|---|---|
| Wallet única por player e moeda | UNIQUE |
| Saldo não negativo | CHECK |
| Identidades externas e chaves únicas por provedor | UNIQUE |
| Uma reversão direta PROCESSED por referência | Índice único parcial |
| Uma OPENING por wallet | Índice único parcial |
| Um lançamento por transação e wallet | UNIQUE |
| Aritmética do ledger | CHECK |
| Ledger imutável | Triggers contra UPDATE, DELETE e TRUNCATE, mais privilégios restritos |
| Transações terminais e identidades originais imutáveis | Triggers e privilégios restritos |
| Inbox única por consumidor e mensagem | UNIQUE |
| Evento Outbox único | PRIMARY KEY |

- Adotei FKs e NOT NULL conforme as relações e invariantes, além de índices compostos para identidades, paginação do ledger (wallet_id, created_at, id) e índices parciais para referências pendentes e eventos não publicados elegíveis.
- Escolhi combinar triggers e privilégios mínimos do usuário de aplicação, separado do usuário de migrations, para proteger a imutabilidade e impedir alterações destrutivas. Aceitei a configuração adicional em favor da auditabilidade.
- Aceitei o custo de escrita dos índices e o custo computacional de NUMERIC em troca de integridade e precisão.
- Optei por realizar a reconciliação em uma única consulta SQL em READ COMMITTED para comparar saldo e soma de créditos e débitos no mesmo snapshot. Descartei o bloqueio da Wallet durante a reconciliação para evitar contenção desnecessária e aproveitei a agregação do PostgreSQL para não carregar todo o histórico em memória, preservando precisão monetária.

## 5. Gerenciamento transacional

- Escolhi READ COMMITTED com pessimistic locking por walletId e constraints, pois uma leitura isolada não basta para impedir lost updates.
- Delimitei Unit of Work no caso de uso, com EntityManager.transactional() e contexto compartilhado entre repositórios, independente para cada operação concorrente.
- Defini a ordem Inbox (quando aplicável), Wallet e WagerTransaction. A validação de referências e as decisões financeiras ocorrem após obter a proteção da Wallet.
- Agrupei Wallet, WagerTransaction, ledger, Inbox e Outbox na mesma transação. Rejeições de negócio e pendências são resultados persistidos; falhas de atomicidade provocam rollback SQL.
- Separei ACK, publicação e backoff da transação financeira. Deadlocks e lock timeouts são transitórios, com retry integral em novo contexto.
- Mantive version como indicador da evolução do saldo, não como lock otimista.
- Descartei optimistic locking devido aos retries adicionais e atualização atômica condicionada pela concentração das regras na persistência. SERIALIZABLE acrescentaria abortos sem necessidade demonstrada.
- Aceitei a serialização de operações da mesma Wallet e a possível contenção, preservando paralelismo entre wallets distintas.

## 6. Idempotência

- Escolhi WagerTransaction como registro de idempotência para evitar outra tabela e coordenação transacional adicional.
- Adotei unicidade por (providerId, idempotencyKey) e (providerId, externalTransactionId), com reserva atômica por INSERT ON CONFLICT DO NOTHING RETURNING.
- Diferenciei replay de conflito consultando ambas as identidades, sem selecionar arbitrariamente registros distintos.
- Escolhi SHA-256 sobre JSON canônico para comparar payloads independentemente da ordem de propriedades e do transporte. Incluí providerId, externalTransactionId, playerId, walletId, roundId, gameId, kind, money.amount, money.currency e referenceExternalTransactionId.
- Defini ordenação recursiva de chaves, dinheiro com duas casas, UUIDs contratuais em minúsculas, opcionais ausentes como null e preservação dos identificadores externos. Excluí chave de idempotência e metadados de transporte. A validação precede a canonicalização.
- Preferi snapshot de resultado na própria transação à reconstrução pelo ledger, que não atende uniformemente operações sem movimentação.

| Situação | Resultado escolhido |
|---|---|
| Mesmo provider, chave e payload | Replay |
| Mesma chave no provider, payload distinto | 409 |
| Mesma identidade externa, outra chave | 409 |
| Provedores distintos, mesma chave | Operações independentes |
| Replay pendente | Estado persistido atual |
| Replay terminal | Snapshot imutável, saldo original quando aplicável |

- Aceitei o custo de armazenamento e a necessidade de preservar compatibilidade do algoritmo de hash ao evoluir o sistema.

## 7. Mensageria

- Escolhi AWS SQS FIFO via MiniStack, com filas wager-transactions.fifo, wager-transactions-dlq.fifo e wager-events.fifo. Separei comandos de eventos para evitar confundir entradas e saídas.
- Adotei walletId como MessageGroupId e identificadores estáveis da mensagem/eventId como MessageDeduplicationId, sem depender da FIFO para correção.
- Escolhi Inbox persistente por (consumerName, messageId), reutilização do caso de uso HTTP e ACK após commit. Pendências de referência passam ao worker agendado.
- Escolhi comparar hashes da Inbox incluindo idempotencyKey, separadamente do hash de negócio, para distinguir reentregas legítimas de conflitos de integração. Duplicatas idênticas recebem ACK sem novos efeitos; conflitos INBOX_MESSAGE_CONFLICT seguem DLQ, preservando o registro original.
- Adotei Transactional Outbox e SELECT FOR UPDATE SKIP LOCKED para distribuir publicações concorrentes. O evento é marcado publicado somente após confirmação do SQS e conserva seu eventId em retries.
- Escolhi lotes pequenos e timeout nas chamadas externas, aceitando locks apenas na Outbox durante a publicação, nunca na Wallet.
- Descartei publicação direta após commit pelo risco de perda, SNS pela ausência de fan-out obrigatório e leases pela complexidade adicional. Não implementei consumidores de eventos externos no escopo planejado.

### Recuperação

| Política | Backoff inicial | Máximo | Limite |
|---|---:|---:|---|
| SQL | 100 ms | 1 s | 3 tentativas totais |
| SQS | 2 s | 60 s | 5 recebimentos |
| Referências | 1 s | 60 s | TTL 15 min |
| Outbox | 1 s | 60 s | Sem descarte |

- Escolhi exponential backoff com Full Jitter para reduzir tentativas sincronizadas, lock timeout de 2 s, visibility timeout inicial de 30 s extensível, long polling de 20 s, workers a cada 1 s e lote Outbox até 10.
- Optei por selecionar candidatos a reprocessamento sem lock inicial e revalidar status, TTL e nextAttemptAt sob o lock da Wallet, numa unidade transacional por operação. Descartei reservas adicionais e aceitei seleções redundantes para preservar a ordem dos bloqueios sem duplicar efeitos financeiros.
- Adotei parâmetros configuráveis por serem hipóteses iniciais a validar. Preservei eventos pendentes após falhas e previ graceful shutdown, concluindo mensagens ou devolvendo visibilidade.
- Reconheço que at-least-once admite duplicatas e que publishers concorrentes não garantem a ordem cronológica original.

## 8. Tratamento de erros

- Separei FailureCode (resultado persistido) de ErrorCode (contrato e fronteiras), com enums estáveis e Global Exception Filter no NestJS.
- Escolhi preservar correlationId, evitar detalhes internos nas respostas e distinguir falhas recuperáveis de rejeições definitivas.
- Separei falhas de conexão e indisponibilidade do PostgreSQL da contenção transacional. As primeiras retornam HTTP 503 ou permitem reentrega SQS, sem incrementar métricas de conflitos de locks. Incluí erros de conexão encapsulados pelo driver na classificação.
- Mantive o retry SQL automático para contenção com rollback conhecido. Uma desconexão durante o commit pode deixar o resultado incerto; nesse caso, o reenvio com a mesma identidade idempotente evita duplicidade.

| HTTP | Uso escolhido |
|---|---|
| 200 | Consultas, reconciliação e submissões processadas |
| 201 | Wallet criada |
| 202 | Submissão pendente |
| 400 | Contrato inválido |
| 404 | Recurso inexistente |
| 409 | Conflito |
| 422 | Submissão rejeitada pelo negócio |
| 500 | Falha permanente ou inesperada |
| 503 | Falha transitória |

| FailureCode | Estado |
|---|---|
| INSUFFICIENT_FUNDS | REJECTED |
| REVERSAL_INSUFFICIENT_FUNDS | REJECTED |
| ZERO_AMOUNT_NOT_ALLOWED | REJECTED |
| BALANCE_LIMIT_EXCEEDED | REJECTED |
| CURRENCY_MISMATCH | REJECTED |
| WALLET_PLAYER_MISMATCH | REJECTED |
| REFERENCE_NOT_FOUND | REJECTED |
| REFERENCE_PROCESSING_TIMEOUT | REJECTED |
| REFERENCE_REJECTED | REJECTED |
| REFERENCE_FAILED | REJECTED |
| INVALID_REFERENCE_KIND | REJECTED |
| REFERENCE_CONTEXT_MISMATCH | REJECTED |
| REFERENCE_AMOUNT_MISMATCH | REJECTED |
| REFERENCE_ALREADY_REVERSED | REJECTED |
| SELF_REFERENCE_NOT_ALLOWED | REJECTED |
| PROCESSING_RETRIES_EXHAUSTED | FAILED |
| PERMANENT_PROCESSING_FAILURE | FAILED |

| ErrorCode | HTTP |
|---|---:|
| INVALID_PAYLOAD | 400 |
| INVALID_MONEY | 400 |
| INVALID_TRANSACTION_KIND | 400 |
| REFERENCE_REQUIRED | 400 |
| INVALID_PROVIDER_ID | 400 |
| MISSING_IDEMPOTENCY_KEY | 400 |
| INVALID_CURSOR | 400 |
| UNSUPPORTED_CURRENCY | 400 |
| WALLET_NOT_FOUND | 404 |
| TRANSACTION_NOT_FOUND | 404 |
| IDEMPOTENCY_CONFLICT | 409 |
| EXTERNAL_TRANSACTION_CONFLICT | 409 |
| WALLET_ALREADY_EXISTS | 409 |
| INTERNAL_ERROR | 500 |
| SERVICE_UNAVAILABLE | 503 |
| INBOX_MESSAGE_CONFLICT | Somente SQS |

- Defini erros de interface com code, message e correlationId; resultados financeiros com transactionId, status, failureCode quando aplicável, balance quando disponível e idempotentReplay.
- Escolhi preservar o mapeamento de submissões terminais em replays; consultas de transações retornam o recurso sem alterar seu estado.
- No SQS, escolhi ACK após commit para resultados processados, rejeitados, pendentes de referência e replays válidos de resultados aceitos; falhas transitórias seguem redelivery, contratos inválidos, conflitos e falhas permanentes seguem DLQ. Registros FAILED serão auditáveis quando a persistência for possível.
- Optei por distinguir falhas de transporte de estados financeiros persistidos: nem toda mensagem representa uma transação aceita. Escolhi preservar mensagens não processadas na DLQ quando não for possível registrar FAILED em uma transação não terminal existente. Descartei persistência preventiva independente para evitar pendências abandonadas. Preservei estados terminais e condicionei a confirmação de FAILED ao commit.
- Reconheço que uma classificação incorreta pode ocasionar retries inadequados; falha transitória não representa rejeição de negócio.

## 9. Decisões de negócio

### Escopo monetário

- Restringi a operação a BRL e mantive o domínio multi-moeda para reduzir escopo sem inviabilizar expansão. Descartei câmbio.

### Valor zero e abertura

- Rejeitei zero em BET, WIN, REFUND e ROLLBACK para evitar movimentos sem efeito. Mantive LOSS não negativo e abertura com saldo zero sem ledger.
- Reservei INTERNAL como providerId de OPENING, com externalTransactionId e idempotencyKey determinísticos opening:{walletId}. Evitei tabela exclusiva e permiti ausência de roundId/gameId apenas em OPENING.
- Escolhi persistir a abertura positiva e o crédito atomicamente com a Wallet, na versão inicial 1.

### Reversões

- Limitei a uma reversão direta PROCESSED por referência, independentemente de REFUND ou ROLLBACK, para evitar dupla compensação.
- Mantive ROLLBACK de REFUND, sem restabelecer direito de reversão da aposta original. Aceitei restringir sequências possíveis em troca de auditoria e unicidade mais simples.

### Referências

- Escolhi aguardar referências inexistentes ou pendentes e rejeitar incompatibilidades definitivas ou estados terminais inválidos.
- Defini TTL configurável de 15 minutos por ausência de dados reais de entrega.
- Mantive WIN sem referência válido e exigi validação quando informada, aceitando eventual latência adicional. A igualdade de valores é exclusiva das reversões.

### Identidade e escopo

- Preferi conflito a replay quando outra chave identifica a mesma operação externa, para preservar a semântica da chave.
- Não incluí gerenciamento de jogos, jogadores, provedores e rodadas, reversões parciais nem correções silenciosas de divergências.

## 10. Observabilidade

- Escolhi logger nativo NestJS em JSON e correlationId, messageId, transactionId, walletId e providerId quando aplicáveis. Excluí payloads financeiros completos e dados sensíveis.
- Escolhi @prometheus-io/client 0.16.1, sucessor de prom-client, com registro explícito de métricas em GET /metrics. Evitei collectDefaultMetrics() pelas limitações de compatibilidade das APIs Node.js no Bun.
- Separei GET /health/live (processo) de GET /health/ready (PostgreSQL e SQS, 503 quando indisponíveis).
- Descartei OpenTelemetry, Prometheus Server e Grafana na entrega inicial para reduzir configuração. Reconheço que as métricas são por instância e que correlationId não substitui tracing.

| Métrica | Tipo | Finalidade |
|---|---|---|
| wager_transactions_total | Counter | Transações por status |
| wager_duplicates_total | Counter | Duplicatas |
| wager_retries_total | Counter | Retries |
| wager_retry_exhausted_total | Counter | Tentativas esgotadas |
| wager_dlq_messages | Gauge | Mensagens DLQ |
| wager_persisted_transactions | Gauge | Estados persistidos |
| wager_metric_source_up | Gauge | Disponibilidade das fontes |
| wager_lock_conflicts_total | Counter | Conflitos de lock |
| wager_outbox_lag_seconds | Gauge | Idade do evento pendente mais antigo |
| wager_processing_duration_seconds | Histogram | Latência |
| wallet_reconciliation_divergences_total | Counter | Divergências |

- Evitei IDs individuais como labels para limitar cardinalidade. A compatibilidade da biblioteca foi validada em testes locais.

## 11. Autenticação

- Optei por não implementar autenticação nesta entrega, conforme permitido pelo desafio, para priorizar integridade financeira.
- Escolhi um ponto de extensão AuthGuard explícito no código implementado. Em produção, considero um IdP externo com OAuth 2.0/OIDC e associação da identidade autenticada às operações autorizadas.
- Descartei Keycloak e Zitadel nesta etapa pelo custo adicional e autenticação própria por contrariar o escopo.
- Mantive health checks abertos e tratei o canal SQS como interno, sem dispensar validações de domínio.
- Reconheço que providerId informado não prova identidade e que a aplicação sem autenticação não está apta à exposição pública.

## 12. Trade-offs e limitações

- Priorizei simplicidade, precisão financeira, testabilidade e reprodutibilidade sobre escalabilidade independente e throughput máximo.
- Aceitei PostgreSQL central, contenção por carteira, saldo materializado com obrigação de reconciliação e custo de snapshots e índices.
- Reconheço duplicatas e possíveis eventos fora da ordem de criação, bem como locks temporários na Outbox e necessidade de recuperação após falhas.
- Reconheço diferenças entre MiniStack e AWS real, compatibilidade do Bun validada localmente, mas não em produção e ausência de autenticação efetiva e observabilidade centralizada.
- Considero estas decisões adequadas ao desafio, mas não suficientes para afirmar prontidão de produção.

### Validação e limitações remanescentes

- Validei 79 testes no ambiente local de desenvolvimento (59 unitários e 20 de integração), incluindo concorrência em três processos, recuperação após commit sem ACK, idempotência e reconciliação. Os resultados de integração foram confirmados no ambiente local, pois o ambiente do agente de desenvolvimento restringia conexões de rede (EACCES).
- Concluí 14 etapas de validação manual, incluindo indisponibilidade do PostgreSQL e do SQS, recuperação automática, referências pendentes e expiração, reconciliação e observabilidade. Corrigi a classificação de indisponibilidade do PostgreSQL identificada durante esses testes e confirmei o comportamento após a correção. Não realizei teste de carga nem validação em AWS real.

### Paginação do ledger

- Adotei paginação por chave composta (createdAt, id) em ordem decrescente, com cursor Base64URL vinculado à carteira. Escolhi limite padrão 50 e máximo 100 para limitar o custo das consultas. O cursor é opaco, não constitui autorização e evita duplicações causadas por deslocamento de páginas.

### Métricas persistidas e locais

- Diferenciei contadores locais de submissões e retries dos gauges consultados no PostgreSQL e no SQS durante a coleta. Os gauges de estado persistido, tamanho aproximado da DLQ e idade da Outbox representam recursos compartilhados; não devem ser somados entre réplicas. Sinalizei a disponibilidade de cada fonte para distinguir valores antigos de uma coleta atualizada.
