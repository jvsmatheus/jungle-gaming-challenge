import "reflect-metadata";
import { ReferenceWorker } from "./modules/wagering/infrastructure/reference-worker";
import { OutboxWorker } from "./modules/messaging/infrastructure/sqs-event-publisher";
import { SqsWagerConsumer } from "./modules/messaging/infrastructure/sqs-wager-consumer";
import { ConsoleLogger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ENVIRONMENT_CONFIG, type EnvironmentConfig } from "./config/config.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: new ConsoleLogger({ json: true }) });
  const config = app.get<EnvironmentConfig>(ENVIRONMENT_CONFIG);
  app.enableShutdownHooks();
  await app.listen(config.app.port, config.app.host);
  app.get(SqsWagerConsumer).start();
  app.get(OutboxWorker).start();
  app.get(ReferenceWorker).start();
}

bootstrap().catch(() => {
  console.error(JSON.stringify({ level: "error", event: "bootstrap_failed" }));
  process.exitCode = 1;
});
