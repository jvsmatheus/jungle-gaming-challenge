import { APP_FILTER } from "@nestjs/core";
import { ApplicationExceptionFilter } from "./shared/presentation/application-exception-filter";
import { Module } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { WageringModule } from "./modules/wagering/wagering.module";
import { MessagingModule } from "./modules/messaging/messaging.module";
import { HealthModule } from "./modules/health/health.module";

@Module({
  providers: [{ provide: APP_FILTER, useClass: ApplicationExceptionFilter }],
  imports: [ConfigModule, WageringModule, MessagingModule, HealthModule],
})
export class AppModule {}
