import express, { Application, Request, Response, NextFunction } from 'express';
import path from 'path';
import cors from 'cors';
import { config } from './config/env';
import { requestIdMiddleware } from './middlewares/requestId';
import { errorHandler } from './middlewares/errorHandler';
import { notFoundHandler } from './middlewares/notFoundHandler';
import healthRoutes from './routes/healthRoutes';
import reservationRoutes from './routes/reservationRoutes';
import docRoutes from './routes/docRoutes';

export const createApp = (): Application => {
  const app = express();

  app.disable('x-powered-by');
  // Permite reconocer HTTPS detrás de proxies cloud (Render, Railway, Fly.io, Azure)
  app.set('trust proxy', 1);

  // Encabezados básicos de seguridad HTTP (RNF-12)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-XSS-Protection', '0');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Middlewares globales
  const corsOrigin =
    config.cors.origin === '*'
      ? '*'
      : config.cors.origin.split(',').map((o) => o.trim());
  app.use(cors({ origin: corsOrigin }));
  app.use(express.json({ limit: '100kb' }));
  app.use(requestIdMiddleware);

  // Rutas
  app.use(healthRoutes);
  app.use(docRoutes);
  app.use('/reservas', reservationRoutes);

  // Frontend estático responsivo (RNF-15 / consola de pruebas de integración)
  const publicDir = path.join(__dirname, '../public');
  app.use(express.static(publicDir));

  // Manejo de 404 y errores RFC 7807
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};

export default createApp();
