import { M7Client, M7EstimarTarifaRequest, M7ProcesarCancelacionRequest } from '../../src/clients/m7Client';
import { HttpClient } from '../../src/clients/httpClient';
import { config } from '../../src/config/env';
import { AppError } from '../../src/types/problem';
import { redisClient } from '../../src/config/redis';

describe('M7Client - Pruebas Unitarias de Tarifas y Cancelación Financiera', () => {
  const originalUseExternalMocks = config.services.useExternalMocks;

  const validEstimarPayload: M7EstimarTarifaRequest = {
    distancia_km: 10,
    tiempo_estimado_min: 20,
    tipo_vehiculo: 'AUTO',
    fecha_hora: '2026-11-10T15:00:00Z'
  };

  const validCancelPayload: M7ProcesarCancelacionRequest = {
    reserva_id: 'reserva-uuid-1234',
    cliente_id: 'cliente-01',
    tarifa_estimada: 2000,
    cancelacion_tardia: false,
    minutos_anticipacion: 120
  };

  beforeEach(() => {
    redisClient.clearMemory();
  });

  afterEach(() => {
    redisClient.clearMemory();
    jest.restoreAllMocks();
    config.services.useExternalMocks = originalUseExternalMocks;
  });

  describe('Estimación de Tarifa (estimarTarifa)', () => {
    it('debe estimar tarifa para AUTO usando el mock interno', async () => {
      config.services.useExternalMocks = true;
      const res = await M7Client.estimarTarifa(validEstimarPayload);

      expect(res.tarifa_estimada).toBeGreaterThan(0);
      expect(res.moneda).toBe('ARS');
      expect(res.condiciones).toBeDefined();
    });

    it('debe estimar tarifa para MOTO usando el mock interno', async () => {
      config.services.useExternalMocks = true;
      const res = await M7Client.estimarTarifa({
        ...validEstimarPayload,
        tipo_vehiculo: 'MOTO'
      });

      expect(res.tarifa_estimada).toBeGreaterThan(0);
      expect(res.moneda).toBe('ARS');
    });

    it('debe lanzar AppError 503 cuando useExternalMocks = false y M7 no responde', async () => {
      config.services.useExternalMocks = false;
      jest.spyOn(HttpClient, 'request').mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:8087'));

      await expect(M7Client.estimarTarifa(validEstimarPayload)).rejects.toThrow(AppError);

      try {
        await M7Client.estimarTarifa(validEstimarPayload);
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.status).toBe(503);
        expect(appErr.title).toBe('Dependencia no disponible');
        expect(appErr.detail).toContain('El Módulo de Tarifas (M7) no respondió');
      }
    });

    it('debe retornar la tarifa desde desglose.total llamando a POST /api/v1/tarifas/estimaciones con tipo_vehiculo en minúsculas', async () => {
      config.services.useExternalMocks = false;
      const mockHttpRes = {
        regla_id: '11111111-1111-4111-8111-111111111111',
        moneda: 'ARS',
        desglose: {
          tarifa_base: 1000,
          cargo_distancia: 2000,
          cargo_tiempo: 500,
          multiplicador_demanda: 1,
          total: 3500
        }
      };
      const requestSpy = jest.spyOn(HttpClient, 'request').mockResolvedValue(mockHttpRes);

      const res = await M7Client.estimarTarifa(validEstimarPayload);
      expect(res.tarifa_estimada).toBe(3500);
      expect(res.moneda).toBe('ARS');
      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/tarifas/estimaciones'),
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            tipo_vehiculo: 'auto',
            distancia_km: 10,
            duracion_estimada_min: 20
          })
        })
      );
    });
  });

  describe('Cancelación Financiera (procesarCancelacion - RF-9.7)', () => {
    it('debe procesar cancelación sin cargo si cancelacion_tardia es false', async () => {
      config.services.useExternalMocks = true;
      const res = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        cancelacion_tardia: false,
        minutos_anticipacion: 120
      });

      expect(res.cargo_aplicado).toBe(0);
      expect(res.estado_financiero).toBe('SIN_CARGO');
      expect(res.detalle).toContain('sin penalidad');
    });

    it('debe aplicar penalidad del 30% si cancelacion_tardia es true', async () => {
      config.services.useExternalMocks = true;
      const res = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        tarifa_estimada: 2000,
        cancelacion_tardia: true,
        minutos_anticipacion: 25
      });

      // 30% de 2000 = 600
      expect(res.cargo_aplicado).toBe(600);
      expect(res.estado_financiero).toBe('CARGO_APLICADO');
      expect(res.detalle).toContain('Cargo del 30% aplicado por cancelación tardía');
    });

    it('debe devolver SIN_CARGO sin invocar M7 cuando cancelacion_tardia es false y useExternalMocks = false', async () => {
      config.services.useExternalMocks = false;
      const requestSpy = jest.spyOn(HttpClient, 'request');

      const res = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        cancelacion_tardia: false
      });
      expect(res.estado_financiero).toBe('SIN_CARGO');
      expect(res.cargo_aplicado).toBe(0);
      expect(requestSpy).not.toHaveBeenCalled();
    });

    it('debe lanzar AppError 503 al procesar cancelación tardía cuando useExternalMocks = false y M7 falla', async () => {
      config.services.useExternalMocks = false;
      jest.spyOn(HttpClient, 'request').mockRejectedValue(new Error('Timeout de conexión'));

      const lateCancelPayload = { ...validCancelPayload, cancelacion_tardia: true, minutos_anticipacion: 15 };
      await expect(M7Client.procesarCancelacion(lateCancelPayload)).rejects.toThrow(AppError);

      try {
        await M7Client.procesarCancelacion(lateCancelPayload);
      } catch (err) {
        const appErr = err as AppError;
        expect(appErr.status).toBe(503);
        expect(appErr.title).toBe('Dependencia no disponible');
        expect(appErr.detail).toContain('El Módulo de Tarifas (M7) no respondió al procesar la cancelación');
      }
    });

    it('debe enviar POST /api/v1/cargos-cancelacion con Idempotency-Key cuando la cancelación es tardía', async () => {
      config.services.useExternalMocks = false;
      const mockCancelHttpRes = {
        id: 'pago-uuid-9999',
        reserva_id: 'reserva-uuid-1234',
        monto: 450,
        moneda: 'ARS',
        estado: 'pendiente'
      };
      const requestSpy = jest.spyOn(HttpClient, 'request').mockResolvedValue(mockCancelHttpRes);

      const res = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        cancelacion_tardia: true,
        minutos_anticipacion: 10,
        tipo_vehiculo: 'MOTO',
        motivo: 'Imprevisto de último momento'
      });
      expect(res.cargo_aplicado).toBe(450);
      expect(res.estado_financiero).toBe('CARGO_APLICADO');
      expect(requestSpy).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/cargos-cancelacion'),
        expect.objectContaining({
          method: 'POST',
          headers: { 'Idempotency-Key': 'cancelacion-reserva-uuid-1234' },
          body: expect.objectContaining({
            reserva_id: 'reserva-uuid-1234',
            cliente_id: 'cliente-01',
            tipo_vehiculo: 'moto',
            metodo: 'tarjeta'
          })
        })
      );
    });

    it('debe tolerar HTTP 409 (cargo ya registrado) y HTTP 422 (regla sin cargo) sin bloquear la cancelación', async () => {
      config.services.useExternalMocks = false;

      const err409 = Object.assign(new Error('HTTP 409'), { status: 409 });
      jest.spyOn(HttpClient, 'request').mockRejectedValueOnce(err409);
      const res409 = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        cancelacion_tardia: true,
        minutos_anticipacion: 10
      });
      expect(res409.estado_financiero).toBe('CARGO_APLICADO');

      const err422 = Object.assign(new Error('HTTP 422'), { status: 422 });
      jest.spyOn(HttpClient, 'request').mockRejectedValueOnce(err422);
      const res422 = await M7Client.procesarCancelacion({
        ...validCancelPayload,
        cancelacion_tardia: true,
        minutos_anticipacion: 10
      });
      expect(res422.estado_financiero).toBe('SIN_CARGO');
      expect(res422.cargo_aplicado).toBe(0);
    });
  });
});

