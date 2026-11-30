import { Body, Controller, Inject, Post, Req, UseFilters } from "@nestjs/common";
import { CreateWallet } from "../application/create-wallet";
import { ApplicationExceptionFilter, correlationId } from "../../../shared/presentation/application-exception-filter";

@Controller("wallets")
@UseFilters(ApplicationExceptionFilter)
export class WalletController {
  constructor(@Inject(CreateWallet) private readonly createWallet: CreateWallet) {}

  @Post()
  create(@Body() body: unknown, @Req() request: { headers: Record<string, unknown>; correlationId?: string }) {
    return this.createWallet.execute(body, correlationId(request));
  }
}
