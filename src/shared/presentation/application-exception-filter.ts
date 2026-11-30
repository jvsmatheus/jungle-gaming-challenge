import { Catch, type ArgumentsHost, type ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import { ApplicationError, ErrorCode } from "../application/error-code";
import { isDatabaseUnavailable, isTransientSqlError } from "../infrastructure/persistence/sql-retry";

const statusByCode: Record<ErrorCode, number> = {
  INVALID_PAYLOAD: 400, INVALID_MONEY: 400, INVALID_TRANSACTION_KIND: 400,
  REFERENCE_REQUIRED: 400, INVALID_PROVIDER_ID: 400, MISSING_IDEMPOTENCY_KEY: 400,
  INVALID_CURSOR: 400, UNSUPPORTED_CURRENCY: 400, WALLET_NOT_FOUND: 404, TRANSACTION_NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409, EXTERNAL_TRANSACTION_CONFLICT: 409, WALLET_ALREADY_EXISTS: 409,
  INTERNAL_ERROR: 500, SERVICE_UNAVAILABLE: 503, INBOX_MESSAGE_CONFLICT: 500,
};

export function correlationId(request: { headers: Record<string, unknown>; correlationId?: string }): string {
  const header = request.headers["x-correlation-id"];
  return request.correlationId ??= typeof header === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(header) ? header : crypto.randomUUID();
}

@Catch()
export class ApplicationExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApplicationExceptionFilter.name);
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const id = correlationId(http.getRequest());
    if (error instanceof HttpException && error.getStatus() !== 400) {
      const status = error.getStatus();
      http.getResponse().status(status).json({ code: status === 503 ? ErrorCode.ServiceUnavailable : status >= 500 ? ErrorCode.InternalError : ErrorCode.InvalidPayload, message: status >= 500 ? "Erro interno" : "Requisição não atendida", correlationId: id });
      return;
    }
    const applicationError = error instanceof ApplicationError ? error
      : (isDatabaseUnavailable(error) || isTransientSqlError(error)) ? new ApplicationError(ErrorCode.ServiceUnavailable, "Serviço temporariamente indisponível")
      : error instanceof HttpException && error.getStatus() === 400 ? new ApplicationError(ErrorCode.InvalidPayload, "Dados inválidos")
      : new ApplicationError(ErrorCode.InternalError, "Erro interno");
    if (applicationError.code === ErrorCode.InternalError) this.logger.error({ correlationId: id, code: applicationError.code });
    http.getResponse().status(statusByCode[applicationError.code]).json({ code: applicationError.code, message: applicationError.message, correlationId: id });
  }
}
