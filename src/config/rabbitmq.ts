import amqp from 'amqplib';
import { config } from './env';

class RabbitMQManager {
  private connection: any = null;
  private channel: any = null;
  private connecting = false;
  private connected = false;
  private hasWarned = false;

  public async connect(): Promise<boolean> {
    if (this.connected && this.channel) return true;
    if (this.connecting) return false;

    this.connecting = true;
    try {
      this.connection = await amqp.connect(config.rabbitmq.url);
      this.channel = await this.connection.createChannel();

      // Declarar el exchange oficial de tipo topic para eventos de reservas
      await this.channel.assertExchange(config.rabbitmq.exchange, 'topic', { durable: true });

      this.connected = true;
      this.connecting = false;

      if (config.nodeEnv !== 'test') {
        console.log(`[RabbitMQ] Conectado exitosamente. Exchange: '${config.rabbitmq.exchange}'`);
      }

      this.connection.on('error', (err: Error) => {
        this.connected = false;
        if (!this.hasWarned && config.nodeEnv !== 'test') {
          console.warn('[RabbitMQ] Error en conexión:', err.message);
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
      if (!this.hasWarned && config.nodeEnv !== 'test') {
        console.warn(`[RabbitMQ] Broker no disponible en ${config.rabbitmq.url}. Modo fallback activado.`);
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
        timestamp: Date.now()
      });
    } catch (err) {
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
      // Ignore on close
    } finally {
      this.channel = null;
      this.connection = null;
      this.connected = false;
    }
  }
}

export const rabbitClient = new RabbitMQManager();
