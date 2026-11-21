import { rabbitClient } from '../../src/config/rabbitmq';
import { M8Client, M8NotificacionEventoRequest } from '../../src/clients/m8Client';

describe('RabbitMQ Event Publisher (RNF-10 / RF-8.8)', () => {
  afterAll(async () => {
    await rabbitClient.close();
  });

  it('debe mapear y publicar evento RESERVA_CREADA con routing key reserva.creada', async () => {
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
        requestId: 'req-rabbit-trace-1'
      })
    );

    publishSpy.mockRestore();
  });

  it('debe mapear y publicar evento RESERVA_CONFIRMADA con routing key reserva.confirmada', async () => {
    const publishSpy = jest.spyOn(rabbitClient, 'publishEvent').mockResolvedValue(true);

    const evento: M8NotificacionEventoRequest = {
      tipo_evento: 'RESERVA_CONFIRMADA',
      reserva_id: 'test-reserva-rabbit-2',
      cliente_id: 'test-cliente-1',
      fecha_hora: '2026-11-25T15:00:00.000Z',
      zona_horaria: 'America/Argentina/Buenos_Aires',
      origen_direccion: 'Av. Las Heras 1200',
      destino_direccion: 'Av. Castelli 850',
      tipo_vehiculo: 'MOTO',
      tarifa_estimada: 850,
      ocurrido_en: new Date().toISOString()
    };

    await M8Client.notificarEvento(evento, 'req-rabbit-trace-2');

    expect(publishSpy).toHaveBeenCalledWith(
      'reserva.confirmada',
      expect.objectContaining({
        tipo_evento: 'RESERVA_CONFIRMADA',
        reserva_id: 'test-reserva-rabbit-2'
      })
    );

    publishSpy.mockRestore();
  });

  it('debe manejar gracefully si el broker de RabbitMQ no está disponible', async () => {
    const publishSpy = jest.spyOn(rabbitClient, 'publishEvent').mockRejectedValue(new Error('Connection refused'));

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

    // No debe lanzar excepción
    await expect(M8Client.notificarEvento(evento, 'req-rabbit-trace-3')).resolves.not.toThrow();

    publishSpy.mockRestore();
  });
});
