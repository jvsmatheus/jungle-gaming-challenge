import { Module } from "@nestjs/common";
import { loadEnvironment } from "./environment";

export const ENVIRONMENT_CONFIG = Symbol("ENVIRONMENT_CONFIG");
export type EnvironmentConfig = ReturnType<typeof loadEnvironment>;

@Module({
  providers: [{ provide: ENVIRONMENT_CONFIG, useFactory: () => loadEnvironment() }],
  exports: [ENVIRONMENT_CONFIG],
})
export class ConfigModule {}
