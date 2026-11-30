import "reflect-metadata";
import { expect, test } from "bun:test";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../../src/app.module";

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
  } finally {
    await app.close();
  }
});
