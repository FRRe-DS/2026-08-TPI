import { config } from '../config/env';
import { HttpClient } from './httpClient';
import { TipoVehiculo } from '../types/reservation';
import { AppError } from '../types/problem';
import { redisClient } from '../config/redis';

export interface M7EstimarTarifaRequest {
  distancia_km: number;
  tiempo_estimado_min: number;
  tipo_vehiculo: TipoVehiculo;
  fecha_hora: string;
}

export interface M7EstimarTarifaResponse {
  tarifa_estimada: number;
  moneda: string;
  condiciones: string;
}

export interface M7ProcesarCancelacionRequest {
  reserva_id: string;
  cliente_id: string;
  tarifa_estimada: number;
  cancelacion_tardia: boolean;
  minutos_anticipacion: number;
}

export interface M7ProcesarCancelacionResponse {
  reserva_id: string;
  cargo_aplicado: number;
  moneda: string;
  estado_financiero: 'SIN_CARGO' | 'CARGO_APLICADO';
  detalle: string;
}

export class M7Client {
  /**
   * Construye una clave de caché normalizada por franja horaria (hora UTC) y distancia redondeada
   * para maximizar cache hits en Redis (RNF-11).
   */
  public static buildTarifaCacheKey(data: M7EstimarTarifaRequest): string {
    const fecha = new Date(data.fecha_hora);
    const franjaHoraria = !isNaN(fecha.getTime())
      ? fecha.toISOString().slice(0, 13) // YYYY-MM-DDTHH
      : data.fecha_hora;
    const distRedondeada = Math.round(data.distancia_km * 10) / 10;
    const tiempoRedondeado = Math.round(data.tiempo_estimado_min);
    return `cache:m7:tarifa:${data.tipo_vehiculo}:${distRedondeada}:${tiempoRedondeado}:${franjaHoraria}`;
  }

  public static async estimarTarifa(
    data: M7EstimarTarifaRequest,
    requestId?: string
  ): Promise<M7EstimarTarifaResponse> {
    const cacheKey = this.buildTarifaCacheKey(data);
    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as M7EstimarTarifaResponse;
      }
    } catch {
      // Passthrough on cache error
    }

    let response: M7EstimarTarifaResponse;
    if (config.services.useExternalMocks) {
      response = this.mockEstimarTarifa(data);
    } else {
      const url = `${config.services.m7TarifasUrl}/api/v1/tarifas/estimar`;
      try {
        response = await HttpClient.request<M7EstimarTarifaResponse>(url, {
          method: 'POST',
          body: data,
          requestId
        });
      } catch (err: unknown) {
        const status = (err as { status?: number }).status;
        if (status && status >= 400 && status < 500) {
          throw new AppError({
            status,
            title: 'Solicitud rechazada por M7',
            detail: `El Módulo de Tarifas (M7) rechazó la solicitud: ${(err as Error).message}`
          });
        }
        throw new AppError({
          status: 503,
          title: 'Dependencia no disponible',
          detail: `El Módulo de Tarifas (M7) no respondió: ${(err as Error).message}`
        });
      }
    }

    try {
      await redisClient.set(cacheKey, JSON.stringify(response), config.redis.ttlTarifaSegundos);
    } catch {
      // Ignore cache write error
    }

    return response;
  }

  public static async procesarCancelacion(
    data: M7ProcesarCancelacionRequest,
    requestId?: string
  ): Promise<M7ProcesarCancelacionResponse> {
    if (config.services.useExternalMocks) {
      return this.mockProcesarCancelacion(data);
    }

    const url = `${config.services.m7TarifasUrl}/api/v1/tarifas/cancelacion`;
    try {
      const response = await HttpClient.request<M7ProcesarCancelacionResponse>(url, {
        method: 'POST',
        body: data,
        requestId
      });
      return response;
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status && status >= 400 && status < 500) {
        throw new AppError({
          status,
          title: 'Cancelación rechazada por M7',
          detail: `El Módulo de Tarifas (M7) rechazó la cancelación: ${(err as Error).message}`
        });
      }
      throw new AppError({
        status: 503,
        title: 'Dependencia no disponible',
        detail: `El Módulo de Tarifas (M7) no respondió al procesar la cancelación: ${(err as Error).message}`
      });
    }
  }

  private static mockProcesarCancelacion(
    data: M7ProcesarCancelacionRequest
  ): M7ProcesarCancelacionResponse {
    if (!data.cancelacion_tardia) {
      return {
        reserva_id: data.reserva_id,
        cargo_aplicado: 0,
        moneda: 'ARS',
        estado_financiero: 'SIN_CARGO',
        detalle: 'Cancelación realizada dentro de la ventana permitida sin penalidad.'
      };
    }

    // Penalidad del 30% sobre la tarifa estimada por cancelación tardía
    const cargo = Math.round(data.tarifa_estimada * 0.3 * 100) / 100;

    return {
      reserva_id: data.reserva_id,
      cargo_aplicado: cargo,
      moneda: 'ARS',
      estado_financiero: 'CARGO_APLICADO',
      detalle: `Cargo del 30% aplicado por cancelación tardía (${data.minutos_anticipacion} min antes del viaje).`
    };
  }

  private static mockEstimarTarifa(data: M7EstimarTarifaRequest): M7EstimarTarifaResponse {
    const base = data.tipo_vehiculo === 'AUTO' ? 1500 : 900;
    const porKm = data.tipo_vehiculo === 'AUTO' ? 400 : 250;
    const porMin = data.tipo_vehiculo === 'AUTO' ? 50 : 30;

    const calculo = base + data.distancia_km * porKm + data.tiempo_estimado_min * porMin;
    const tarifaEstimada = Math.round(calculo * 100) / 100;

    return {
      tarifa_estimada: tarifaEstimada,
      moneda: 'ARS',
      condiciones: 'Tarifa sujeta a demoras de tráfico y variaciones climáticas.'
    };
  }
}
