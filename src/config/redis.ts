import Redis from 'ioredis';
import { v4 as uuidv4 } from 'uuid';
import { config } from './env';
import { logger } from './logger';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

class RedisManager {
  private client: Redis | null = null;
  private inMemoryFallback: Map<string, { value: string; expiresAt?: number }> = new Map();
  private inMemoryLocks: Map<string, { token: string; expiresAt: number }> = new Map();
  private isConnected = false;
  private hasWarned = false;

  constructor() {
    const isTest = config.nodeEnv === 'test';
    try {
      this.client = new Redis(config.redis.url, {
        lazyConnect: true,
        connectTimeout: isTest ? 300 : 1500,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: (times: number) => {
          if (isTest || times > 10) return null;
          return Math.min(times * 500, 5000);
        }
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        this.hasWarned = false;
        logger.info('Conectado exitosamente a Redis', { component: 'redis' });
      });

      this.client.on('close', () => {
        this.isConnected = false;
      });

      this.client.on('error', (err) => {
        this.isConnected = false;
        if (!this.hasWarned) {
          logger.warn('Redis no disponible, operando con fallback en memoria', {
            component: 'redis',
            error: err.message
          });
          this.hasWarned = true;
        }
      });

      if (!isTest || process.env.TEST_REAL_REDIS === 'true') {
        this.client.connect().catch(() => {
          this.isConnected = false;
        });
      }
    } catch {
      this.isConnected = false;
    }
  }

  public async get(key: string): Promise<string | null> {
    if (this.isConnected && this.client) {
      try {
        return await this.client.get(key);
      } catch {
        // Fallback
      }
    }

    const item = this.inMemoryFallback.get(key);
    if (!item) return null;
    if (item.expiresAt && Date.now() > item.expiresAt) {
      this.inMemoryFallback.delete(key);
      return null;
    }
    return item.value;
  }

  public async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    const ttl = ttlSeconds ?? config.redis.ttlTarifaSegundos;
    if (this.isConnected && this.client) {
      try {
        if (ttl > 0) {
          await this.client.set(key, value, 'EX', ttl);
        } else {
          await this.client.set(key, value);
        }
        return;
      } catch {
        // Fallback
      }
    }

    const expiresAt = ttl > 0 ? Date.now() + ttl * 1000 : undefined;
    this.inMemoryFallback.set(key, { value, expiresAt });
  }

  public async del(key: string): Promise<void> {
    if (this.isConnected && this.client) {
      try {
        await this.client.del(key);
      } catch {
        // Fallback
      }
    }
    this.inMemoryFallback.delete(key);
  }

  /**
   * Adquiere un lock distribuido atómico (SET key token NX EX ttl) para prevenir race conditions (RNF-08).
   * Retorna un token único si adquirió el lock, o null si otro proceso ya lo posee.
   */
  public async acquireLock(key: string, ttlSeconds: number = 10): Promise<string | null> {
    const token = uuidv4();
    if (this.isConnected && this.client) {
      try {
        const result = await this.client.set(key, token, 'EX', ttlSeconds, 'NX');
        return result === 'OK' ? token : null;
      } catch {
        // Fallback en memoria
      }
    }

    const now = Date.now();
    const existing = this.inMemoryLocks.get(key);
    if (existing && existing.expiresAt > now) {
      return null;
    }
    this.inMemoryLocks.set(key, { token, expiresAt: now + ttlSeconds * 1000 });
    return token;
  }

  /**
   * Libera un lock distribuido únicamente si el token coincide con el propietario actual.
   */
  public async releaseLock(key: string, token: string): Promise<void> {
    if (this.isConnected && this.client) {
      try {
        await this.client.eval(RELEASE_LOCK_LUA, 1, key, token);
      } catch {
        // Fallback
      }
    }

    const existing = this.inMemoryLocks.get(key);
    if (existing && existing.token === token) {
      this.inMemoryLocks.delete(key);
    }
  }

  public isAvailable(): boolean {
    return this.isConnected;
  }

  public clearMemory(): void {
    this.inMemoryFallback.clear();
    this.inMemoryLocks.clear();
  }

  public async close(): Promise<void> {
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
      this.isConnected = false;
    }
  }
}

export const redisClient = new RedisManager();
