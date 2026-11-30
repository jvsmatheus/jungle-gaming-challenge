import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(3000, "127.0.0.1");
}

bootstrap().catch((error: unknown) => {
  console.error("Falha ao inicializar a aplicação", error);
  process.exitCode = 1;
});
