export enum ErrorCode {
  InvalidPayload = "INVALID_PAYLOAD",
  InvalidMoney = "INVALID_MONEY",
  InvalidTransactionKind = "INVALID_TRANSACTION_KIND",
  ReferenceRequired = "REFERENCE_REQUIRED",
  InvalidProviderId = "INVALID_PROVIDER_ID",
  MissingIdempotencyKey = "MISSING_IDEMPOTENCY_KEY",
  InvalidCursor = "INVALID_CURSOR",
  UnsupportedCurrency = "UNSUPPORTED_CURRENCY",
  WalletNotFound = "WALLET_NOT_FOUND",
  TransactionNotFound = "TRANSACTION_NOT_FOUND",
  IdempotencyConflict = "IDEMPOTENCY_CONFLICT",
  ExternalTransactionConflict = "EXTERNAL_TRANSACTION_CONFLICT",
  WalletAlreadyExists = "WALLET_ALREADY_EXISTS",
  InternalError = "INTERNAL_ERROR",
  ServiceUnavailable = "SERVICE_UNAVAILABLE",
  InboxMessageConflict = "INBOX_MESSAGE_CONFLICT",
}

export class ApplicationError extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message); }
}
