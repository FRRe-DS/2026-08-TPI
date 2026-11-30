import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { createApp } from '../../src/app';
import { createTestToken } from '../helpers/tokenHelper';
import { M5Client } from '../../src/clients/m5Client';
import { M7Client } from '../../src/clients/m7Client';

describe('Seguridad, Concurrencia, Validaciones y Máquina de Estados (TP2 Hardening)', () => {
  const app = createApp();

  const clienteA = 'cliente-sec-A';
  const clienteB = 'cliente-sec-B';
  const tokenClienteA = createTestToken(clienteA, ['CLIENTE']);
  const tokenClienteB = createTestToken(clienteB, ['CLIENTE']);
  const tokenConductor = createTestToken('conductor-sec-01', ['CONDUCTOR']);
  const tokenOperador = createTestToken('f47ac10b-58cc-4372-a567-0e02b2c3d479', ['OPERADOR']);
  const tokenServicioM5 = createTestToken('service-account-grupo-04', ['solicitud-be']);
  const tokenOtroServicio = createTestToken('service-account-grupo-06', ['tarifas-be']);

  const fechaValida = new Date(Date.now() + 4 * 3600 * 1000).toISOString();

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('debe impedir bypass de autorización en idempotencia si Cliente B usa clave de Cliente A (403)', async () => {
    const claveCompartida = uuidv4();
    const resA = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: claveCompartida,
        clienteId: clienteA,
        origen: { direccion: 'Av. Sarmiento 100', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Av. 25 de Mayo 500', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    expect(resA.status).toBe(201);

    // Cliente B intenta consultar/sondear usando la clave de Cliente A con clienteId de Cliente A
    const resB1 = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteB}`)
      .send({
        claveIdempotencia: claveCompartida,
        clienteId: clienteA,
        origen: { direccion: 'Av. Sarmiento 100', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Av. 25 de Mayo 500', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    expect(resB1.status).toBe(403);

    // Cliente B intenta reusar la clave de Cliente A con su propio clienteId
    const resB2 = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteB}`)
      .send({
        claveIdempotencia: claveCompartida,
        clienteId: clienteB,
        origen: { direccion: 'Av. Sarmiento 100', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Av. 25 de Mayo 500', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    expect(resB2.status).toBe(403);
  });

  it('debe rechazar identificadores :id que no tengan formato UUID con 400 ID_INVALIDO', async () => {
    const res = await request(app)
      .get('/reservas/no-es-un-uuid')
      .set('Authorization', `Bearer ${tokenClienteA}`);

    expect(res.status).toBe(400);
    expect(res.body.codigo).toBe('ID_INVALIDO');
  });

  it('debe rechazar creación si origen y destino son idénticos por dirección o por coordenadas (400 ORIGEN_DESTINO_IGUALES)', async () => {
    // 1. Misma dirección y mismas coordenadas
    const res1 = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'French 414', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'French 414', latitud: -27.45, longitud: -58.98 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });

    expect(res1.status).toBe(400);
    expect(res1.body.codigo).toBe('ORIGEN_DESTINO_IGUALES');

    // 2. Misma dirección de texto aunque difieran coordenadas
    const res2 = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'French 414, Resistencia', latitud: -27.4514, longitud: -58.9867 },
        destino: { direccion: '  french 414, resistencia ', latitud: -27.4606, longitud: -58.9839 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });

    expect(res2.status).toBe(400);
    expect(res2.body.codigo).toBe('ORIGEN_DESTINO_IGUALES');

    // 3. Mismas coordenadas aunque difiera la etiqueta de dirección
    const res3 = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'UTN FRRe', latitud: -27.4514, longitud: -58.9867 },
        destino: { direccion: 'French 414', latitud: -27.4514, longitud: -58.9867 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });

    expect(res3.status).toBe(400);
    expect(res3.body.codigo).toBe('ORIGEN_DESTINO_IGUALES');
  });

  it('debe rechazar paginación inválida (size > 100 o page no numérico)', async () => {
    const res1 = await request(app)
      .get(`/reservas?clienteId=${clienteA}&size=999`)
      .set('Authorization', `Bearer ${tokenClienteA}`);
    expect(res1.status).toBe(400);

    const res2 = await request(app)
      .get(`/reservas?clienteId=${clienteA}&page=abc`)
      .set('Authorization', `Bearer ${tokenClienteA}`);
    expect(res2.status).toBe(400);
  });

  it('debe permitir PATCH solo de zonaHoraria, rechazar PATCH vacío/extra y registrar valorAnterior y rolActor reales en historial', async () => {
    const createRes = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'Av. 9 de Julio 100', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Av. Italia 500', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    const reservaId = createRes.body.reserva.id;

    // PATCH vacío -> 400
    const emptyPatch = await request(app)
      .patch(`/reservas/${reservaId}`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({});
    expect(emptyPatch.status).toBe(400);

    // PATCH con campo prohibido -> 400
    const forbiddenField = await request(app)
      .patch(`/reservas/${reservaId}`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({ estado: 'ACTIVADA' });
    expect(forbiddenField.status).toBe(400);

    // PATCH solo de zonaHoraria con OPERADOR (sub UUID real de Keycloak)
    const tzPatch = await request(app)
      .patch(`/reservas/${reservaId}`)
      .set('Authorization', `Bearer ${tokenOperador}`)
      .send({ zonaHoraria: 'America/Argentina/Cordoba' });
    expect(tzPatch.status).toBe(200);
    expect(tzPatch.body.zonaHoraria).toBe('America/Argentina/Cordoba');

    // Verificar historial: valorAnterior real y rolActor = OPERADOR pese a sub UUID
    const histRes = await request(app)
      .get(`/reservas/${reservaId}/historial`)
      .set('Authorization', `Bearer ${tokenOperador}`);
    const modEvent = histRes.body.find((e: any) => e.tipoEvento === 'RESERVA_MODIFICADA');
    expect(modEvent).toBeDefined();
    expect(modEvent.rolActor).toBe('OPERADOR');
    expect(modEvent.valorAnterior).toContain('America/Argentina/Buenos_Aires');
    expect(modEvent.valorNuevo).toContain('America/Argentina/Cordoba');
  });

  it('anti-IDOR: CONDUCTOR no puede ver reservas sin despacho (403) y SÍ puede verlas una vez en despacho/activadas (200)', async () => {
    const createRes = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'Origen IDOR', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Destino IDOR', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    const reservaId = createRes.body.reserva.id;

    // Antes de despacho: 403
    const beforeDispatch = await request(app)
      .get(`/reservas/${reservaId}`)
      .set('Authorization', `Bearer ${tokenConductor}`);
    expect(beforeDispatch.status).toBe(403);

    // Activar despacho
    await request(app)
      .post(`/reservas/${reservaId}/activar`)
      .set('Authorization', `Bearer ${tokenOperador}`);

    // Con despacho asignado: 200
    const afterDispatch = await request(app)
      .get(`/reservas/${reservaId}`)
      .set('Authorization', `Bearer ${tokenConductor}`);
    expect(afterDispatch.status).toBe(200);
  });

  it('debe rechazar webhook M5 desde otro servicio (tarifas-be -> 403) y prohibir sobrescribir reserva CANCELADA (409)', async () => {
    const createRes = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'Origen FSM', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Destino FSM', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'MOTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    const reservaId = createRes.body.reserva.id;

    // Cancelar la reserva
    const cancelRes = await request(app)
      .post(`/reservas/${reservaId}/cancelar`)
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({ motivo: 'Cancelación previa al webhook' });
    expect(cancelRes.status).toBe(200);

    // tarifas-be NO puede llamar a /despacho (mínimo privilegio)
    const wrongServiceRes = await request(app)
      .post(`/reservas/${reservaId}/despacho`)
      .set('Authorization', `Bearer ${tokenOtroServicio}`)
      .send({
        solicitud_id: 'sol-test-wrong',
        resultado: 'CONFIRMADA',
        fecha: new Date().toISOString()
      });
    expect(wrongServiceRes.status).toBe(403);

    // solicitud-be (M5) intenta pisar reserva CANCELADA -> 409 ESTADO_INVALIDO
    const invalidTransition = await request(app)
      .post(`/reservas/${reservaId}/despacho`)
      .set('Authorization', `Bearer ${tokenServicioM5}`)
      .send({
        solicitud_id: 'sol-test-fsm',
        resultado: 'CONFIRMADA',
        fecha: new Date().toISOString()
      });
    expect(invalidTransition.status).toBe(409);
    expect(invalidTransition.body.codigo).toBe('ESTADO_INVALIDO');
  });

  it('concurrencia RNF-08: activaciones paralelas invocan a M5 como máximo UNA vez', async () => {
    const createRes = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'Origen Conc Act', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Destino Conc Act', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    const reservaId = createRes.body.reserva.id;

    const m5Spy = jest.spyOn(M5Client, 'activarSolicitud').mockImplementation(async (data) => {
      await new Promise((r) => setTimeout(r, 30));
      return { solicitud_id: `sol-conc-${data.reserva_id.slice(0, 8)}` };
    });

    const [r1, r2] = await Promise.all([
      request(app).post(`/reservas/${reservaId}/activar`).set('Authorization', `Bearer ${tokenOperador}`),
      request(app).post(`/reservas/${reservaId}/activar`).set('Authorization', `Bearer ${tokenOperador}`)
    ]);

    expect(m5Spy).toHaveBeenCalledTimes(1);
    expect([r1.status, r2.status]).toContain(200);
  });

  it('concurrencia RNF-08: cancelaciones paralelas invocan a M7 UNA sola vez (evita doble cobro)', async () => {
    const createRes = await request(app)
      .post('/reservas')
      .set('Authorization', `Bearer ${tokenClienteA}`)
      .send({
        claveIdempotencia: uuidv4(),
        clienteId: clienteA,
        origen: { direccion: 'Origen Conc Canc', latitud: -27.45, longitud: -58.98 },
        destino: { direccion: 'Destino Conc Canc', latitud: -27.46, longitud: -58.99 },
        tipoVehiculo: 'AUTO',
        fechaHora: fechaValida,
        zonaHoraria: 'America/Argentina/Buenos_Aires'
      });
    const reservaId = createRes.body.reserva.id;

    const m7Spy = jest.spyOn(M7Client, 'procesarCancelacion').mockImplementation(async (data) => {
      await new Promise((r) => setTimeout(r, 30));
      return {
        reserva_id: data.reserva_id,
        cargo_aplicado: 0,
        moneda: 'ARS',
        estado_financiero: 'SIN_CARGO',
        detalle: 'Sin cargo'
      };
    });

    const [c1, c2] = await Promise.all([
      request(app)
        .post(`/reservas/${reservaId}/cancelar`)
        .set('Authorization', `Bearer ${tokenClienteA}`)
        .send({ motivo: 'Cancelación paralela 1' }),
      request(app)
        .post(`/reservas/${reservaId}/cancelar`)
        .set('Authorization', `Bearer ${tokenClienteA}`)
        .send({ motivo: 'Cancelación paralela 2' })
    ]);

    expect(m7Spy).toHaveBeenCalledTimes(1);
    const statuses = [c1.status, c2.status].sort();
    expect(statuses).toEqual([200, 409]);
  });
});
