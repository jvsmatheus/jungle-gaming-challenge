# AGENTS.md

## 1. Project Context

- Desenvolver um processador financeiro distribuído de transações de apostas de múltiplos provedores.
- Gerenciar wallets, transações financeiras, ledger auditável e eventos de integração.
- Reutilizar os mesmos casos de uso para HTTP e SQS.
- Garantir integridade diante de concorrência, duplicidade, entrega fora de ordem e falhas.
- Não implementar jogos, probabilidades, cálculo de prêmios ou funcionalidades externas ao escopo financeiro.
- Priorizar requisitos obrigatórios sobre diferenciais opcionais, na ordem: correção financeira, concorrência, idempotência, mensageria e recuperação, arquitetura, testes, observabilidade e documentação.

### Sources of Truth

- README.md: requisitos oficiais; prevalece em caso de conflito.
- AGENTS.md: instruções de desenvolvimento.
- ARCHITECTURE.md: decisões aprovadas, justificativas, alternativas e limitações.
- ROADMAP.md: etapas, critérios de aceitação e progresso.
- Consultar o README para detalhes não consolidados aqui.

## 2. Technology Stack

| Tecnologia | Versão |
|---|---|
| Bun (runtime, package manager, test runner) | 1.4.5 |
| TypeScript | strict mode |
| NestJS | 12.6.3 |
| PostgreSQL | 18.7 |
| MikroORM | 7.2.x |
| AWS SDK | v3 (@aws-sdk/client-sqs) |
| MiniStack | 1.5.x |
| Decimal.js | versão estável a definir |
| Docker Compose | ambiente local |

- Validar compatibilidade no setup; fixar versões exatas pendentes.
- Não substituir tecnologias ou adicionar dependências sem justificativa e aprovação.
- Manter domínio independente do NestJS e ORM.
- Utilizar bibliotecas compatíveis com Bun e migrations versionadas e reversíveis.

### Type Safety

- Manter strict: true; não desabilitar verificações para contornar erros.
- Não utilizar any sem justificativa.
- Validar dados externos em runtime; tipagem estática não substitui validação.
- Executar tsc --noEmit e testes antes de concluir tarefas.

### Dependency Management and Reproducibility

- Usar exclusivamente Bun para dependências e testes; declarar bun@1.4.5 em packageManager.
- Versionar package.json e bun.lock sincronizados; não editar lockfile manualmente.
- Usar bun install --frozen-lockfile em Docker e CI.
- Fixar versões de imagens Docker; evitar latest e versões pré-release.
- Priorizar maturidade e compatibilidade; alinhar pacotes interdependentes.
- Não atualizar dependências sem necessidade justificada.
- Não versionar node_modules.

### Environment Configuration

- Externalizar endpoints, credenciais, conexões e parâmetros operacionais por variáveis de ambiente.
- Validar configurações na inicialização.
- Versionar .env.example sem segredos; não versionar .env real.

## 3. Domain Rules and Invariants

### Money and Currency

- Encapsular Decimal.js exclusivamente em Money, imutável; operações retornam novas instâncias.
- Nunca representar dinheiro com number, float ou double, inclusive em conversões.
- Exigir strings decimais com exatamente duas casas nos contratos de entrada e saída; rejeitar NaN, Infinity, notação científica, strings vazias, entradas negativas e escala diferente de duas casas, sem normalização ou arredondamento. Retornar INVALID_MONEY para violações de formato antes da canonicalização.
- Permitir zero e valores negativos internos necessários à aritmética.
- Persistir em NUMERIC; reidratar sem conversão para number.
- Persistir valores monetários em NUMERIC(20,2) e configurar Decimal.js com precisão de 40 dígitos significativos. Validar limites antes da persistência; entradas acima do limite retornam INVALID_MONEY e créditos que excedam o saldo máximo são REJECTED com BALANCE_LIMIT_EXCEEDED. Não arredondar, truncar ou limitar valores silenciosamente.
- Validar ISO-4217 e impedir aritmética entre moedas distintas.
- Restringir operações a BRL na aplicação, centralizando a validação; manter domínio e persistência multi-moeda.
- Exigir correspondência de moeda entre operação, wallet e referência; testar conflitos. Não implementar câmbio.

### Wallet and Ledger

- Wallet é Aggregate Root; unicidade por (playerId, currency), saldo nunca negativo.
- Permitir saldo inicial zero; versão inicial 1, incrementada somente por alterações posteriores de saldo.
- Toda movimentação possui um lançamento correspondente e vice-versa; no máximo um lançamento por transação e wallet.
- Proteger o ledger contra UPDATE, DELETE e TRUNCATE; impedir alterações e exclusões de transações terminais e alterações nas identidades e payloads originais. Permitir transições somente em estados não terminais.
- Validar balanceBefore +/- money = balanceAfter.
- Reconciliar saldo materializado e ledger em uma única consulta SQL com snapshot consistente em READ COMMITTED, sem locks financeiros. Somar créditos e débitos preservando precisão na agregação e diferença; sinalizar divergências na resposta, logs e métricas, sem modificar registros financeiros.
- Não gerar ledger, incrementar versão ou emitir WalletBalanceChanged sem alteração de saldo.
- Usar construtores private/protected e factories explícitas; rehydrate reconstrói estado persistido sem revalidar transições.

### WagerTransaction

| Kind | Efeito | Referência |
|---|---|---|
| OPENING | Crédito inicial | Proibida |
| BET | Débito | Não exigida |
| WIN | Crédito | BET opcional |
| LOSS | Nenhum | Não exigida |
| REFUND | Crédito | BET obrigatória |
| ROLLBACK | Inverso | BET, WIN ou REFUND obrigatória |

- Exigir valor positivo em BET, WIN, REFUND e ROLLBACK; rejeitar zero com failureCode estável.
- LOSS aceita valores não negativos e não altera saldo, versão ou ledger.
- Rejeitar BET ou reversão que produziria saldo negativo, com códigos distintos.
- REJECTED e FAILED não movimentam dinheiro.

### Opening Identity

- Gerar OPENING apenas no caso de uso de criação de wallet com saldo positivo; persistir wallet, OPENING e CREDIT atomicamente.
- Saldo inicial zero não gera OPENING ou ledger.
- Proibir submissão direta de OPENING ou providerId INTERNAL via HTTP/SQS.
- Reservar INTERNAL para operações internas; usar UUID como ID interno e opening:{walletId} como externalTransactionId e idempotencyKey.
- Gerar hash a partir dos dados de negócio da abertura; permitir ausência de roundId/gameId exclusivamente em OPENING.
- Proibir referências de/para OPENING.
- Garantir no máximo uma OPENING por wallet via índice único parcial; criação duplicada de wallet retorna conflito.

### Transaction Lifecycle and References

- PENDING: aceita, ainda não aplicada; PENDING_REFERENCE: aguardando referência.
- PROCESSED, REJECTED e FAILED são terminais; proibir novas transições e preservar resultados/códigos.
- Definir transições explícitas; não afirmar persistência sem confirmação.
- Resolver referências por (providerId, referenceExternalTransactionId); exigir mesmo provider, player, wallet, moeda e rodada.
- WIN sem referência é permitido; se informada, exigir BET PROCESSED e aplicar regras gerais.
- Exigir referência PROCESSED em operações dependentes; aguardar referências ausentes ou pendentes em PENDING_REFERENCE.
- Rejeitar incompatibilidades definitivas imediatamente, inclusive referências REJECTED/FAILED.
- Reprocessar via worker agendado com TTL e backoff; após expiração, rejeitar e emitir evento, distinguindo ausência de timeout de processamento.
- Selecionar candidatos elegíveis sem lock inicial; processar cada operação em unidade transacional independente, bloqueando a Wallet antes da WagerTransaction. Recarregar e revalidar status, TTL e nextAttemptAt sob lock; ignorar operações terminais ou inelegíveis e persistir reagendamento e transições atomicamente.
- Exigir valores iguais somente em REFUND/ROLLBACK; proibir reversões parciais.
- Permitir no máximo uma reversão direta PROCESSED por referência, independentemente do tipo; garantir no schema.
- Permitir ROLLBACK de REFUND, mas não de ROLLBACK.
- Reversões REJECTED/FAILED não contam; rollback de REFUND não restaura direito de reverter o BET original.

### Idempotency and Result Snapshot

- Usar WagerTransaction como registro persistente de idempotência, sem tabela adicional.
- Exigir Idempotency-Key em HTTP e idempotencyKey em SQS.
- Garantir unicidade por (providerId, idempotencyKey) e (providerId, externalTransactionId); IDs/chaves iguais entre provedores são permitidos.
- Mesma chave e payload no mesmo provider: replay; mesma chave com payload diferente ou mesma identidade externa com outra chave: conflito HTTP 409.
- Reservar identidades atomicamente via INSERT ON CONFLICT DO NOTHING RETURNING; distinguir conflitos consultando ambas as identidades, sem escolher arbitrariamente registros distintos.
- Não gerar nova transação ou movimentação por replay/conflito.
- Persistir snapshot de resultado de negócio na WagerTransaction, independente do contrato HTTP.
- Retornar estado persistido enquanto pendente; consolidar snapshot imutável ao atingir estado terminal.
- Preservar saldo observado no processamento original, sem consultar saldo atual para compor replay; sinalizar idempotentReplay.

### Payload Canonicalization

- Validar contrato antes de calcular SHA-256 sobre JSON canônico; ordenar propriedades recursivamente.
- Incluir exclusivamente providerId, externalTransactionId, playerId, walletId, roundId, gameId, kind, money.amount, money.currency e referenceExternalTransactionId.
- Serializar dinheiro com duas casas; normalizar campos UUID válidos para minúsculas e opcionais ausentes para null.
- Preservar identificadores externos; validar enums e moedas estritamente; não corrigir entradas inválidas por normalização.
- Excluir idempotencyKey, messageId, correlationId, occurredAt, IDs internos gerados e metadados de transporte.
- Usar o mesmo algoritmo em HTTP e SQS.

### Failure Codes

- Centralizar FailureCode (REJECTED/FAILED) e ErrorCode (contrato, conflitos, recursos inexistentes e infraestrutura) em enums distintos, UPPER_SNAKE_CASE.
- Exigir failureCode em REJECTED e FAILED; não atribuir código terminal a pendências nem alterá-lo após estado terminal.
- Distinguir INSUFFICIENT_FUNDS de REVERSAL_INSUFFICIENT_FUNDS.
- Diferenciar falhas transitórias, permanentes e rejeições de negócio; não expor exceções internas nem usar mensagens como códigos.
- WALLET_NOT_FOUND e UNSUPPORTED_CURRENCY são ErrorCodes; não criar transações apenas para erros de contrato/conflitos.
- Não criar WagerTransaction exclusivamente para mensagens inválidas nem persistir FAILED para falhas transitórias. Registrar FAILED em falhas permanentes quando existir transação não terminal e a persistência estiver disponível; confirmar o commit antes de afirmar persistência. Preservar estados terminais e mensagens não processadas pela política de DLQ, sem presumir que toda mensagem na DLQ possui WagerTransaction.
- Consultar catálogo e mapeamento HTTP no ARCHITECTURE.md.

### Distributed Consistency and Transaction Management

- Usar READ COMMITTED, pessimistic locking por walletId e constraints PostgreSQL; garantir correção com três ou mais instâncias.
- Bloquear wallet antes de ler saldo para decisões financeiras; manter lock até commit/rollback.
- Permitir paralelismo de wallets distintas; não usar locks globais, memória local como garantia, FIFO como garantia exclusiva ou read-calculate-update desprotegido.
- Aplicar unicidade, imutabilidade e não negatividade no schema. Separar o usuário da aplicação do usuário de migrations, com privilégios mínimos e sem TRUNCATE, alterações de schema ou desativação de triggers.
- Delimitar transações no caso de uso com Unit of Work e EntityManager.transactional(); compartilhar contexto transacional entre repositórios, sem transações independentes ou Identity Map compartilhado entre operações concorrentes.
- Persistir WagerTransaction, Wallet, Ledger, Inbox (quando aplicável) e Outbox atomicamente.
- Confirmar rejeições e pendências de negócio sem movimentar saldo; rollback em falhas de atomicidade.
- Manter transações financeiras curtas e ordem consistente de locks; não executar chamadas externas, ACK ou espera de backoff dentro delas.
- Tratar deadlock/lock timeout como transitórios; rollback e retry integral com nova unidade de trabalho e dados atualizados; medir contenção e retries.

### Inbox and Outbox

- Inbox persistente por (consumerName, messageId), com payloadHash; ACK somente após commit.
- Comparar o hash da Inbox, que inclui idempotencyKey e é distinto do hash de negócio. Confirmar duplicatas idênticas sem repetir efeitos; messageId repetido com conteúdo divergente é INBOX_MESSAGE_CONFLICT, segue DLQ e preserva o registro original.
- Reutilizar caso de uso HTTP; suportar redelivery, DLQ e graceful shutdown (concluir mensagens em andamento ou devolver visibilidade).
- ACK após persistir PROCESSED, REJECTED, PENDING_REFERENCE ou confirmar replay válido; falhas transitórias permitem reentrega, permanentes seguem DLQ.
- Outbox transacional: registrar eventos junto às alterações, publicar somente após commit financeiro.
- Coordenar publishers com SELECT FOR UPDATE SKIP LOCKED, lotes pequenos, ordenação determinística, somente eventos pendentes elegíveis.
- Aplicar timeout nas chamadas SQS; marcar publicado apenas após confirmação; não adquirir locks financeiros durante publicação.
- Preservar eventId em retries; admitir duplicatas, recuperar eventos após falhas e nunca descartar eventos confirmados.
- Eventos: WagerTransactionProcessed (inclusive LOSS), WagerTransactionRejected, WalletBalanceChanged (somente mudança efetiva), WagerTransactionPendingReference.
- Usar classe abstrata IntegrationEvent e subclasses por evento; envelope versionado com MoneyProps, não Money.

### Retry and Backoff

- Políticas independentes com exponential backoff e Full Jitter; externalizar parâmetros, persistir estado de retry dos workers e não repetir rejeições terminais.

| Política | Inicial | Máximo | Limite |
|---|---|---|---|
| SQL | 100ms | 1s | 3 tentativas totais |
| SQS | 2s | 60s | 5 recebimentos |
| Referências | 1s | 60s | TTL 15min |
| Outbox | 1s | 60s | Sem descarte |

- Lock timeout 2s; visibility timeout inicial 30s (estender quando necessário); long polling 20s.
- Workers com intervalo de 1s; lote Outbox de até 10 eventos.
- Após retries SQL: HTTP 503, SQS redelivery ou reagendamento do worker, conforme origem.
- Registrar logs/métricas de falhas, tentativas esgotadas e outbox lag.

### Architecture Documentation

- Registrar decisões aprovadas, justificativas, alternativas, trade-offs e limitações no ARCHITECTURE.md, incluindo versões, Money, idempotência, canonicalização, OPENING, reversões, BRL, erros, locks, transações, Inbox/Outbox e retry.
- Preservar os requisitos de contratos, observabilidade e testes obrigatórios do README; não substituir PostgreSQL e SQS por mocks nos testes de integração.


## 4. Guardrails

### Scope and Simplicity

- Implementar somente o escopo da tarefa solicitada.
- Priorizar requisitos obrigatórios sobre funcionalidades opcionais.
- Evitar overengineering, abstrações prematuras e complexidade desnecessária.
- Não duplicar regras de negócio.
- Não realizar refatorações fora do escopo sem aprovação.
- Não utilizar soluções temporárias que comprometam as invariantes do sistema.

### Decision Making

- Respeitar as decisões aprovadas no ARCHITECTURE.md.
- Não inventar requisitos ou assumir regras de negócio ambíguas.
- Apresentar alternativas, vantagens, desvantagens e recomendação para decisões relevantes.
- Solicitar aprovação antes de alterar arquitetura, stack, dependências, regras de negócio ou contratos públicos.
- Tomar decisões locais de implementação sem aprovação quando respeitarem os padrões estabelecidos.

### Code Integrity

- Preservar alterações existentes realizadas pelo desenvolvedor.
- Não remover funcionalidades ou testes para contornar falhas.
- Não enfraquecer validações, constraints ou tipagem para fazer testes passarem.
- Não ocultar erros, limitações ou requisitos não atendidos.
- Não afirmar que código funciona sem executar as validações disponíveis.
- Consultar documentação oficial quando houver dúvidas sobre APIs, versões ou comportamento das tecnologias.

### Security

- Não versionar credenciais, tokens ou dados sensíveis.
- Não registrar payloads financeiros completos ou dados sensíveis em logs.
- Não utilizar serviços AWS reais no ambiente local ou nos testes.
- Não executar operações destrutivas sem autorização.

### Version Control

- Produzir alterações pequenas, coesas e revisáveis.
- Utilizar Conventional Commits.
- Escrever mensagens de commit em inglês.
- Não executar commits, pushes ou alterações de branches sem autorização.
- Nunca enviar alterações ao repositório original do desafio.

## 5. Coding Standards

### Naming Conventions

- Escrever código e identificadores em inglês.
- Escrever comentários, documentação e explicações em português.
- Utilizar PascalCase para classes, interfaces, enums e tipos.
- Utilizar camelCase para métodos, propriedades e variáveis.
- Utilizar UPPER_SNAKE_CASE para constantes e códigos de falha.
- Utilizar kebab-case para arquivos e diretórios.
- Utilizar snake_case para tabelas e colunas do PostgreSQL.
- Preferir nomes descritivos a abreviações.

### Design Principles

- Aplicar SOLID, KISS, DRY e YAGNI pragmaticamente.
- Priorizar legibilidade sobre concisão excessiva.
- Manter classes e métodos com responsabilidades bem definidas.
- Preferir composição a herança, quando apropriado.
- Evitar abstrações sem necessidade concreta.
- Evitar magic numbers e strings que representem regras de negócio.

### Domain Modeling

- Encapsular estado e regras de negócio nas entidades e value objects.
- Utilizar construtores privados ou protegidos e factories estáticas.
- Separar criação de entidades da reidratação.
- Não expor setters públicos que permitam violar invariantes.
- Representar transições de estado por métodos explícitos.
- Manter o domínio independente de frameworks e persistência.

### Application and Infrastructure

- Manter controllers e consumers responsáveis apenas pela entrada, validação e delegação aos casos de uso.
- Centralizar a orquestração nos casos de uso.
- Não implementar regras financeiras em controllers ou repositories.
- Utilizar injeção de dependências.
- Utilizar abstrações nas fronteiras entre aplicação e infraestrutura.
- Evitar dependências circulares entre módulos.
- Respeitar a estrutura definida no ARCHITECTURE.md.

### Error Handling

- Utilizar erros tipados e códigos estáveis.
- Não capturar exceções sem tratamento adequado.
- Não utilizar exceções genéricas para representar erros de domínio conhecidos.
- Centralizar o mapeamento de erros para os contratos de saída.
- Preservar informações necessárias ao diagnóstico interno.

### Async Programming

- Utilizar async/await para operações assíncronas.
- Não ignorar promises rejeitadas.
- Não executar operações concorrentes quando existir dependência entre elas.
- Não compartilhar contextos transacionais entre operações concorrentes.

### Comments

- Preferir código autoexplicativo.
- Comentar decisões não óbvias e restrições técnicas relevantes.
- Não adicionar comentários que apenas descrevam o código.
- Manter comentários existentes atualizados.

### Testing

- Utilizar bun:test.
- Separar testes unitários, de integração e concorrência.
- Utilizar nomes que descrevam o comportamento esperado.
- Organizar testes seguindo Arrange, Act, Assert.
- Evitar dependência da ordem de execução dos testes.
- Garantir isolamento dos dados de teste.
- Utilizar PostgreSQL e MiniStack reais nos testes de integração.
- Testar comportamentos e invariantes, não detalhes internos de implementação.

## 6. Development Workflow

### Before Implementation

- Consultar AGENTS.md, ARCHITECTURE.md e a etapa relevante do ROADMAP.md.
- Consultar o README.md quando necessário.
- Analisar o código existente antes de propor alterações.
- Identificar requisitos, dependências e critérios de aceitação da tarefa.
- Apresentar resumidamente a abordagem de implementação.
- Solicitar aprovação somente para decisões que excedam a autonomia definida nos guardrails.

### During Implementation

- Trabalhar em etapas pequenas, incrementais e verificáveis.
- Reutilizar componentes existentes quando apropriado.
- Implementar testes juntamente com as funcionalidades.
- Consultar documentação oficial em caso de dúvidas técnicas.
- Investigar a causa raiz de erros antes de aplicar correções.
- Não avançar para tarefas não autorizadas do ROADMAP.md.

### Validation

- Revisar as alterações realizadas.
- Executar verificações de tipagem, testes e demais validações relevantes.
- Verificar os critérios de aceitação da tarefa.
- Corrigir problemas introduzidos pela implementação.
- Informar explicitamente validações que não puderam ser executadas.

### After Implementation

- Resumir as alterações e os arquivos modificados.
- Explicar as decisões técnicas e os conceitos introduzidos.
- Apresentar os testes executados e seus resultados.
- Informar limitações, riscos e pendências.
- Atualizar o progresso no ROADMAP.md.
- Registrar decisões aprovadas no ARCHITECTURE.md.
- Sugerir uma mensagem de commit seguindo Conventional Commits.

### Communication

- Utilizar português nas interações.
- Fornecer explicações objetivas, preservando os conceitos essenciais.
- Relacionar conceitos novos a tecnologias conhecidas pelo desenvolvedor, como C#, Java, Spring Boot e Entity Framework, quando útil.
- Diferenciar requisitos obrigatórios, decisões aprovadas e sugestões.
- Evitar explicações teóricas extensas e informações repetidas.

## 7. Definition of Done

Uma tarefa somente pode ser considerada concluída quando:

- [ ] O escopo e os critérios de aceitação foram atendidos.
- [ ] As regras de negócio e invariantes foram preservadas.
- [ ] O código respeita as decisões arquiteturais e convenções.
- [ ] A verificação estática de tipos passou.
- [ ] Os testes relevantes foram implementados e executados.
- [ ] Nenhuma regressão conhecida foi introduzida.
- [ ] Não existem alterações desnecessárias fora do escopo.
- [ ] Nenhum segredo ou dado sensível foi exposto.
- [ ] As decisões técnicas aprovadas foram documentadas.
- [ ] O progresso foi atualizado no ROADMAP.md.
- [ ] Limitações, riscos e pendências foram comunicados.

Não marcar tarefas como concluídas quando critérios obrigatórios não puderem ser verificados. Registrar o motivo e o estado real da implementação.
