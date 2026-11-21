import { redisClient } from '../../src/config/redis';
import { M7Client } from '../../src/clients/m7Client';
import { ReservationService } from '../../src/services/reservationService';
import { ReservationRepository } from '../../src/repositories/reservationRepository';
import { createTestToken } from '../helpers/tokenHelper';
import { v4 as uuidv4 } from 'uuid';

describe('Redis Cache Layer (RNF-11)', () => {
  beforeEach(() => {
    redisClient.clearMemory();
  });

  afterAll(async () => {
    await redisClient.close();
  });

  it('debe guardar y recuperar valores en caché con redisClient', async () => {
    await redisClient.set('test:key', 'test-value', 10);
    const val = await redisClient.get('test:key');
    expect(val).toBe('test-value');
  });

  it('debe retornar null para claves inexistentes o eliminadas', async () => {
    await redisClient.set('test:eliminar', 'valor-temp', 10);
    await redisClient.del('test:eliminar');
    const val = await redisClient.get('test:eliminar');
    expect(val).toBeNull();
  });

  it('debe cachear la estimación de tarifas de M7 (Cache Hit)', async () => {
    const data = {
      distancia_km: 12.5,
      tiempo_estimado_min: 25,
      tipo_vehiculo: 'AUTO' as const,
      fecha_hora: '2026-11-25T14:00:00.000Z'
    };

    // Primera llamada (Miss -> almacena en caché)
    const res1 = await M7Client.estimarTarifa(data);
    expect(res1.tarifa_estimada).toBeGreaterThan(0);

    // Modificamos manualmente la caché para comprobar que la segunda llamada lee de la caché
    const cacheKey = `cache:m7:tarifa:${data.tipo_vehiculo}:${data.distancia_km}:${data.tiempo_estimado_min}:${data.fecha_hora}`;
    await redisClient.set(
      cacheKey,
      JSON.stringify({ ...res1, tarifa_estimada: 999999, condiciones: 'Cache Hit Test' }),
      60
    );

    // Segunda llamada (Hit -> devuelve el valor de la caché)
    const res2 = await M7Client.estimarTarifa(data);
    expect(res2.tarifa_estimada).toBe(999999);
    expect(res2.condiciones).toBe('Cache Hit Test');
  });

  it('debe cachear la consulta de reserva por ID e invalidar al cancelarla', async () => {
    const clienteId = 'cliente-redis-001';
    const user = { sub: clienteId, roles: ['CLIENTE'] } as any;

    const reserva = await ReservationRepository.crear({
      claveIdempotencia: uuidv4(),
      clienteId,
      origen: { direccion: 'Origen Test', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Destino Test', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'AUTO',
      fechaHora: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      zonaHoraria: 'America/Argentina/Buenos_Aires',
      estado: 'CONFIRMADA',
      tarifaEstimada: 1500,
      moneda: 'ARS',
      condicionesTarifa: null
    });

    // 1. Primer get -> guarda en caché
    const obt1 = await ReservationService.obtenerPorId(reserva.id, user);
    expect(obt1.id).toBe(reserva.id);

    const cacheKey = `cache:reserva:${reserva.id}`;
    const enCache = await redisClient.get(cacheKey);
    expect(enCache).not.toBeNull();

    // 2. Cancelamos la reserva -> debe invalidar la clave
    await ReservationService.cancelarReserva(reserva.id, 'Motivo de prueba', user);
    const postCancel = await redisClient.get(cacheKey);
    expect(postCancel).toBeNull();
  });
});
