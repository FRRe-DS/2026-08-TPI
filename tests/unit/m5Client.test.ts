import { M5Client, M5CrearSolicitudRequest } from '../../src/clients/m5Client';
import { HttpClient } from '../../src/clients/httpClient';
import { config } from '../../src/config/env';
import { AppError } from '../../src/types/problem';

describe('M5Client - Pruebas de Fallback y Manejo de Errores (Corregido)', () => {
  const originalUseExternalMocks = config.services.useExternalMocks;

  const validPayload: M5CrearSolicitudRequest = {
    reserva_id: 'reserva-12345678-abcd',
    cliente_id: 'cliente-01',
    origen: { direccion: 'Av. Corrientes 1234', latitud: -27.46, longitud: -58.98 },
    destino: { direccion: 'Av. San Martín 500', latitud: -27.45, longitud: -58.99 },
    tipo_vehiculo: 'AUTO',
    fecha_hora: '2026-11-10T16:00:00Z',
    zona_horaria: 'America/Argentina/Buenos_Aires',
    tarifa_estimada: 4500
  };

  afterEach(() => {
    jest.restoreAllMocks();
    config.services.useExternalMocks = originalUseExternalMocks;
  });

  describe('Cuando el mock está en FALSO (useExternalMocks = false) y M5 se cae', () => {
    beforeEach(() => {
      config.services.useExternalMocks = false;
    });

    it('debe lanzar AppError 503 ("Dependencia no disponible") cuando M5 falla', async () => {
      // 1. Simulamos que el microservicio real M5 está completamente caído
      const errorDeConexion = new Error('ECONNREFUSED 127.0.0.1:8085');
      jest.spyOn(HttpClient, 'request').mockRejectedValue(errorDeConexion);

      try {
        await M5Client.activarSolicitud(validPayload, 'idempotency-key-123');
        fail('Se esperaba que M5Client lanzara un AppError');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(AppError);
        const appError = err as AppError;

        expect(appError.status).toBe(503);
        expect(appError.title).toBe('Dependencia no disponible');
        expect(appError.type).toBe('https://api.reservas.frre.utn.edu.ar/errors/dependencia-no-disponible');
        expect(appError.detail).toBe('El Módulo de Despacho (M5) no respondió: ECONNREFUSED 127.0.0.1:8085');
      }
    });

    it('debe mapear HTTP 409 de M5 a AppError 409 CONFLICTO', async () => {
      const err409 = Object.assign(new Error('HTTP 409'), { status: 409 });
      jest.spyOn(HttpClient, 'request').mockRejectedValue(err409);

      await expect(M5Client.activarSolicitud(validPayload, 'idempotency-key-123')).rejects.toMatchObject({
        status: 409,
        code: 'CONFLICTO'
      });
    });

    it('debe mapear HTTP 422 de M5 a AppError 422 REGLA_INCUMPLIDA', async () => {
      const err422 = Object.assign(new Error('Cliente inhabilitado'), { status: 422 });
      jest.spyOn(HttpClient, 'request').mockRejectedValue(err422);

      await expect(M5Client.activarSolicitud(validPayload, 'idempotency-key-123')).rejects.toMatchObject({
        status: 422,
        code: 'REGLA_INCUMPLIDA'
      });
    });

    it('debe mapear HTTP 400 de M5 a AppError 400 DATOS_INVALIDOS', async () => {
      const err400 = Object.assign(new Error('Datos inválidos'), { status: 400 });
      jest.spyOn(HttpClient, 'request').mockRejectedValue(err400);

      await expect(M5Client.activarSolicitud(validPayload, 'idempotency-key-123')).rejects.toMatchObject({
        status: 400,
        code: 'DATOS_INVALIDOS'
      });
    });

    it('debe tratar HTTP 401/403/404 de M5 como 503 SERVICIO_NO_DISPONIBLE para permitir reintento', async () => {
      const err401 = Object.assign(new Error('Token rechazado'), { status: 401 });
      jest.spyOn(HttpClient, 'request').mockRejectedValue(err401);

      await expect(M5Client.activarSolicitud(validPayload, 'idempotency-key-123')).rejects.toMatchObject({
        status: 503,
        code: 'SERVICIO_NO_DISPONIBLE'
      });
    });

    it('debe enviar POST /solicitudes/desde-reserva con payload plano del contrato real de M5-G4', async () => {
      const mockRealResponse = {
        reserva_id: validPayload.reserva_id,
        solicitud_id: 'sol-real-desde-m5-9999',
        estado: 'pendiente'
      };
      const requestSpy = jest.spyOn(HttpClient, 'request').mockResolvedValue(mockRealResponse);

      const response = await M5Client.activarSolicitud(validPayload, 'idempotency-key-123');
      expect(response).toEqual({ solicitud_id: 'sol-real-desde-m5-9999' });
      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/solicitudes/desde-reserva'),
        expect.objectContaining({
          method: 'POST',
          headers: { 'Idempotency-Key': 'idempotency-key-123' },
          body: expect.objectContaining({
            reserva_id: validPayload.reserva_id,
            cliente_id: validPayload.cliente_id,
            origen_latitud: validPayload.origen.latitud,
            origen_longitud: validPayload.origen.longitud,
            destino_latitud: validPayload.destino.latitud,
            destino_longitud: validPayload.destino.longitud,
            tipo_vehiculo: 'AUTO',
            tarifa_estimada: { moneda: 'ARS', total_estimado: 4500 }
          })
        })
      );
    });
  });

  describe('Cuando el mock está en VERDADERO (useExternalMocks = true)', () => {
    beforeEach(() => {
      config.services.useExternalMocks = true;
    });

    it('resuelve directamente con el mock sin hacer llamadas HTTP', async () => {
      const httpSpy = jest.spyOn(HttpClient, 'request');

      const response = await M5Client.activarSolicitud(validPayload, 'idempotency-key-123');

      expect(response.solicitud_id).toBe('sol-m5-reserva-');
      expect(httpSpy).not.toHaveBeenCalled();
    });
  });
});
