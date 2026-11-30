import { Module } from "@nestjs/common";
import { PersistenceModule } from "../../shared/infrastructure/persistence/persistence.module";
import { HealthService } from "./health.service";
import { MetricsController } from "./metrics.controller";
import { HealthController } from "./health.controller";

@Module({ imports: [PersistenceModule], providers: [HealthService], controllers: [HealthController, MetricsController] })
export class HealthModule {}
