import { Request, Response } from 'express';
import { db } from '../config/database';
import { redisClient } from '../config/redis';
import { rabbitClient } from '../config/rabbitmq';
import { config } from '../config/env';

export const healthCheck = async (_req: Request, res: Response): Promise<void> => {
  if (!rabbitClient.isAvailable()) {
    await rabbitClient.ensureConnected().catch(() => false);
  }

  try {
    await db.query('SELECT 1');
    res.status(200).json({
      status: 'UP',
      timestamp: new Date().toISOString(),
      database: 'connected',
      redis: redisClient.isAvailable() ? 'connected' : 'memory-fallback',
      rabbitmq: rabbitClient.isAvailable() ? 'connected' : 'offline'
    });
  } catch (error) {
    res.setHeader('Content-Type', 'application/problem+json');
    res.status(503).json({
      type: 'https://api.reservas.frre.utn.edu.ar/errors/servicio-no-disponible',
      title: 'Base de datos no disponible',
      status: 503,
      detail: 'No se pudo establecer conexión con la base de datos PostgreSQL.',
      instance: '/health',
      redis: redisClient.isAvailable() ? 'connected' : 'memory-fallback',
      rabbitmq: rabbitClient.isAvailable() ? 'connected' : 'offline'
    });
  }
};

/**
 * Expone únicamente configuración pública no sensible para que el frontend
 * conecte con Keycloak (OIDC + PKCE) sin hardcodear URLs (RNF-06 / RNF-15).
 */
export const publicConfig = (_req: Request, res: Response): void => {
  res.status(200).json({
    keycloakUrl: config.keycloak.publicUrl,
    keycloakRealm: config.keycloak.realm,
    keycloakFrontClientId: config.keycloak.frontClientId,
    anticipationMinMinutes: config.anticipation.minMinutes,
    freeCancellationMinutes: config.anticipation.freeCancellationMinutes
  });
};
