import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT || '8089', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  cors: {
    origin: process.env.CORS_ORIGIN || '*'
  },

  database: {
    url: process.env.DATABASE_URL || '',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'm9_reservas',
    ssl:
      process.env.NODE_ENV !== 'test' &&
      (process.env.DB_SSL === 'true' || (process.env.DATABASE_URL || '').includes('sslmode=require')),
    sslRejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true'
  },

  keycloak: {
    url: process.env.KEYCLOAK_URL || 'http://localhost:8080',
    publicUrl: (process.env.KEYCLOAK_PUBLIC_URL || process.env.KEYCLOAK_URL || 'http://localhost:8080').replace(/\/+$/, ''),
    realm: process.env.KEYCLOAK_REALM || 'ds-2026-realm',
    clientId: process.env.KEYCLOAK_CLIENT_ID || 'grupo-08',
    frontClientId: process.env.KEYCLOAK_FRONT_CLIENT_ID || 'm9-front',
    clientSecret: process.env.KEYCLOAK_CLIENT_SECRET || '',
    issuer: process.env.KEYCLOAK_ISSUER || 'http://localhost:8080/realms/ds-2026-realm',
    tokenUri:
      process.env.KEYCLOAK_TOKEN_URI ||
      `${process.env.KEYCLOAK_URL || 'http://localhost:8080'}/realms/${process.env.KEYCLOAK_REALM || 'ds-2026-realm'}/protocol/openid-connect/token`,
    jwksUri:
      process.env.KEYCLOAK_JWKS_URI ||
      `${process.env.KEYCLOAK_ISSUER || 'http://localhost:8080/realms/ds-2026-realm'}/protocol/openid-connect/certs`
  },

  jwt: {
    secret: process.env.JWT_SECRET || '',
    issuer: process.env.JWT_ISSUER || 'utn-frre-arquitectura',
    audience: process.env.JWT_AUDIENCE || 'utn-frre-ecosistema'
  },

  anticipation: {
    minMinutes: parseInt(process.env.ANTICIPACION_MINIMA_MINUTOS || '30', 10),
    maxDays: parseInt(process.env.ANTICIPACION_MAXIMA_DIAS || '30', 10),
    freeCancellationMinutes: parseInt(process.env.VENTANA_CANCELACION_SIN_CARGO_MINUTOS || '60', 10)
  },

  scheduler: {
    intervalMs: parseInt(process.env.SCHEDULER_INTERVAL_MS || '30000', 10),
    activationWindowMinutes: parseInt(process.env.ACTIVACION_VENTANA_MINUTOS || '20', 10),
    reminderWindowMinutes: parseInt(process.env.RECORDATORIO_VENTANA_MINUTOS || '60', 10)
  },

  services: {
    m2ClientesUrl: process.env.M2_CLIENTES_URL || 'http://localhost:8082',
    m4UbicacionUrl: process.env.M4_UBICACION_URL || 'http://localhost:8084',
    m5DespachoUrl: process.env.M5_DESPACHO_URL || 'http://localhost:8085',
    m7TarifasUrl: process.env.M7_TARIFAS_URL || 'http://localhost:8087',
    m8NotificacionesUrl: process.env.M8_NOTIFICACIONES_URL || 'http://localhost:8088',
    useExternalMocks:
      process.env.USE_EXTERNAL_MOCKS !== 'false' &&
      (process.env.USE_EXTERNAL_MOCKS === 'true' || process.env.NODE_ENV === 'test')
  },

  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    ttlTarifaSegundos: parseInt(process.env.REDIS_TTL_TARIFA_SEGUNDOS || '600', 10),
    ttlReservaSegundos: parseInt(process.env.REDIS_TTL_RESERVA_SEGUNDOS || '60', 10)
  },

  rabbitmq: {
    url: process.env.RABBITMQ_URL || 'amqp://localhost:5672',
    exchange: process.env.RABBITMQ_EXCHANGE || 'movilidad.eventos'
  }
};
