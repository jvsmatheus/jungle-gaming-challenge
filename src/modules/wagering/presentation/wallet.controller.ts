import { Body, Controller, Get, Inject, Param, Query, Post, Req, UseFilters, UseGuards } from "@nestjs/common";
import { GetLedger } from "../application/queries";
import { GetWallet } from "../application/get-wallet";
import { CreateWallet } from "../application/create-wallet";
import { ApplicationExceptionFilter, correlationId } from "../../../shared/presentation/application-exception-filter";

import { AuthGuard } from "../../../shared/presentation/auth.guard";

@Controller("wallets")
@UseGuards(AuthGuard)
@UseFilters(ApplicationExceptionFilter)
export class WalletController {
  constructor(@Inject(CreateWallet) private readonly createWallet: CreateWallet, @Inject(GetWallet) private readonly getWallet: GetWallet, @Inject(GetLedger) private readonly getLedger: GetLedger) {}

  @Get(":walletId")
  get(@Param("walletId") walletId: string) { return this.getWallet.execute(walletId); }

  @Get(":walletId/ledger")
  ledger(@Param("walletId") id: string, @Query("cursor") cursor: unknown, @Query("limit") limit: unknown) { return this.getLedger.execute(id, cursor, limit); }

  @Post()
  create(@Body() body: unknown, @Req() request: { headers: Record<string, unknown>; correlationId?: string }) {
    return this.createWallet.execute(body, correlationId(request));
  }
}
