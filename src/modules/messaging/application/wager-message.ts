import { createHash } from "node:crypto";
import { ApplicationError, ErrorCode } from "../../../shared/application/error-code";
import { validateWager } from "../../wagering/application/wager-payload";

export function parseWagerMessage(body: string) {
  let envelope: unknown;
  try { envelope = JSON.parse(body); }
  catch { throw new ApplicationError(ErrorCode.InvalidPayload, "Mensagem inválida"); }
  if (typeof envelope !== "object" || envelope === null || !("type" in envelope) || envelope.type !== "WagerTransactionRequested" ||
      !("messageId" in envelope) || typeof envelope.messageId !== "string" || !envelope.messageId.trim() ||
      !("occurredAt" in envelope) || typeof envelope.occurredAt !== "string" || !Number.isFinite(Date.parse(envelope.occurredAt)) ||
      !("data" in envelope) || typeof envelope.data !== "object" || envelope.data === null) {
    throw new ApplicationError(ErrorCode.InvalidPayload, "Envelope inválido");
  }
  const key = "idempotencyKey" in envelope.data ? envelope.data.idempotencyKey : undefined;
  const payload = validateWager(envelope.data, key);
  const hash = createHash("sha256").update(JSON.stringify({ idempotencyKey: payload.idempotencyKey, payloadHash: payload.payloadHash })).digest("hex");
  const correlationId = "correlationId" in envelope && typeof envelope.correlationId === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(envelope.correlationId) ? envelope.correlationId : crypto.randomUUID();
  return { messageId: envelope.messageId, payload, hash, correlationId };
}
