import { Pool, QueryResult, QueryResultRow } from 'pg';
import fs from 'fs';
import path from 'path';
import { config } from './env';
import { AppError } from '../types/problem';

let dbAvailable = true;

const CONNECTION_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ECONNRESET',
  'EAI_AGAIN',
  '57P01',
  '08001',
  '08006'
]);

/**
 * Determina si un error de PostgreSQL corresponde a una falla de conectividad/infraestructura
 * (nunca a un error SQL de negocio como UNIQUE 23505 o UUID inválido 22P02).
 */
export const isDbConnectionError = (err: unknown): boolean => {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: string; message?: string; name?: string; errors?: unknown[] };

  // Si es un código SQLSTATE de integridad/sintaxis (no clase 08/57), NO es error de conexión
  if (typeof e.code === 'string' && /^[0-9A-Z]{5}$/.test(e.code) && !CONNECTION_ERROR_CODES.has(e.code)) {
    return false;
  }

  if (typeof e.code === 'string' && CONNECTION_ERROR_CODES.has(e.code)) {
    return true;
  }

  if (e.name === 'AggregateError' && Array.isArray(e.errors)) {
    return e.errors.some((sub) => isDbConnectionError(sub));
  }

  const msg = String(e.message || '');
  return /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|timeout|Connection terminated|Database unavailable in test mode|connect ECONN/i.test(
    msg
  );
};

/**
 * El fallback en RAM solo se habilita en tests locales sin PostgreSQL levantado,
 * jamás en producción ni ante errores SQL de negocio.
 */
export const shouldUseInMemoryFallback = (err: unknown): boolean => {
  return process.env.NODE_ENV === 'test' && isDbConnectionError(err);
};

/**
 * Traduce errores de PostgreSQL a AppError controlados cuando no aplica fallback en memoria.
 */
export const mapDatabaseError = (err: unknown): Error => {
  if (err instanceof AppError) return err;

  const pgErr = err as { code?: string; message?: string };
  if (pgErr?.code === '22P02') {
    return new AppError({
      status: 400,
      code: 'ID_INVALIDO',
      title: 'Identificador inválido',
      detail: 'El identificador proporcionado no tiene un formato UUID válido.'
    });
  }

  if (pgErr?.code === '23505') {
    return new AppError({
      status: 409,
      code: 'CONFLICTO',
      title: 'Conflicto de unicidad',
      detail: 'Ya existe un registro con la clave única proporcionada.'
    });
  }

  if (isDbConnectionError(err)) {
    return new AppError({
      status: 503,
      code: 'SERVICIO_NO_DISPONIBLE',
      title: 'Base de datos no disponible',
      detail: 'No se pudo establecer conexión con PostgreSQL.'
    });
  }

  return err instanceof Error ? err : new Error(String(err));
};

export const pool = new Pool({
  ...(config.database.url
    ? { connectionString: config.database.url }
    : {
        host: config.database.host,
        port: config.database.port,
        user: config.database.user,
        password: config.database.password,
        database: config.database.database
      }),
  ...(config.database.ssl
    ? { ssl: { rejectUnauthorized: config.database.sslRejectUnauthorized } }
    : {}),
  connectionTimeoutMillis: process.env.NODE_ENV === 'test' ? 300 : 5000
});

pool.on('error', (err) => {
  if (process.env.NODE_ENV !== 'test') {
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        service: 'm9-reservas-viajes',
        message: 'Error inesperado en el pool de PostgreSQL',
        error: err.message
      })
    );
  }
});

export const db = {
  query: async <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>> => {
    if (!dbAvailable && process.env.NODE_ENV === 'test') {
      throw new Error('Database unavailable in test mode (fast fallback)');
    }
    try {
      return await pool.query<T>(text, params);
    } catch (err) {
      if (process.env.NODE_ENV === 'test' && isDbConnectionError(err)) {
        dbAvailable = false;
      }
      throw err;
    }
  },

  getClient: async () => {
    return pool.connect();
  },

  initDb: async (): Promise<void> => {
    try {
      const schemaPath = path.join(__dirname, '../../sql/01_init_schema.sql');
      if (fs.existsSync(schemaPath)) {
        const sql = fs.readFileSync(schemaPath, 'utf8');
        await pool.query(sql);
      }
    } catch (error) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('Aviso: No se pudo inicializar el esquema SQL automáticamente:', (error as Error).message);
      }
    }
  },

  close: async (): Promise<void> => {
    await pool.end();
  }
};
