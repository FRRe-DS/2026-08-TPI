import './telemetry/sdk';
import { shutdownTelemetry } from './telemetry/sdk';
import { createApp } from './app';
import { config } from './config/env';
import { db } from './config/database';
import { redisClient } from './config/redis';
import { rabbitClient } from './config/rabbitmq';
import { logger } from './config/logger';
import { ReservationScheduler } from './services/schedulerService';

const startServer = async () => {
  const app = createApp();

  // Inicializar esquema de base de datos y conexión asíncrona a RabbitMQ
  await db.initDb();
  rabbitClient.connect().catch(() => {});

  const server = app.listen(config.port, () => {
    logger.info(`M9 - Reservas de Viajes corriendo en http://localhost:${config.port}`, {
      port: config.port,
      nodeEnv: config.nodeEnv,
      docs: `http://localhost:${config.port}/docs`,
      health: `http://localhost:${config.port}/health`
    });
  });

  // RF-9.8 / RF-9.9 / RF-9.11: Iniciar scheduler en segundo plano
  if (config.nodeEnv !== 'test') {
    ReservationScheduler.start(config.scheduler.intervalMs);
  }

  const gracefulShutdown = async (signal: string) => {
    logger.info(`Recibida señal ${signal}. Cerrando servidor gracefulmente...`, { signal });
    ReservationScheduler.stop();
    server.close(async () => {
      await Promise.allSettled([
        db.close(),
        redisClient.close(),
        rabbitClient.close(),
        shutdownTelemetry()
      ]);
      logger.info('Servidor y conexiones (PostgreSQL, Redis, RabbitMQ, OTel) cerradas.');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
};

if (require.main === module) {
  startServer().catch((err) => {
    logger.error('Error fatal al iniciar servidor M9', { error: (err as Error).message });
    process.exit(1);
  });
}
