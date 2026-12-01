import { ReservationRepository } from '../repositories/reservationRepository';
import { HistoryRepository } from '../repositories/historyRepository';
import { M5Client } from '../clients/m5Client';
import { M8Client } from '../clients/m8Client';
import { DespachoWebhookDTO, ReservaDTO } from '../types/reservation';
import { JwtUserPayload } from '../types/auth';
import { isAuthorizedPrivilegedUser } from '../middlewares/auth';
import { AppError } from '../types/problem';
import { redisClient } from '../config/redis';
import { logger } from '../config/logger';
import { resolveRolActor } from './reservationService';
import {
  reservasActivacionDuracionHistogram,
  reservasActivacionesCounter
} from '../telemetry/metrics';

export interface ActivarReservaResult {
  reservaId: string;
  solicitudId: string;
  estado: string;
  mensaje: string;
}

export class ActivationService {
  /**
   * RF-9.9 / RF-9.10 / RNF-08
   * Activación programada hacia M5 (Solicitud y Despacho) con lock distribuido,
   * UPDATE condicional atómico e Idempotency-Key.
   */
  public static async activarReserva(
    id: string,
    user: JwtUserPayload,
    requestId?: string
  ): Promise<ReservaDTO> {
    const esAutorizado = isAuthorizedPrivilegedUser(user);
    if (!esAutorizado) {
      throw new AppError({
        status: 403,
        title: 'Acceso no autorizado',
        detail: 'Solo operadores o procesos de servicio pueden activar reservas en despacho.'
      });
    }

    const lockKey = `lock:reserva:${id}`;
    const lockToken = await redisClient.acquireLock(lockKey, 15);
    if (!lockToken) {
      // Otra petición concurrente (ej. scheduler + operador) está activando la misma reserva
      await new Promise((r) => setTimeout(r, 60));
      const actual = await ReservationRepository.obtenerPorId(id);
      if (actual?.solicitudDespachoId) {
        return actual;
      }
      throw new AppError({
        status: 409,
        code: 'CONFLICTO',
        title: 'Activación en curso',
        detail: 'La reserva ya está siendo activada por otra operación concurrente.'
      });
    }

    try {
      const reserva = await ReservationRepository.obtenerPorId(id);
      if (!reserva) {
        throw new AppError({
          status: 404,
          title: 'Reserva no encontrada',
          detail: `No existe la reserva con ID ${id}`
        });
      }

      // Idempotencia estricta: si ya posee solicitud_despacho_id, devolvemos la misma sin duplicar hacia M5
      if (reserva.solicitudDespachoId) {
        return reserva;
      }

      // Validar estado CONFIRMADA
      if (reserva.estado !== 'CONFIRMADA') {
        throw new AppError({
          status: 409,
          title: 'Estado incompatible',
          detail: `Solo reservas en estado CONFIRMADA pueden ser activadas en despacho. Estado actual: ${reserva.estado}`
        });
      }

      // Llamada resiliente a M5 con Idempotency-Key
      const inicioActivacion = Date.now();
      let m5Response;
      try {
        m5Response = await M5Client.activarSolicitud(
          {
            reserva_id: reserva.id,
            cliente_id: reserva.clienteId,
            origen: reserva.origen,
            destino: reserva.destino,
            tipo_vehiculo: reserva.tipoVehiculo,
            fecha_hora: reserva.fechaHora,
            zona_horaria: reserva.zonaHoraria,
            tarifa_estimada: reserva.tarifaEstimada || 0
          },
          reserva.claveIdempotencia,
          requestId
        );
        reservasActivacionesCounter.add(1, { resultado: 'enviada' });
        reservasActivacionDuracionHistogram.record(Date.now() - inicioActivacion, { resultado: 'enviada' });
      } catch (error) {
        reservasActivacionesCounter.add(1, { resultado: 'error' });
        reservasActivacionDuracionHistogram.record(Date.now() - inicioActivacion, { resultado: 'error' });
        throw error;
      }

      // UPDATE atómico condicional: garantiza una única asignación de despacho (RNF-08 / RF-9.10)
      const actualizada = await ReservationRepository.actualizarCondicional(
        reserva.id,
        { estadosPermitidos: ['CONFIRMADA'], sinDespacho: true },
        { solicitud_despacho_id: m5Response.solicitud_id }
      );

      if (!actualizada) {
        const vigente = await ReservationRepository.obtenerPorId(reserva.id);
        if (vigente?.solicitudDespachoId) {
          return vigente;
        }
        throw new AppError({
          status: 409,
          code: 'CONFLICTO',
          title: 'Estado incompatible',
          detail: 'La reserva cambió de estado durante la activación.'
        });
      }

      await redisClient.del(`cache:reserva:${reserva.id}`).catch(() => {});

      // Registrar en Historial con rolActor real del token
      await HistoryRepository.registrar({
        reservaId: reserva.id,
        tipoEvento: 'RESERVA_ACTIVADA',
        estadoAnterior: reserva.estado,
        estadoNuevo: reserva.estado,
        actor: user.sub,
        detalles: {
          rolActor: resolveRolActor(user),
          solicitudId: m5Response.solicitud_id,
          accion: 'Activación enviada a Solicitud y Despacho (M5)'
        }
      });

      return actualizada;
    } finally {
      await redisClient.releaseLock(lockKey, lockToken);
    }
  }

  /**
   * RF-9.10 / RF-9.11
   * Webhook callback recibido desde M5 notificando resultado de búsqueda de conductor.
   * Incluye protección de máquina de estados (prohíbe sobrescribir estados finales CANCELADA/VENCIDA).
   */
  public static async procesarWebhookDespacho(
    id: string,
    payload: DespachoWebhookDTO,
    requestId?: string
  ): Promise<{ mensaje: string; reservaId: string; estadoActual: string }> {
    const lockKey = `lock:reserva:${id}`;
    const lockToken = await redisClient.acquireLock(lockKey, 10);
    if (!lockToken) {
      throw new AppError({
        status: 409,
        code: 'CONFLICTO',
        title: 'Webhook concurrente en curso',
        detail: 'La reserva está siendo actualizada por otra notificación en este momento.'
      });
    }

    try {
      const reserva = await ReservationRepository.obtenerPorId(id);
      if (!reserva) {
        throw new AppError({
          status: 404,
          title: 'Reserva no encontrada',
          detail: `No existe la reserva con ID ${id}`
        });
      }

      if (
        reserva.solicitudDespachoId &&
        payload.solicitud_id &&
        reserva.solicitudDespachoId !== payload.solicitud_id
      ) {
        throw new AppError({
          status: 409,
          code: 'CONFLICTO',
          title: 'Solicitud de despacho no coincide',
          detail: 'El solicitud_id no corresponde a esta reserva'
        });
      }

      // Idempotencia estricta: "Si el mismo aviso llega dos veces, respondemos 200 sin volver a procesarlo."
      if (
        (payload.resultado === 'CONFIRMADA' && reserva.estado === 'ACTIVADA') ||
        (payload.resultado === 'VENCIDA' && reserva.estado === 'VENCIDA')
      ) {
        return {
          mensaje: 'Aviso ya procesado previamente (Idempotente).',
          reservaId: reserva.id,
          estadoActual: reserva.estado
        };
      }

      // Guarda de máquina de estados (RF-9.11): CANCELADA y VENCIDA son estados finales inmutables
      if (reserva.estado === 'CANCELADA' || reserva.estado === 'VENCIDA') {
        throw new AppError({
          status: 409,
          code: 'ESTADO_INVALIDO',
          title: 'Transición de estado no permitida',
          detail: `No se puede aplicar resultado '${payload.resultado}' sobre una reserva en estado final '${reserva.estado}'.`
        });
      }

      if (payload.resultado === 'CONFIRMADA') {
        if (reserva.estado !== 'CONFIRMADA') {
          throw new AppError({
            status: 409,
            code: 'ESTADO_INVALIDO',
            title: 'Transición de estado no permitida',
            detail: `Solo una reserva CONFIRMADA puede transicionar a ACTIVADA. Estado actual: ${reserva.estado}`
          });
        }

        const actualizada = await ReservationRepository.actualizarCondicional(
          id,
          { estadosPermitidos: ['CONFIRMADA'] },
          {
            estado: 'ACTIVADA',
            solicitud_despacho_id: payload.solicitud_id || reserva.solicitudDespachoId
          }
        );

        if (!actualizada) {
          throw new AppError({
            status: 409,
            code: 'ESTADO_INVALIDO',
            title: 'Conflicto de estado',
            detail: 'La reserva cambió de estado antes de confirmar el despacho.'
          });
        }

        await redisClient.del(`cache:reserva:${id}`).catch(() => {});

        await HistoryRepository.registrar({
          reservaId: id,
          tipoEvento: 'RESERVA_ACTIVADA',
          estadoAnterior: reserva.estado,
          estadoNuevo: 'ACTIVADA',
          actor: 'M5_DESPACHO',
          detalles: {
            rolActor: 'SISTEMA',
            solicitudId: payload.solicitud_id,
            fecha: payload.fecha
          }
        });

        M8Client.notificarEvento(
          {
            tipo_evento: 'RESERVA_ACTIVADA',
            reserva_id: id,
            cliente_id: reserva.clienteId,
            fecha_hora: reserva.fechaHora,
            zona_horaria: reserva.zonaHoraria,
            origen_direccion: reserva.origen.direccion,
            destino_direccion: reserva.destino.direccion,
            tipo_vehiculo: reserva.tipoVehiculo,
            tarifa_estimada: reserva.tarifaEstimada,
            ocurrido_en: payload.fecha || new Date().toISOString()
          },
          requestId
        ).catch((err) =>
          logger.warn('Error al emitir notificación M8', {
            reservaId: id,
            requestId,
            error: (err as Error).message
          })
        );

        reservasActivacionesCounter.add(1, { resultado: 'confirmada' });

        return {
          mensaje: 'Despacho confirmado y reserva transicionada a ACTIVADA.',
          reservaId: id,
          estadoActual: 'ACTIVADA'
        };
      } else if (payload.resultado === 'VENCIDA') {
        const actualizada = await ReservationRepository.actualizarCondicional(
          id,
          { estadosPermitidos: ['PENDIENTE', 'CONFIRMADA', 'ACTIVADA'] },
          {
            estado: 'VENCIDA',
            solicitud_despacho_id: payload.solicitud_id || reserva.solicitudDespachoId
          }
        );

        if (!actualizada) {
          throw new AppError({
            status: 409,
            code: 'ESTADO_INVALIDO',
            title: 'Conflicto de estado',
            detail: 'La reserva cambió de estado antes de marcarse como VENCIDA.'
          });
        }

        await redisClient.del(`cache:reserva:${id}`).catch(() => {});

        await HistoryRepository.registrar({
          reservaId: id,
          tipoEvento: 'RESERVA_VENCIDA',
          estadoAnterior: reserva.estado,
          estadoNuevo: 'VENCIDA',
          actor: 'M5_DESPACHO',
          detalles: {
            rolActor: 'SISTEMA',
            solicitudId: payload.solicitud_id,
            fecha: payload.fecha
          }
        });

        M8Client.notificarEvento(
          {
            tipo_evento: 'RESERVA_VENCIDA',
            reserva_id: id,
            cliente_id: reserva.clienteId,
            fecha_hora: reserva.fechaHora,
            zona_horaria: reserva.zonaHoraria,
            origen_direccion: reserva.origen.direccion,
            destino_direccion: reserva.destino.direccion,
            tipo_vehiculo: reserva.tipoVehiculo,
            tarifa_estimada: reserva.tarifaEstimada,
            ocurrido_en: payload.fecha || new Date().toISOString()
          },
          requestId
        ).catch((err) =>
          logger.warn('Error al emitir notificación M8', {
            reservaId: id,
            requestId,
            error: (err as Error).message
          })
        );

        reservasActivacionesCounter.add(1, { resultado: 'vencida' });

        return {
          mensaje: 'Búsqueda sin conductor y reserva transicionada a VENCIDA.',
          reservaId: id,
          estadoActual: 'VENCIDA'
        };
      } else {
        throw new AppError({
          status: 400,
          title: 'Resultado de despacho no reconocido',
          detail: `El resultado '${payload.resultado}' no es válido. Debe ser CONFIRMADA o VENCIDA.`
        });
      }
    } finally {
      await redisClient.releaseLock(lockKey, lockToken);
    }
  }
}
