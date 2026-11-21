import { ReservationRepository } from '../repositories/reservationRepository';
import { HistoryRepository } from '../repositories/historyRepository';
import { ActivationService } from './activationService';
import { M8Client } from '../clients/m8Client';
import { redisClient } from '../config/redis';
import { config } from '../config/env';
import { logger } from '../config/logger';
import { JwtUserPayload } from '../types/auth';

const SYSTEM_USER: JwtUserPayload = {
  sub: 'SISTEMA_SCHEDULER',
  roles: ['reservas-be', 'SERVICIO']
};

export class ReservationScheduler {
  private static timer: NodeJS.Timeout | null = null;
  private static isRunning = false;

  /**
   * Inicia el monitoreo periódico:
   * - RF-9.11: Expiración automática de reservas vencidas sin despacho
   * - RF-9.8: Envío de recordatorios previos configurables hacia M8
   * - RF-9.9: Activación automática en ventana de despacho hacia M5
   */
  public static start(intervalMs: number = config.scheduler.intervalMs): void {
    if (this.timer) return;

    logger.info('Scheduler de reservas iniciado', {
      component: 'scheduler',
      intervalMs,
      activationWindowMinutes: config.scheduler.activationWindowMinutes,
      reminderWindowMinutes: config.scheduler.reminderWindowMinutes
    });

    this.ejecutarCiclo();

    this.timer = setInterval(() => {
      this.ejecutarCiclo();
    }, intervalMs);
  }

  /**
   * Detiene el timer para un apagado limpio (Graceful Shutdown)
   */
  public static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info('Scheduler de reservas detenido', { component: 'scheduler' });
    }
  }

  /**
   * RF-9.11: Marca automáticamente como VENCIDA toda reserva PENDIENTE/CONFIRMADA sin despacho cuya hora ya expiró.
   */
  public static async procesarVencimientos(): Promise<number> {
    const vencidas = await ReservationRepository.obtenerVencidasParaExpirar();
    let expiradasCount = 0;

    for (const reserva of vencidas) {
      const requestId = `sched-exp-${Date.now()}`;
      try {
        const actualizada = await ReservationRepository.actualizarCondicional(
          reserva.id,
          { estadosPermitidos: ['PENDIENTE', 'CONFIRMADA'], sinDespacho: true },
          { estado: 'VENCIDA' }
        );
        if (!actualizada) continue;

        await redisClient.del(`cache:reserva:${reserva.id}`).catch(() => {});

        await HistoryRepository.registrar({
          reservaId: reserva.id,
          tipoEvento: 'RESERVA_VENCIDA',
          estadoAnterior: reserva.estado,
          estadoNuevo: 'VENCIDA',
          actor: SYSTEM_USER.sub,
          detalles: {
            rolActor: 'SISTEMA',
            motivo: 'Expiración automática por fechaHora alcanzada sin despacho'
          }
        });

        await M8Client.notificarEvento(
          {
            tipo_evento: 'RESERVA_VENCIDA',
            reserva_id: reserva.id,
            cliente_id: reserva.clienteId,
            fecha_hora: reserva.fechaHora,
            zona_horaria: reserva.zonaHoraria,
            origen_direccion: reserva.origen.direccion,
            destino_direccion: reserva.destino.direccion,
            tipo_vehiculo: reserva.tipoVehiculo,
            tarifa_estimada: reserva.tarifaEstimada,
            ocurrido_en: new Date().toISOString()
          },
          requestId
        );

        expiradasCount++;
        logger.info('Reserva expirada automáticamente por tiempo vencido', {
          component: 'scheduler',
          reservaId: reserva.id,
          requestId
        });
      } catch (error) {
        logger.error('Error al vencer reserva expirada', {
          component: 'scheduler',
          reservaId: reserva.id,
          error: (error as Error).message
        });
      }
    }

    return expiradasCount;
  }

  /**
   * RF-9.8: Emite recordatorios previos configurables hacia M8 (una sola vez por reserva).
   */
  public static async procesarRecordatorios(): Promise<number> {
    const ventana = config.scheduler.reminderWindowMinutes;
    const pendientes = await ReservationRepository.obtenerPendientesDeRecordatorio(ventana);
    let enviadosCount = 0;

    for (const reserva of pendientes) {
      const requestId = `sched-rem-${Date.now()}`;
      try {
        // Marcado atómico previo: evita duplicados ante múltiples réplicas o ciclos solapados
        const marcada = await ReservationRepository.marcarRecordatorioEnviado(reserva.id);
        if (!marcada) continue;

        await redisClient.del(`cache:reserva:${reserva.id}`).catch(() => {});

        await HistoryRepository.registrar({
          reservaId: reserva.id,
          tipoEvento: 'RESERVA_RECORDATORIO',
          estadoAnterior: reserva.estado,
          estadoNuevo: reserva.estado,
          actor: SYSTEM_USER.sub,
          detalles: {
            rolActor: 'SISTEMA',
            ventanaMinutos: ventana,
            accion: 'Recordatorio previo emitido hacia M8'
          }
        });

        await M8Client.notificarEvento(
          {
            tipo_evento: 'RESERVA_RECORDATORIO',
            reserva_id: reserva.id,
            cliente_id: reserva.clienteId,
            fecha_hora: reserva.fechaHora,
            zona_horaria: reserva.zonaHoraria,
            origen_direccion: reserva.origen.direccion,
            destino_direccion: reserva.destino.direccion,
            tipo_vehiculo: reserva.tipoVehiculo,
            tarifa_estimada: reserva.tarifaEstimada,
            ocurrido_en: new Date().toISOString()
          },
          requestId
        );

        enviadosCount++;
        logger.info('Recordatorio RF-9.8 emitido hacia M8', {
          component: 'scheduler',
          reservaId: reserva.id,
          requestId
        });
      } catch (error) {
        logger.error('Error al emitir recordatorio de reserva', {
          component: 'scheduler',
          reservaId: reserva.id,
          error: (error as Error).message
        });
      }
    }

    return enviadosCount;
  }

  /**
   * Ciclo completo de verificación: vencimientos (RF-9.11), recordatorios (RF-9.8) y activaciones (RF-9.9)
   */
  public static async ejecutarCiclo(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      // 1. Expirar reservas cuya fecha_hora ya pasó sin despacho (RF-9.11)
      await this.procesarVencimientos();

      // 2. Emitir recordatorios previos configurables (RF-9.8)
      await this.procesarRecordatorios();

      // 3. Buscar reservas CONFIRMADA vigentes dentro de la ventana de despacho (RF-9.9)
      const ventanaActivacion = config.scheduler.activationWindowMinutes;
      const reservasPendientes = await ReservationRepository.obtenerPendientesDeActivacion(ventanaActivacion);

      for (const reserva of reservasPendientes) {
        try {
          await ActivationService.activarReserva(
            reserva.id,
            SYSTEM_USER,
            `sched-${Date.now()}`
          );
          logger.info('Reserva activada automáticamente hacia M5', {
            component: 'scheduler',
            reservaId: reserva.id
          });
        } catch (error) {
          logger.error('Error al activar reserva desde scheduler', {
            component: 'scheduler',
            reservaId: reserva.id,
            error: (error as Error).message
          });
        }
      }
    } catch (err) {
      logger.error('Error en ciclo de verificación del scheduler', {
        component: 'scheduler',
        error: (err as Error).message
      });
    } finally {
      this.isRunning = false;
    }
  }
}
