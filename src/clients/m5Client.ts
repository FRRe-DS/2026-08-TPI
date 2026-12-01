import { config } from '../config/env';
import { HttpClient } from './httpClient';
import { Direccion, TipoVehiculo } from '../types/reservation';
import { AppError } from '../types/problem';

export interface M5CrearSolicitudRequest {
  reserva_id: string;
  cliente_id: string;
  origen: Direccion;
  destino: Direccion;
  tipo_vehiculo: TipoVehiculo;
  fecha_hora: string;
  zona_horaria: string;
  tarifa_estimada: number;
}

export interface M5CrearSolicitudResponse {
  solicitud_id: string;
}

export class M5Client {
  public static async activarSolicitud(
    data: M5CrearSolicitudRequest,
    idempotencyKey: string,
    requestId?: string
  ): Promise<M5CrearSolicitudResponse> {
    if (config.services.useExternalMocks) {
      return this.mockActivarSolicitud(data);
    }

    const url = `${config.services.m5DespachoUrl}/solicitudes/desde-reserva`;
    const body: Record<string, unknown> = {
      reserva_id: data.reserva_id,
      cliente_id: data.cliente_id,
      origen_latitud: data.origen.latitud,
      origen_longitud: data.origen.longitud,
      destino_latitud: data.destino.latitud,
      destino_longitud: data.destino.longitud,
      tipo_vehiculo: data.tipo_vehiculo
    };
    if (typeof data.tarifa_estimada === 'number' && data.tarifa_estimada >= 0) {
      body.tarifa_estimada = {
        moneda: 'ARS',
        total_estimado: data.tarifa_estimada
      };
    }

    try {
      const response = await HttpClient.request<{ solicitud_id: string }>(url, {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey
        },
        body,
        requestId,
        retries: 2 // Reintentos progresivos seguros gracias a la Idempotency-Key
      });
      return { solicitud_id: response.solicitud_id };
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status === 409) {
        throw new AppError({
          status: 409,
          code: 'CONFLICTO',
          title: 'Conflicto de despacho en M5',
          detail: 'M5 ya tiene una solicitud para esta reserva con otros datos'
        });
      }
      if (status === 422) {
        throw new AppError({
          status: 422,
          code: 'REGLA_INCUMPLIDA',
          title: 'Solicitud rechazada por M5',
          detail: `M5 rechazó la activación: ${(err as Error).message}`
        });
      }
      if (status === 400) {
        throw new AppError({
          status: 400,
          code: 'DATOS_INVALIDOS',
          title: 'Solicitud rechazada por M5',
          detail: `M5 rechazó los datos de la solicitud de despacho: ${(err as Error).message}`
        });
      }
      throw new AppError({
        status: 503,
        code: 'SERVICIO_NO_DISPONIBLE',
        title: 'Dependencia no disponible',
        detail: `El Módulo de Despacho (M5) no respondió: ${(err as Error).message}`
      });
    }
  }

  private static mockActivarSolicitud(data: M5CrearSolicitudRequest): M5CrearSolicitudResponse {
    return {
      solicitud_id: `sol-m5-${data.reserva_id.substring(0, 8)}`
    };
  }
}
