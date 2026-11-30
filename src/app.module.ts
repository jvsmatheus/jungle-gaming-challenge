import { Module } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { WageringModule } from "./modules/wagering/wagering.module";
import { MessagingModule } from "./modules/messaging/messaging.module";
import { HealthModule } from "./modules/health/health.module";

@Module({
  imports: [ConfigModule, WageringModule, MessagingModule, HealthModule],
})
export class AppModule {}
