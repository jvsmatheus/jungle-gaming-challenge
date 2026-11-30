import { Body, Controller, Get, Param, Headers, Inject, Logger, Post, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
import { transactions, duplicates, processingDuration } from "../../../shared/infrastructure/observability/metrics";
import { GetWager } from "../application/queries";
import { ProcessWager } from "../application/process-wager";
import { WagerTransactionStatus } from "../domain/wager-transaction";
import { ApplicationExceptionFilter, correlationId } from "../../../shared/presentation/application-exception-filter";
import { AuthGuard } from "../../../shared/presentation/auth.guard";

export function wagerHttpStatus(status: WagerTransactionStatus): number {
  switch (status) {
    case WagerTransactionStatus.Processed: return 200;
    case WagerTransactionStatus.Pending:
    case WagerTransactionStatus.PendingReference: return 202;
    case WagerTransactionStatus.Rejected: return 422;
    case WagerTransactionStatus.Failed: return 500;
  }
}

@Controller("wagering/transactions")
@UseGuards(AuthGuard)
@UseFilters(ApplicationExceptionFilter)
export class WagerController {
  private readonly logger = new Logger(WagerController.name);
  constructor(@Inject(ProcessWager) private readonly processWager: ProcessWager, @Inject(GetWager) private readonly getWager: GetWager) {}

  @Get(":transactionId")
  get(@Param("transactionId") id: string) { return this.getWager.byId(id); }

  @Post()
  async submit(
    @Body() body: unknown,
    @Headers("idempotency-key") key: unknown,
    @Req() request: { headers: Record<string, unknown>; correlationId?: string },
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const id = correlationId(request);
    const stop = processingDuration.startTimer({ source: "http" });
    let result: Awaited<ReturnType<ProcessWager["execute"]>>;
    try { result = await this.processWager.execute(body, key, id); } finally { stop(); }
    if (result.idempotentReplay) duplicates.inc({ source: "http" }); else transactions.inc({ status: result.status });
    const identity = body as { walletId: string; providerId: string };
    this.logger.log({ walletId: identity.walletId.toLowerCase(), providerId: identity.providerId, event: "wager_http_result", correlationId: id, transactionId: result.transactionId, status: result.status, idempotentReplay: result.idempotentReplay });
    response.status(wagerHttpStatus(result.status));
    return result;
  }
}

@Controller("providers/:providerId/wagering/transactions")
@UseGuards(AuthGuard)
@UseFilters(ApplicationExceptionFilter)
export class ProviderWagerController {
  constructor(@Inject(GetWager) private readonly getWager: GetWager) {}

  @Get(":externalTransactionId")
  get(@Param("providerId") providerId: string, @Param("externalTransactionId") externalId: string) {
    return this.getWager.byExternal(providerId, externalId);
  }
}