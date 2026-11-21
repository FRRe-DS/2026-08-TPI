import Redis from 'ioredis';
import { config } from './env';

class RedisManager {
  private client: Redis | null = null;
  private inMemoryFallback: Map<string, { value: string; expiresAt?: number }> = new Map();
  private isConnected = false;
  private hasWarned = false;

  constructor() {
    // En tests o entorno local sin Redis forzado, podemos usar el cliente con retryStrategy acotada
    try {
      this.client = new Redis(config.redis.url, {
        lazyConnect: true,
        connectTimeout: 500,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: () => null // no reintentar indefinidamente si está caído
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        if (config.nodeEnv !== 'test') {
          console.log('[Redis] Conectado exitosamente al servidor de caché.');
        }
      });

      this.client.on('error', (err) => {
        this.isConnected = false;
        if (!this.hasWarned && config.nodeEnv !== 'test') {
          console.warn('[Redis] No disponible. Utilizando fallback en memoria:', err.message);
          this.hasWarned = true;
        }
      });

      // Intentar conectar en background si no es test
      if (config.nodeEnv !== 'test') {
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

  public isAvailable(): boolean {
    return this.isConnected;
  }

  public clearMemory(): void {
    this.inMemoryFallback.clear();
  }

  public async close(): Promise<void> {
    if (this.client) {
      try {
        await this.client.quit();
      } catch {
        this.client.disconnect();
      }
    }
  }
}

export const redisClient = new RedisManager();
