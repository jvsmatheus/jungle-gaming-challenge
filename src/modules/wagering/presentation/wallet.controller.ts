import { Body, Controller, Get, Inject, Param, Post, Req, UseFilters, UseGuards } from "@nestjs/common";
import { GetWallet } from "../application/get-wallet";
import { CreateWallet } from "../application/create-wallet";
import { ApplicationExceptionFilter, correlationId } from "../../../shared/presentation/application-exception-filter";

import { AuthGuard } from "../../../shared/presentation/auth.guard";

@Controller("wallets")
@UseGuards(AuthGuard)
@UseFilters(ApplicationExceptionFilter)
export class WalletController {
  constructor(@Inject(CreateWallet) private readonly createWallet: CreateWallet, @Inject(GetWallet) private readonly getWallet: GetWallet) {}

  @Get(":walletId")
  get(@Param("walletId") walletId: string) { return this.getWallet.execute(walletId); }

  @Post()
  create(@Body() body: unknown, @Req() request: { headers: Record<string, unknown>; correlationId?: string }) {
    return this.createWallet.execute(body, correlationId(request));
  }
}
