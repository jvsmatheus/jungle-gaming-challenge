import { Body, Controller, Headers, Inject, Post, Req, Res, UseFilters, UseGuards } from "@nestjs/common";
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
  constructor(@Inject(ProcessWager) private readonly processWager: ProcessWager) {}

  @Post()
  async submit(
    @Body() body: unknown,
    @Headers("idempotency-key") key: unknown,
    @Req() request: { headers: Record<string, unknown>; correlationId?: string },
    @Res({ passthrough: true }) response: { status(code: number): unknown },
  ) {
    const result = await this.processWager.execute(body, key, correlationId(request));
    response.status(wagerHttpStatus(result.status));
    return result;
  }
}
