import { config } from '../config/env';
import { HttpClient } from './httpClient';
import { AppError } from '../types/problem';
import { Direccion, TipoVehiculo } from '../types/reservation';

export interface M4ValidarEstimarRequest {
  origen: { latitud: number; longitud: number };
  destino: { latitud: number; longitud: number };
  tipo_vehiculo: TipoVehiculo;
  fecha_hora: string;
}

export interface M4ValidarEstimarResponse {
  origen_valido: boolean;
  destino_valido: boolean;
  motivo: 'FUERA_DE_COBERTURA' | 'COORDENADAS_INVALIDAS' | null;
  distancia_km: number;
  tiempo_estimado_min: number;
}

export interface M4RutaEstimacionResponse {
  distancia_estimada_km?: number;
  eta_minutos?: number;
  calculado_en?: string;
  fuente?: string;
  // Compatibilidad con mocks antiguos
  origen_valido?: boolean;
  destino_valido?: boolean;
  motivo?: 'FUERA_DE_COBERTURA' | 'COORDENADAS_INVALIDAS' | null;
  distancia_km?: number;
  tiempo_estimado_min?: number;
}

export interface M4GeocodificacionResponse {
  coincidencias?: Array<{ latitud: number; longitud: number }>;
}

export class M4Client {
  public static async geocodificar(direccion: string, requestId?: string): Promise<Direccion> {
    const dirTrim = direccion.trim();
    if (config.services.useExternalMocks) {
      return this.mockGeocodificar(dirTrim);
    }

    const url = `${config.services.m4UbicacionUrl}/api/v1/geocodificaciones`;
    try {
      const response = await HttpClient.request<M4GeocodificacionResponse>(url, {
        method: 'POST',
        body: {
          direccion: dirTrim,
          localidad: 'Resistencia',
          pais: 'AR'
        },
        requestId,
        retries: 2
      });

      if (!Array.isArray(response?.coincidencias)) {
        throw new AppError({
          status: 503,
          code: 'SERVICIO_NO_DISPONIBLE',
          title: 'Dependencia no disponible',
          detail: 'M4 devolvió una geocodificación inválida'
        });
      }

      if (response.coincidencias.length === 0) {
        throw new AppError({
          status: 422,
          code: 'REGLA_INCUMPLIDA',
          title: 'Fuera de cobertura',
          detail: 'La dirección está fuera de la zona de cobertura (FUERA_DE_COBERTURA).'
        });
      }

      const primera = response.coincidencias[0];
      if (
        !primera ||
        !Number.isFinite(primera.latitud) ||
        Math.abs(primera.latitud) > 90 ||
        !Number.isFinite(primera.longitud) ||
        Math.abs(primera.longitud) > 180
      ) {
        throw new AppError({
          status: 503,
          code: 'SERVICIO_NO_DISPONIBLE',
          title: 'Dependencia no disponible',
          detail: 'M4 devolvió coordenadas inválidas'
        });
      }

      return {
        direccion: dirTrim,
        latitud: primera.latitud,
        longitud: primera.longitud
      };
    } catch (err: unknown) {
      if (err instanceof AppError) {
        throw err;
      }
      const status = (err as { status?: number }).status;
      if (status && [400, 422, 429].includes(status)) {
        throw new AppError({
          status,
          code: 'SOLICITUD_RECHAZADA_POR_M4',
          title: 'Solicitud rechazada por M4',
          detail: `El Módulo de Ubicación (M4) rechazó la geocodificación: ${(err as Error).message}`
        });
      }
      throw new AppError({
        status: 503,
        code: 'SERVICIO_NO_DISPONIBLE',
        title: 'Dependencia no disponible',
        detail: `El Módulo de Ubicación (M4) no respondió: ${(err as Error).message}`
      });
    }
  }

  public static async validarYEstimar(
    data: M4ValidarEstimarRequest,
    requestId?: string
  ): Promise<M4ValidarEstimarResponse> {
    if (config.services.useExternalMocks) {
      return this.mockValidarYEstimar(data);
    }

    const params = new URLSearchParams({
      origen_latitud: String(data.origen.latitud),
      origen_longitud: String(data.origen.longitud),
      destino_latitud: String(data.destino.latitud),
      destino_longitud: String(data.destino.longitud),
      tipo_vehiculo: data.tipo_vehiculo
    });
    const url = `${config.services.m4UbicacionUrl}/api/v1/rutas/estimacion?${params.toString()}`;
    try {
      const response = await HttpClient.request<M4RutaEstimacionResponse>(url, {
        method: 'GET',
        requestId
      });

      const distanciaKm = response.distancia_estimada_km ?? response.distancia_km;
      const tiempoMin = response.eta_minutos ?? response.tiempo_estimado_min;

      return {
        origen_valido: response.origen_valido ?? true,
        destino_valido: response.destino_valido ?? true,
        motivo: response.motivo ?? null,
        distancia_km: typeof distanciaKm === 'number' ? distanciaKm : 0,
        tiempo_estimado_min: typeof tiempoMin === 'number' ? tiempoMin : 0
      };
    } catch (err: unknown) {
      const status = (err as { status?: number }).status;
      if (status && [400, 422, 429].includes(status)) {
        throw new AppError({
          status,
          code: 'SOLICITUD_RECHAZADA_POR_M4',
          title: 'Solicitud rechazada por M4',
          detail: `El Módulo de Ubicación (M4) rechazó la solicitud: ${(err as Error).message}`
        });
      }
      throw new AppError({
        status: 503,
        code: 'SERVICIO_NO_DISPONIBLE',
        title: 'Dependencia no disponible',
        detail: `El Módulo de Ubicación (M4) no respondió: ${(err as Error).message}`
      });
    }
  }

  private static mockGeocodificar(direccion: string): Direccion {
    const lower = direccion.toLowerCase();
    if (lower.includes('fuera de cobertura')) {
      throw new AppError({
        status: 422,
        code: 'REGLA_INCUMPLIDA',
        title: 'Fuera de cobertura',
        detail: 'La dirección está fuera de la zona de cobertura (FUERA_DE_COBERTURA).'
      });
    }
    if (lower.includes('utn') || lower.includes('french')) {
      return { direccion, latitud: -27.4514, longitud: -58.9867 };
    }
    if (lower.includes('aeropuerto')) {
      return { direccion, latitud: -27.45, longitud: -59.0561 };
    }
    if (lower.includes('terminal')) {
      return { direccion, latitud: -27.4606, longitud: -58.9839 };
    }
    return { direccion, latitud: -27.4525, longitud: -58.985 };
  }

  private static mockValidarYEstimar(data: M4ValidarEstimarRequest): M4ValidarEstimarResponse {
    const { origen, destino } = data;

    // Validación de rangos geográficos básicos
    if (
      origen.latitud < -90 || origen.latitud > 90 ||
      origen.longitud < -180 || origen.longitud > 180 ||
      destino.latitud < -90 || destino.latitud > 90 ||
      destino.longitud < -180 || destino.longitud > 180
    ) {
      return {
        origen_valido: false,
        destino_valido: false,
        motivo: 'COORDENADAS_INVALIDAS',
        distancia_km: 0,
        tiempo_estimado_min: 0
      };
    }

    // Coordenadas especiales de prueba para simular fuera de cobertura (ej: lat > 0)
    if (origen.latitud > 0 || destino.latitud > 0) {
      return {
        origen_valido: origen.latitud <= 0,
        destino_valido: destino.latitud <= 0,
        motivo: 'FUERA_DE_COBERTURA',
        distancia_km: 0,
        tiempo_estimado_min: 0
      };
    }

    // Cálculo aproximado de distancia euclidiana escalada a km
    const dLat = (destino.latitud - origen.latitud) * 111;
    const dLon = (destino.longitud - origen.longitud) * 111 * Math.cos((origen.latitud * Math.PI) / 180);
    const distancia = Math.sqrt(dLat * dLat + dLon * dLon);
    const distanciaKm = Math.max(1.0, Math.round(distancia * 100) / 100) || 7.35;
    const tiempoMin = Math.max(5, Math.round(distanciaKm * 2.5));

    return {
      origen_valido: true,
      destino_valido: true,
      motivo: null,
      distancia_km: distanciaKm,
      tiempo_estimado_min: tiempoMin
    };
  }
}
