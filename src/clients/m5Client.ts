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

    const url = `${config.services.m5DespachoUrl}/api/v1/solicitudes`;
    try {
      const response = await HttpClient.request<M5CrearSolicitudResponse>(url, {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey
        },
        body: data,
        requestId,
        retries: 2 // Reintentos progresivos seguros gracias a la Idempotency-Key
      });
      return response;
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500) {
        throw new AppError({
          status,
          title: 'Solicitud rechazada por M5',
          detail: `El Módulo de Despacho (M5) rechazó la solicitud: ${(err as Error).message}`
        });
      }
      throw new AppError({
        status: 503,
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
