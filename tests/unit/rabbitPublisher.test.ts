import amqp from 'amqplib';
import { rabbitClient, RabbitMQManager } from '../../src/config/rabbitmq';
import { M8Client, M8NotificacionEventoRequest } from '../../src/clients/m8Client';
import { HttpClient } from '../../src/clients/httpClient';
import { config } from '../../src/config/env';

describe('RabbitMQ Event Publisher (RNF-10 / RF-8.8 / RNF-09)', () => {
  const originalMocks = config.services.useExternalMocks;

  afterEach(() => {
    config.services.useExternalMocks = originalMocks;
    delete process.env.TEST_REAL_RABBITMQ;
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await rabbitClient.close();
  });

  it('debe mapear y publicar evento RESERVA_CREADA con routing key reserva.creada y evento_id UUID', async () => {
    const publishSpy = jest.spyOn(rabbitClient, 'publishEvent').mockResolvedValue(true);

    const evento: M8NotificacionEventoRequest = {
      tipo_evento: 'RESERVA_CREADA',
      reserva_id: 'test-reserva-rabbit-1',
      cliente_id: 'test-cliente-1',
      fecha_hora: '2026-11-25T15:00:00.000Z',
      zona_horaria: 'America/Argentina/Buenos_Aires',
      origen_direccion: 'Av. Las Heras 1200',
      destino_direccion: 'Av. Castelli 850',
      tipo_vehiculo: 'AUTO',
      tarifa_estimada: 1250,
      ocurrido_en: new Date().toISOString()
    };

    await M8Client.notificarEvento(evento, 'req-rabbit-trace-1');

    expect(publishSpy).toHaveBeenCalledWith(
      'reserva.creada',
      expect.objectContaining({
        tipo_evento: 'RESERVA_CREADA',
        reserva_id: 'test-reserva-rabbit-1',
        requestId: 'req-rabbit-trace-1',
        evento_id: expect.any(String),
        eventoId: expect.any(String)
      })
    );
  });

  it('debe mapear y publicar evento RESERVA_RECORDATORIO con routing key reserva.recordatorio', async () => {
    const publishSpy = jest.spyOn(rabbitClient, 'publishEvent').mockResolvedValue(true);

    const evento: M8NotificacionEventoRequest = {
      tipo_evento: 'RESERVA_RECORDATORIO',
      reserva_id: 'test-reserva-rabbit-rec',
      cliente_id: 'test-cliente-1',
      fecha_hora: '2026-11-25T15:00:00.000Z',
      zona_horaria: 'America/Argentina/Buenos_Aires',
      origen_direccion: 'Av. Las Heras 1200',
      destino_direccion: 'Av. Castelli 850',
      tipo_vehiculo: 'MOTO',
      tarifa_estimada: 850,
      ocurrido_en: new Date().toISOString()
    };

    await M8Client.notificarEvento(evento, 'req-rabbit-trace-rec');

    expect(publishSpy).toHaveBeenCalledWith(
      'reserva.recordatorio',
      expect.objectContaining({
        tipo_evento: 'RESERVA_RECORDATORIO',
        reserva_id: 'test-reserva-rabbit-rec'
      })
    );
  });

  it('debe publicar en RabbitMQ y entregar vía POST /api/v1/eventos (contrato M8 EventoEntrada) cuando useExternalMocks = false', async () => {
    config.services.useExternalMocks = false;
    jest.spyOn(rabbitClient, 'publishEvent').mockResolvedValue(true);
    const httpSpy = jest.spyOn(HttpClient, 'request').mockResolvedValue({ eventoId: 'ok', recibidoEn: new Date().toISOString() });

    const evento: M8NotificacionEventoRequest = {
      tipo_evento: 'RESERVA_CONFIRMADA',
      reserva_id: 'test-reserva-no-dup',
      cliente_id: 'test-cliente-1',
      fecha_hora: '2026-11-25T15:00:00.000Z',
      zona_horaria: 'America/Argentina/Buenos_Aires',
      origen_direccion: 'Av. Las Heras 1200',
      destino_direccion: 'Av. Castelli 850',
      tipo_vehiculo: 'AUTO',
      tarifa_estimada: 1250,
      ocurrido_en: new Date().toISOString()
    };

    await M8Client.notificarEvento(evento, 'req-no-dup');
    expect(httpSpy).toHaveBeenCalledTimes(1);
    expect(httpSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/eventos'),
      expect.objectContaining({
        method: 'POST',
        body: expect.objectContaining({
          eventoId: expect.any(String),
          tipo: 'RESERVA_CONFIRMADA',
          origen: 'M9',
          reservaId: 'test-reserva-no-dup',
          destinatarios: [{ usuarioId: 'test-cliente-1', rol: 'CLIENTE' }]
        })
      })
    );
  });

  it('debe manejar gracefully si el broker de RabbitMQ no está disponible', async () => {
    jest.spyOn(rabbitClient, 'publishEvent').mockRejectedValue(new Error('Connection refused'));

    const evento: M8NotificacionEventoRequest = {
      tipo_evento: 'RESERVA_CANCELADA',
      reserva_id: 'test-reserva-rabbit-3',
      cliente_id: 'test-cliente-1',
      fecha_hora: '2026-11-25T15:00:00.000Z',
      zona_horaria: 'America/Argentina/Buenos_Aires',
      origen_direccion: 'Av. Las Heras 1200',
      destino_direccion: 'Av. Castelli 850',
      tipo_vehiculo: 'AUTO',
      tarifa_estimada: 1250,
      motivo_cancelacion: 'Cambio de planes',
      ocurrido_en: new Date().toISOString()
    };

    await expect(M8Client.notificarEvento(evento, 'req-rabbit-trace-3')).resolves.not.toThrow();
  });

  it('RabbitMQManager debe conectar, declarar exchange topic y publicar mensajes persistentes', async () => {
    process.env.TEST_REAL_RABBITMQ = 'true';
    const mockChannel = {
      assertExchange: jest.fn().mockResolvedValue(undefined),
      publish: jest.fn().mockReturnValue(true),
      close: jest.fn().mockResolvedValue(undefined)
    };
    const mockConnection = {
      createChannel: jest.fn().mockResolvedValue(mockChannel),
      on: jest.fn(),
      close: jest.fn().mockResolvedValue(undefined)
    };
    jest.spyOn(amqp, 'connect').mockResolvedValue(mockConnection as any);

    const manager = new RabbitMQManager();
    const ok = await manager.publishEvent('reserva.confirmada', { reserva_id: 'r-1' });

    expect(ok).toBe(true);
    expect(manager.isAvailable()).toBe(true);
    expect(mockChannel.assertExchange).toHaveBeenCalledWith(config.rabbitmq.exchange, 'topic', { durable: true });
    expect(mockChannel.publish).toHaveBeenCalledWith(
      config.rabbitmq.exchange,
      'reserva.confirmada',
      expect.any(Buffer),
      expect.objectContaining({ persistent: true, contentType: 'application/json', appId: 'M9' })
    );

    await manager.close();
    expect(manager.isAvailable()).toBe(false);
  });
});
