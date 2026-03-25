import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WsAdapter } from '@nestjs/platform-ws';
import { join } from 'path';
import { AppModule } from './app.module';

const DEFAULT_PORT = 3001;

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableCors();
  app.setGlobalPrefix('api');

  const isProduction = process.env['NODE_ENV'] === 'production';
  if (isProduction) {
    const clientBuildPath = join(__dirname, '..', '..', 'client', 'dist');
    app.useStaticAssets(clientBuildPath);
    logger.log(`Serving static files from ${clientBuildPath}`);
  }

  const port = parseInt(process.env['PORT'] ?? String(DEFAULT_PORT), 10);
  await app.listen(port);
  logger.log(`Server running on port ${port}`);
}

bootstrap();
