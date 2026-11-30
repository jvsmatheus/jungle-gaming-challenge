import { Money } from "../../../shared/domain/money";
import { FailureCode } from "./failure-code";
import { LedgerDirection } from "./wallet-ledger-entry";

export enum WagerTransactionKind {
  Opening = "OPENING",
  Bet = "BET",
  Win = "WIN",
  Loss = "LOSS",
  Refund = "REFUND",
  Rollback = "ROLLBACK",
}

export enum WagerTransactionStatus {
  Pending = "PENDING",
  PendingReference = "PENDING_REFERENCE",
  Processed = "PROCESSED",
  Rejected = "REJECTED",
  Failed = "FAILED",
}

export class InvalidTransactionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTransactionStateError";
  }
}

export interface CreateWagerTransactionProps {
  id: string;
  providerId: string;
  externalTransactionId: string;
  idempotencyKey: string;
  payloadHash: string;
  walletId: string;
  playerId: string;
  roundId?: string;
  gameId?: string;
  kind: WagerTransactionKind;
  money: Money;
  referenceExternalTransactionId?: string;
  createdAt: Date;
}

export interface TransactionResultSnapshot {
  readonly transactionId: string;
  readonly status: WagerTransactionStatus;
  readonly balance?: Money;
  readonly failureCode?: FailureCode;
}

export interface WagerTransactionState extends CreateWagerTransactionProps {
  status: WagerTransactionStatus;
  referenceTransactionId?: string;
  failureCode?: FailureCode;
  processedAt?: Date;
  resultSnapshot?: TransactionResultSnapshot;
}

export type ReferenceValidation =
  | { outcome: "READY" }
  | { outcome: "WAIT" }
  | { outcome: "REJECT"; code: FailureCode };

export class WagerTransaction {
  private readonly identity: Readonly<Omit<CreateWagerTransactionProps, "createdAt">>;
  private readonly createdTimestamp: number;
  private _status: WagerTransactionStatus;
  private _referenceTransactionId?: string;
  private _failureCode?: FailureCode;
  private _processedTimestamp?: number;
  private _resultSnapshot?: TransactionResultSnapshot;

  private constructor(state: WagerTransactionState) {
    const { status, referenceTransactionId, failureCode, processedAt, resultSnapshot, createdAt, ...identity } = state;
    this.identity = Object.freeze({ ...identity });
    this.createdTimestamp = createdAt.getTime();
    this._status = status;
    this._referenceTransactionId = referenceTransactionId;
    this._failureCode = failureCode;
    this._processedTimestamp = processedAt?.getTime();
    this._resultSnapshot = resultSnapshot && Object.freeze({ ...resultSnapshot });
  }

  static create(props: CreateWagerTransactionProps): WagerTransaction {
    if (!Object.values(WagerTransactionKind).includes(props.kind)) {
      throw new InvalidTransactionStateError("Tipo de transação inválido");
    }
    const opening = props.kind === WagerTransactionKind.Opening;
    if (opening !== (props.providerId === "INTERNAL")) {
      throw new InvalidTransactionStateError("Identidade interna inválida");
    }
    if (opening && (props.referenceExternalTransactionId !== undefined ||
        props.externalTransactionId !== `opening:${props.walletId}` ||
        props.idempotencyKey !== `opening:${props.walletId}` || !props.money.isPositive())) {
      throw new InvalidTransactionStateError("Abertura inválida");
    }
    if (!opening && (!props.gameId || !props.roundId)) {
      throw new InvalidTransactionStateError("Jogo e rodada são obrigatórios");
    }
    if ([WagerTransactionKind.Refund, WagerTransactionKind.Rollback].includes(props.kind) &&
        !props.referenceExternalTransactionId) {
      throw new InvalidTransactionStateError("Referência obrigatória");
    }
    if (props.money.isNegative() || props.money.exceedsStorageLimit()) {
      throw new InvalidTransactionStateError("Valor monetário inválido");
    }
    return new WagerTransaction({ ...props, status: WagerTransactionStatus.Pending });
  }

  static rehydrate(state: WagerTransactionState): WagerTransaction {
    return new WagerTransaction(state);
  }

  get id() { return this.identity.id; }
  get providerId() { return this.identity.providerId; }
  get externalTransactionId() { return this.identity.externalTransactionId; }
  get idempotencyKey() { return this.identity.idempotencyKey; }
  get payloadHash() { return this.identity.payloadHash; }
  get walletId() { return this.identity.walletId; }
  get playerId() { return this.identity.playerId; }
  get roundId() { return this.identity.roundId; }
  get gameId() { return this.identity.gameId; }
  get kind() { return this.identity.kind; }
  get money() { return this.identity.money; }
  get referenceExternalTransactionId() { return this.identity.referenceExternalTransactionId; }
  get createdAt() { return new Date(this.createdTimestamp); }
  get status() { return this._status; }
  get referenceTransactionId() { return this._referenceTransactionId; }
  get failureCode() { return this._failureCode; }
  get processedAt() { return this._processedTimestamp === undefined ? undefined : new Date(this._processedTimestamp); }
  get resultSnapshot() { return this._resultSnapshot; }

  isTerminal(): boolean {
    return [WagerTransactionStatus.Processed, WagerTransactionStatus.Rejected, WagerTransactionStatus.Failed].includes(this._status);
  }

  affectsBalance(): boolean { return this.kind !== WagerTransactionKind.Loss; }
  requiresReference(): boolean { return this.kind === WagerTransactionKind.Refund || this.kind === WagerTransactionKind.Rollback; }
  matchesPayload(payloadHash: string): boolean { return this.payloadHash === payloadHash; }

  validateAmount(): FailureCode | undefined {
    return this.affectsBalance() && this.money.isZero() ? FailureCode.ZeroAmountNotAllowed : undefined;
  }

  validateReference(reference?: WagerTransaction, alreadyReversed = false): ReferenceValidation {
    if (this.requiresReference() || this.referenceExternalTransactionId !== undefined) {
      if (this.referenceExternalTransactionId === this.externalTransactionId) {
        return { outcome: "REJECT", code: FailureCode.SelfReferenceNotAllowed };
      }
      if (!reference) return { outcome: "WAIT" };
      if (reference.providerId !== this.providerId || reference.externalTransactionId !== this.referenceExternalTransactionId ||
          reference.playerId !== this.playerId || reference.walletId !== this.walletId ||
          reference.money.currency !== this.money.currency || reference.roundId !== this.roundId) {
        return { outcome: "REJECT", code: FailureCode.ReferenceContextMismatch };
      }
      const allowed = this.kind === WagerTransactionKind.Rollback
        ? [WagerTransactionKind.Bet, WagerTransactionKind.Win, WagerTransactionKind.Refund]
        : [WagerTransactionKind.Bet];
      if (!allowed.includes(reference.kind)) return { outcome: "REJECT", code: FailureCode.InvalidReferenceKind };
      if (this.requiresReference() && !this.money.equals(reference.money)) {
        return { outcome: "REJECT", code: FailureCode.ReferenceAmountMismatch };
      }
      if (reference.status === WagerTransactionStatus.Rejected) return { outcome: "REJECT", code: FailureCode.ReferenceRejected };
      if (reference.status === WagerTransactionStatus.Failed) return { outcome: "REJECT", code: FailureCode.ReferenceFailed };
      if (reference.status !== WagerTransactionStatus.Processed) return { outcome: "WAIT" };
      if (this.requiresReference() && alreadyReversed) return { outcome: "REJECT", code: FailureCode.ReferenceAlreadyReversed };
    }
    return { outcome: "READY" };
  }

  ledgerDirectionFor(reference?: WagerTransaction): LedgerDirection {
    switch (this.kind) {
      case WagerTransactionKind.Bet: return LedgerDirection.Debit;
      case WagerTransactionKind.Opening:
      case WagerTransactionKind.Win:
      case WagerTransactionKind.Refund: return LedgerDirection.Credit;
      case WagerTransactionKind.Rollback:
        if (reference && this.validateReference(reference).outcome === "READY") {
          return reference.kind === WagerTransactionKind.Bet ? LedgerDirection.Credit : LedgerDirection.Debit;
        }
        break;
    }
    throw new InvalidTransactionStateError("Operação sem direção financeira válida");
  }

  markPendingReference(): void {
    this.assertNotTerminal();
    if (!this.referenceExternalTransactionId) throw new InvalidTransactionStateError("Operação sem referência");
    this._status = WagerTransactionStatus.PendingReference;
  }

  markProcessed(referenceTransactionId: string | undefined, at: Date, balance?: Money): void {
    this.assertNotTerminal();
    if (this.validateAmount() || ((this.requiresReference() || this.referenceExternalTransactionId !== undefined) && !referenceTransactionId)) {
      throw new InvalidTransactionStateError("Operação não pode ser processada");
    }
    this._referenceTransactionId = referenceTransactionId;
    this._processedTimestamp = at.getTime();
    this.finish(WagerTransactionStatus.Processed, undefined, balance);
  }

  reject(code: FailureCode, balance?: Money): void {
    this.assertNotTerminal();
    if (code === FailureCode.ProcessingRetriesExhausted || code === FailureCode.PermanentProcessingFailure) {
      throw new InvalidTransactionStateError("Código de infraestrutura não é uma rejeição de negócio");
    }
    this.finish(WagerTransactionStatus.Rejected, code, balance);
  }

  fail(code: FailureCode, balance?: Money): void {
    this.assertNotTerminal();
    if (code !== FailureCode.ProcessingRetriesExhausted && code !== FailureCode.PermanentProcessingFailure) {
      throw new InvalidTransactionStateError("Código não representa falha permanente");
    }
    this.finish(WagerTransactionStatus.Failed, code, balance);
  }

  private finish(status: WagerTransactionStatus, code?: FailureCode, balance?: Money): void {
    this._status = status;
    this._failureCode = code;
    this._resultSnapshot = Object.freeze({ transactionId: this.id, status, failureCode: code, balance });
  }

  private assertNotTerminal(): void {
    if (this.isTerminal()) throw new InvalidTransactionStateError("Transação em estado terminal");
  }
}
