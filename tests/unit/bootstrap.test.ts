import "reflect-metadata";
import { expect, test } from "bun:test";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../../src/app.module";
import { ENVIRONMENT_CONFIG, type EnvironmentConfig } from "../../src/config/config.module";
import { WageringModule } from "../../src/modules/wagering/wagering.module";
import { MessagingModule } from "../../src/modules/messaging/messaging.module";
import { HealthModule } from "../../src/modules/health/health.module";

@Injectable()
class BootstrapDependency {}

@Injectable()
class BootstrapProbe {
  constructor(readonly dependency: BootstrapDependency) {}
}

@Module({
  imports: [AppModule],
  providers: [BootstrapDependency, BootstrapProbe],
})
class BootstrapTestModule {}

test("initializes NestJS and resolves decorator-based dependencies", async () => {
  const app = await NestFactory.create(BootstrapTestModule, { logger: false });
  try {
    await app.init();
    expect(app.get(BootstrapProbe).dependency).toBeInstanceOf(BootstrapDependency);
    expect(app.select(WageringModule)).toBeDefined();
    expect(app.select(MessagingModule)).toBeDefined();
    expect(app.select(HealthModule)).toBeDefined();
    expect(app.get<EnvironmentConfig>(ENVIRONMENT_CONFIG).app.port).toBeGreaterThan(0);
  } finally {
    await app.close();
  }
});
