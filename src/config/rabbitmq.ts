import amqp from 'amqplib';
import { config } from './env';
import { logger } from './logger';

export class RabbitMQManager {
  private connection: any = null;
  private channel: any = null;
  private connecting = false;
  private connected = false;
  private hasWarned = false;
  private lastFailedAttemptAt = 0;

  /**
   * Intenta reconectar con un cooldown corto (3s) cuando RabbitMQ estuvo caído y vuelve a estar disponible.
   */
  public async ensureConnected(): Promise<boolean> {
    if (this.connected && this.channel) return true;
    if (config.nodeEnv === 'test' && process.env.TEST_REAL_RABBITMQ !== 'true') {
      return false;
    }
    if (Date.now() - this.lastFailedAttemptAt < 3000) {
      return false;
    }
    const ok = await this.connect();
    if (!ok) {
      this.lastFailedAttemptAt = Date.now();
    }
    return ok;
  }

  public async connect(): Promise<boolean> {
    if (this.connected && this.channel) return true;
    if (this.connecting) return false;

    // En modo test no abrir sockets TCP reales salvo que se habilite explícitamente
    if (config.nodeEnv === 'test' && process.env.TEST_REAL_RABBITMQ !== 'true') {
      return false;
    }

    this.connecting = true;
    try {
      this.connection = await amqp.connect(config.rabbitmq.url, { timeout: 2000 });
      this.channel = await this.connection.createChannel();

      // Declarar el exchange oficial de tipo topic para eventos de reservas
      await this.channel.assertExchange(config.rabbitmq.exchange, 'topic', { durable: true });

      this.connected = true;
      this.connecting = false;
      this.hasWarned = false;

      logger.info('Conectado exitosamente a RabbitMQ', {
        component: 'rabbitmq',
        exchange: config.rabbitmq.exchange
      });

      this.connection.on('error', (err: Error) => {
        this.connected = false;
        if (!this.hasWarned) {
          logger.warn('Error en conexión RabbitMQ', {
            component: 'rabbitmq',
            error: err.message
          });
          this.hasWarned = true;
        }
      });

      this.connection.on('close', () => {
        this.connected = false;
      });

      return true;
    } catch (err: unknown) {
      this.connecting = false;
      this.connected = false;
      if (!this.hasWarned) {
        logger.warn('Broker RabbitMQ no disponible; modo fallback activado', {
          component: 'rabbitmq',
          error: (err as Error).message
        });
        this.hasWarned = true;
      }
      return false;
    }
  }

  public async publishEvent(routingKey: string, payload: unknown): Promise<boolean> {
    try {
      if (!this.connected || !this.channel) {
        const ok = await this.connect();
        if (!ok || !this.channel) return false;
      }

      const content = Buffer.from(JSON.stringify(payload));
      return this.channel.publish(config.rabbitmq.exchange, routingKey, content, {
        persistent: true,
        contentType: 'application/json',
        appId: 'M9',
        timestamp: Date.now()
      });
    } catch {
      this.connected = false;
      return false;
    }
  }

  public isAvailable(): boolean {
    return this.connected;
  }

  public async close(): Promise<void> {
    try {
      if (this.channel) await this.channel.close();
      if (this.connection) await this.connection.close();
    } catch {
      // Ignorar errores en cierre
    } finally {
      this.channel = null;
      this.connection = null;
      this.connected = false;
    }
  }
}

export const rabbitClient = new RabbitMQManager();
