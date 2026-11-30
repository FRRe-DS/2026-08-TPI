import { v4 as uuidv4 } from 'uuid';
import { config } from '../config/env';
import { HttpClient } from './httpClient';
import { TipoEvento, TipoVehiculo } from '../types/reservation';
import { rabbitClient } from '../config/rabbitmq';
import { logger } from '../config/logger';

export interface M8NotificacionEventoRequest {
  evento_id?: string;
  tipo_evento: TipoEvento;
  reserva_id: string;
  cliente_id: string;
  fecha_hora: string;
  zona_horaria: string;
  origen_direccion: string;
  destino_direccion: string;
  tipo_vehiculo: TipoVehiculo;
  tarifa_estimada: number | null;
  motivo_cancelacion?: string | null;
  ocurrido_en: string;
}

const ROUTING_KEY_MAP: Record<TipoEvento, string> = {
  RESERVA_CREADA: 'reserva.creada',
  RESERVA_CONFIRMADA: 'reserva.confirmada',
  RESERVA_MODIFICADA: 'reserva.modificada',
  RESERVA_RECORDATORIO: 'reserva.recordatorio',
  RESERVA_CANCELADA: 'reserva.cancelada',
  RESERVA_ACTIVADA: 'reserva.activada',
  RESERVA_VENCIDA: 'reserva.vencida'
};

export class M8Client {
  public static async notificarEvento(
    evento: M8NotificacionEventoRequest,
    requestId?: string
  ): Promise<void> {
    const eventoId = evento.evento_id || uuidv4();

    // Formato oficial del contrato común de M8 (openapi-g7 / openapi-g10: EventoEntrada)
    const detalle: Record<string, unknown> = {
      origen: evento.origen_direccion,
      destino: evento.destino_direccion,
      fechaProgramada: evento.fecha_hora,
      zonaHoraria: evento.zona_horaria,
      tipoVehiculo: evento.tipo_vehiculo
    };
    if (evento.motivo_cancelacion) {
      detalle.motivo = evento.motivo_cancelacion;
    }
    if (typeof evento.tarifa_estimada === 'number') {
      detalle.importe = {
        monto: evento.tarifa_estimada,
        moneda: 'ARS'
      };
    }

    const eventoContratoM8 = {
      eventoId,
      tipo: evento.tipo_evento,
      origen: 'M9',
      ocurridoEn: evento.ocurrido_en,
      reservaId: evento.reserva_id,
      destinatarios: [
        {
          usuarioId: evento.cliente_id,
          rol: 'CLIENTE'
        }
      ],
      detalle
    };

    const payloadRabbit = {
      ...eventoContratoM8,
      tipo_evento: evento.tipo_evento,
      reserva_id: evento.reserva_id,
      evento_id: eventoId,
      requestId
    };

    // 1. Mensajería Asíncrona con RabbitMQ (RNF-10 / RF-8.8 / RNF-09)
    const routingKey = ROUTING_KEY_MAP[evento.tipo_evento] || 'reserva.evento';

    let publishedToBroker = false;
    try {
      publishedToBroker = await rabbitClient.publishEvent(routingKey, payloadRabbit);
    } catch {
      publishedToBroker = false;
    }

    if (publishedToBroker) {
      logger.info('Evento publicado en RabbitMQ hacia M8', {
        component: 'm8Client',
        routingKey,
        eventoId,
        reservaId: evento.reserva_id,
        requestId
      });
    }

    // 2. Modo mock en tests/desarrollo
    if (config.services.useExternalMocks) {
      if (!publishedToBroker) {
        logger.info(`[M8Client Mock] Notificación enviada: ${evento.tipo_evento}`, {
          component: 'm8Client',
          eventoId,
          reservaId: evento.reserva_id,
          requestId
        });
      }
      return;
    }

    // 3. Entrega HTTP oficial al contrato M8 (POST /api/v1/eventos -> 202 Accepted con idempotencia por eventoId)
    const url = `${config.services.m8NotificacionesUrl}/api/v1/eventos`;
    try {
      await HttpClient.request(url, {
        method: 'POST',
        body: eventoContratoM8,
        requestId,
        timeoutMs: 2000
      });
      logger.info(`Evento ${evento.tipo_evento} entregado a M8 vía POST /api/v1/eventos`, {
        component: 'm8Client',
        eventoId,
        reservaId: evento.reserva_id,
        requestId
      });
    } catch (err: unknown) {
      // Regla de negocio explícita: "Si M8 no responde: la reserva sigue su curso."
      logger.warn('No se pudo entregar notificación a M8; la operación continúa', {
        component: 'm8Client',
        eventoId,
        reservaId: evento.reserva_id,
        requestId,
        error: (err as Error).message
      });
    }
  }
}
