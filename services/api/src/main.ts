import 'reflect-metadata';
import * as tls from 'node:tls';
import { NestFactory } from '@nestjs/core';
import { Logger, RequestMethod, ValidationPipe } from '@nestjs/common';
import { SanitizeInputPipe } from './common/pipes/sanitize-input.pipe';
import { NestExpressApplication } from '@nestjs/platform-express';
import { raw } from 'express';
import { AppModule } from './app.module';
import { OwanbeExceptionFilter } from './common/filters/owanbe-exception.filter';
import { IntegrationsModeService } from './integrations/integrations-mode.service';
import { MetricsService } from './integrations/observability/metrics.service';

/**
 * Supabase Auth signs access tokens with ES256. Nest verifies them via JWKS over HTTPS.
 * On some Windows Node installs the bundled Mozilla CAs reject the leaf chain
 * (UNABLE_TO_VERIFY_LEAF_SIGNATURE), so JWKS fetch fails and every ensure-user
 * returns 401 Invalid or expired token. Merge the OS trust store when available.
 */
function trustSystemCertificateAuthorities(): void {
  const getCA = (
    tls as { getCACertificates?: (type?: string) => string[] }
  ).getCACertificates;
  const setCA = (
    tls as { setDefaultCACertificates?: (certs: readonly string[]) => void }
  ).setDefaultCACertificates;
  if (typeof getCA !== 'function' || typeof setCA !== 'function') return;
  try {
    setCA([...getCA('default'), ...getCA('system')]);
  } catch (err) {
    Logger.warn(
      `Could not load system CA store for JWKS TLS: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

trustSystemCertificateAuthorities();

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    rawBody: true,
  });
  // Binary media uploads — separate from JSON event-create payloads (100 KB cap below).
  app.use('/v1/media/upload', raw({ type: () => true, limit: '10mb' }));
  app.useBodyParser('json', { limit: '100kb' });
  app.get(IntegrationsModeService).requireProductionConfig();
  app.enableCors({
    origin: process.env.NODE_ENV === 'production'
      ? (process.env.CORS_ORIGINS ?? '').split(',').filter(Boolean)
      : true,
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Tenant-Id',
      'Accept',
      'Idempotency-Key',
      'idempotency-key',
    ],
  });
  app.setGlobalPrefix('v1', {
    exclude: [
      { path: 'health', method: RequestMethod.GET },
      { path: 'metrics', method: RequestMethod.GET },
      { path: 'webhooks/quaser', method: RequestMethod.POST },
      { path: 'webhooks/quasar/:quasarTenantId', method: RequestMethod.POST },
    ],
  });
  app.useGlobalPipes(new SanitizeInputPipe(), new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalFilters(new OwanbeExceptionFilter(app.get(MetricsService)));
  const port = process.env.PORT ?? 8080;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Owanbe API listening on http://localhost:${port}/v1`);
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
