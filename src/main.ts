import "reflect-metadata";
import { ReferenceWorker } from "./modules/wagering/infrastructure/reference-worker";
import { OutboxWorker } from "./modules/messaging/infrastructure/sqs-event-publisher";
import { SqsWagerConsumer } from "./modules/messaging/infrastructure/sqs-wager-consumer";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ENVIRONMENT_CONFIG, type EnvironmentConfig } from "./config/config.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get<EnvironmentConfig>(ENVIRONMENT_CONFIG);
  app.enableShutdownHooks();
  await app.listen(config.app.port, config.app.host);
  app.get(SqsWagerConsumer).start();
  app.get(OutboxWorker).start();
  app.get(ReferenceWorker).start();
}

bootstrap().catch((error: unknown) => {
  console.error("Falha ao inicializar a aplicação", error);
  process.exitCode = 1;
});
