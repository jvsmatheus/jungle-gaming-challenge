import { Module } from "@nestjs/common";
import { PersistenceModule } from "../../shared/infrastructure/persistence/persistence.module";
import { HealthService } from "./health.service";
import { HealthController } from "./health.controller";

@Module({ imports: [PersistenceModule], providers: [HealthService], controllers: [HealthController] })
export class HealthModule {}
