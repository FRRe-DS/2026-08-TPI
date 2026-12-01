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
  tipo_vehiculo?: TipoVehiculo;
  motivo?: string;
}

export interface M7ProcesarCancelacionResponse {
  reserva_id: string;
  cargo_aplicado: number;
  moneda: string;
  estado_financiero: 'SIN_CARGO' | 'CARGO_APLICADO';
  detalle: string;
}

interface M7EstimacionApiResponse {
  regla_id?: string;
  moneda?: string;
  desglose?: {
    tarifa_base?: number;
    cargo_distancia?: number;
    cargo_tiempo?: number;
    multiplicador_demanda?: number;
    total?: number;
  };
  tarifa_estimada?: number;
  condiciones?: string;
}

interface M7CargoCancelacionApiResponse {
  id?: string;
  reserva_id?: string;
  monto?: number;
  cargo_aplicado?: number;
  moneda?: string;
  estado?: string;
  estado_financiero?: 'SIN_CARGO' | 'CARGO_APLICADO';
  detalle?: string;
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
      const url = `${config.services.m7TarifasUrl}/api/v1/tarifas/estimaciones`;
      const m7Body: Record<string, unknown> = {
        tipo_vehiculo: data.tipo_vehiculo.toLowerCase(),
        distancia_km: data.distancia_km,
        duracion_estimada_min: Math.max(1, Math.round(data.tiempo_estimado_min))
      };
      if (data.fecha_hora) {
        m7Body.fecha_hora = data.fecha_hora;
      }

      try {
        const raw = await HttpClient.request<M7EstimacionApiResponse>(url, {
          method: 'POST',
          body: m7Body,
          requestId
        });
        const total = Number(raw.desglose?.total ?? raw.tarifa_estimada ?? 0);
        response = {
          tarifa_estimada: total,
          moneda: raw.moneda || 'ARS',
          condiciones: raw.condiciones || 'Tarifa calculada por M7 según regla vigente.'
        };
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

    // Según el contrato oficial de M7 (openapi-g6.yml), POST /api/v1/cargos-cancelacion
    // solo se invoca cuando la cancelación lleva cargo (cancelación tardía).
    if (!data.cancelacion_tardia) {
      return {
        reserva_id: data.reserva_id,
        cargo_aplicado: 0,
        moneda: 'ARS',
        estado_financiero: 'SIN_CARGO',
        detalle: 'Cancelación realizada dentro de la ventana permitida sin penalidad.'
      };
    }

    const url = `${config.services.m7TarifasUrl}/api/v1/cargos-cancelacion`;
    const m7Body = {
      reserva_id: data.reserva_id,
      cliente_id: data.cliente_id,
      tipo_vehiculo: (data.tipo_vehiculo || 'AUTO').toLowerCase(),
      metodo: 'tarjeta',
      motivo: (data.motivo || `Cancelación tardía (${data.minutos_anticipacion} min antes del viaje)`).slice(0, 500)
    };

    try {
      const raw = await HttpClient.request<M7CargoCancelacionApiResponse>(url, {
        method: 'POST',
        headers: {
          'Idempotency-Key': `cancelacion-${data.reserva_id}`
        },
        body: m7Body,
        requestId
      });
      const cargo = Number(raw.monto ?? raw.cargo_aplicado ?? 0);
      return {
        reserva_id: raw.reserva_id || data.reserva_id,
        cargo_aplicado: cargo,
        moneda: raw.moneda || 'ARS',
        estado_financiero: raw.estado_financiero || (cargo > 0 ? 'CARGO_APLICADO' : 'SIN_CARGO'),
        detalle:
          raw.detalle ||
          `Cargo por cancelación registrado en M7 (pago ${raw.id || 'N/A'}, estado ${raw.estado || 'pendiente'}).`
      };
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      // Alineado con contrato M7 y G9: 409 (ya existía cargo para la reserva) y 422 (regla activa con cargo 0)
      // no bloquean la cancelación de la reserva.
      if (status === 409) {
        return {
          reserva_id: data.reserva_id,
          cargo_aplicado: 0,
          moneda: 'ARS',
          estado_financiero: 'CARGO_APLICADO',
          detalle: 'Cargo por cancelación ya registrado previamente en M7 (409 idempotente).'
        };
      }
      if (status === 422) {
        return {
          reserva_id: data.reserva_id,
          cargo_aplicado: 0,
          moneda: 'ARS',
          estado_financiero: 'SIN_CARGO',
          detalle: 'La regla activa de M7 no define cargo por cancelación para este vehículo (422).'
        };
      }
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
