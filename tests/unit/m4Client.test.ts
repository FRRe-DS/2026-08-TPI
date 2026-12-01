import { M4Client, M4ValidarEstimarRequest } from '../../src/clients/m4Client';
import { HttpClient } from '../../src/clients/httpClient';
import { config } from '../../src/config/env';
import { AppError } from '../../src/types/problem';

describe('M4Client - Pruebas de Fallback y Manejo de Errores', () => {
  const originalUseExternalMocks = config.services.useExternalMocks;

  const validPayload: M4ValidarEstimarRequest = {
    origen: { latitud: -27.4606, longitud: -58.9839 },
    destino: { latitud: -27.4512, longitud: -58.9867 },
    tipo_vehiculo: 'AUTO',
    fecha_hora: '2026-11-10T15:00:00Z'
  };

  afterEach(() => {
    jest.restoreAllMocks();
    config.services.useExternalMocks = originalUseExternalMocks;
  });

  describe('Cuando el mock está en FALSO (useExternalMocks = false)', () => {
    beforeEach(() => {
      config.services.useExternalMocks = false;
    });

    it('debe lanzar AppError 503 ("Dependencia no disponible") cuando M4 falla', async () => {
      // Simulamos que la llamada HTTP al Módulo 4 falla (ej: servicio caído, timeout o error de red)
      const errorDeRed = new Error('ECONNREFUSED 127.0.0.1:8084');
      jest.spyOn(HttpClient, 'request').mockRejectedValue(errorDeRed);

      try {
        await M4Client.validarYEstimar(validPayload);
        fail('Se esperaba que M4Client lanzara un AppError');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AppError);
        const appError = err as AppError;

        // Comprobamos exactamente las propiedades del error devuelto:
        expect(appError.status).toBe(503);
        expect(appError.title).toBe('Dependencia no disponible');
        expect(appError.type).toBe('https://api.reservas.frre.utn.edu.ar/errors/dependencia-no-disponible');
        expect(appError.detail).toBe('El Módulo de Ubicación (M4) no respondió: ECONNREFUSED 127.0.0.1:8084');
      }
    });

    it('debe retornar la respuesta exitosa de M4 mapeando distancia_estimada_km y eta_minutos desde GET /api/v1/rutas/estimacion', async () => {
      const mockM4RealResponse = {
        distancia_estimada_km: 12.5,
        eta_minutos: 20,
        calculado_en: '2026-11-28T03:00:00Z',
        fuente: 'estimacion_local'
      };

      const requestSpy = jest.spyOn(HttpClient, 'request').mockResolvedValue(mockM4RealResponse);

      const response = await M4Client.validarYEstimar(validPayload);
      expect(response).toEqual({
        origen_valido: true,
        destino_valido: true,
        motivo: null,
        distancia_km: 12.5,
        tiempo_estimado_min: 20
      });
      expect(requestSpy).toHaveBeenCalledTimes(1);
      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/rutas/estimacion?'),
        expect.objectContaining({ method: 'GET' })
      );
    });

    it('geocodificar debe resolver POST /api/v1/geocodificaciones en M4', async () => {
      const requestSpy = jest
        .spyOn(HttpClient, 'request')
        .mockResolvedValue({ coincidencias: [{ latitud: -27.4514, longitud: -58.9867 }] });

      const dir = await M4Client.geocodificar('French 414, Resistencia', 'req-geo-1');
      expect(dir).toEqual({
        direccion: 'French 414, Resistencia',
        latitud: -27.4514,
        longitud: -58.9867
      });
      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/geocodificaciones'),
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('geocodificar debe lanzar 422 si M4 devuelve coincidencias vacías', async () => {
      jest.spyOn(HttpClient, 'request').mockResolvedValue({ coincidencias: [] });

      await expect(M4Client.geocodificar('Calle Falsa 123')).rejects.toMatchObject({
        status: 422,
        code: 'REGLA_INCUMPLIDA'
      });
    });

    it('geocodificar debe mapear 422 de M4 a SOLICITUD_RECHAZADA_POR_M4 y 401 a 503', async () => {
      jest.spyOn(HttpClient, 'request').mockRejectedValue(Object.assign(new Error('HTTP 422'), { status: 422 }));
      await expect(M4Client.geocodificar('Zona inválida')).rejects.toMatchObject({
        status: 422,
        code: 'SOLICITUD_RECHAZADA_POR_M4'
      });

      jest.spyOn(HttpClient, 'request').mockRejectedValue(Object.assign(new Error('HTTP 401'), { status: 401 }));
      await expect(M4Client.geocodificar('French 414')).rejects.toMatchObject({
        status: 503,
        code: 'SERVICIO_NO_DISPONIBLE'
      });
    });
  });

  describe('Cuando el mock está en VERDADERO (useExternalMocks = true)', () => {
    beforeEach(() => {
      config.services.useExternalMocks = true;
    });

    it('debe resolver con los datos calculados por el mock interno sin realizar llamadas HTTP', async () => {
      const httpSpy = jest.spyOn(HttpClient, 'request');

      const response = await M4Client.validarYEstimar(validPayload);

      expect(response.origen_valido).toBe(true);
      expect(response.destino_valido).toBe(true);
      expect(response.distancia_km).toBeGreaterThan(0);
      expect(response.tiempo_estimado_min).toBeGreaterThan(0);
      // No debe haber intentado comunicarse por HTTP
      expect(httpSpy).not.toHaveBeenCalled();
    });
  });
});
