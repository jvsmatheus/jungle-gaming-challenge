import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { loadEnvironment } from "./config/environment";

async function bootstrap(): Promise<void> {
  const config = loadEnvironment();
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(config.app.port, config.app.host);
}

bootstrap().catch((error: unknown) => {
  console.error("Falha ao inicializar a aplicação", error);
  process.exitCode = 1;
});
