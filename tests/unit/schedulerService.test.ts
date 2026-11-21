import { ReservationScheduler } from '../../src/services/schedulerService';
import { ReservationRepository } from '../../src/repositories/reservationRepository';
import { HistoryRepository } from '../../src/repositories/historyRepository';
import { ActivationService } from '../../src/services/activationService';
import { M8Client } from '../../src/clients/m8Client';
import { ReservaDTO } from '../../src/types/reservation';

describe('ReservationScheduler (RF-9.8, RF-9.9, RF-9.11)', () => {
  afterEach(() => {
    ReservationScheduler.stop();
    jest.restoreAllMocks();
  });

  it('debe buscar y activar reservas dentro de la ventana de 20 minutos (RF-9.9)', async () => {
    const reservaMock: Partial<ReservaDTO> = {
      id: 'reserva-sched-001',
      estado: 'CONFIRMADA',
      fechaHora: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      solicitudDespachoId: null
    };

    jest.spyOn(ReservationRepository, 'obtenerVencidasParaExpirar').mockResolvedValue([]);
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeRecordatorio').mockResolvedValue([]);
    const spyObtener = jest
      .spyOn(ReservationRepository, 'obtenerPendientesDeActivacion')
      .mockResolvedValue([reservaMock as ReservaDTO]);

    const spyActivar = jest
      .spyOn(ActivationService, 'activarReserva')
      .mockResolvedValue(reservaMock as ReservaDTO);

    await ReservationScheduler.ejecutarCiclo();

    expect(spyObtener).toHaveBeenCalledWith(20);
    expect(spyActivar).toHaveBeenCalledWith(
      'reserva-sched-001',
      expect.objectContaining({ roles: expect.arrayContaining(['reservas-be']) }),
      expect.stringMatching(/^sched-/)
    );
  });

  it('no debe llamar a activarReserva si no hay reservas pendientes', async () => {
    jest.spyOn(ReservationRepository, 'obtenerVencidasParaExpirar').mockResolvedValue([]);
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeRecordatorio').mockResolvedValue([]);
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeActivacion').mockResolvedValue([]);
    const spyActivar = jest.spyOn(ActivationService, 'activarReserva');

    await ReservationScheduler.ejecutarCiclo();

    expect(spyActivar).not.toHaveBeenCalled();
  });

  it('debe emitir recordatorio RF-9.8 una sola vez hacia M8 y registrar en historial', async () => {
    const reservaMock: ReservaDTO = {
      id: '11111111-1111-4111-8111-111111111111',
      claveIdempotencia: '22222222-2222-4222-8222-222222222222',
      clienteId: 'cliente-rec-01',
      origen: { direccion: 'Origen 1', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Destino 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'AUTO',
      fechaHora: new Date(Date.now() + 45 * 60 * 1000).toISOString(),
      zonaHoraria: 'America/Argentina/Buenos_Aires',
      estado: 'CONFIRMADA',
      tarifaEstimada: 2500,
      moneda: 'ARS',
      condicionesTarifa: null,
      solicitudDespachoId: null,
      recordatorioEnviadoEn: null,
      motivoCancelacion: null,
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
      creadaEn: new Date().toISOString(),
      modificadaEn: new Date().toISOString()
    };

    jest.spyOn(ReservationRepository, 'obtenerVencidasParaExpirar').mockResolvedValue([]);
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeRecordatorio').mockResolvedValue([reservaMock]);
    jest.spyOn(ReservationRepository, 'marcarRecordatorioEnviado').mockResolvedValue({
      ...reservaMock,
      recordatorioEnviadoEn: new Date().toISOString()
    });
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeActivacion').mockResolvedValue([]);
    const spyHistory = jest.spyOn(HistoryRepository, 'registrar').mockResolvedValue({} as any);
    const spyM8 = jest.spyOn(M8Client, 'notificarEvento').mockResolvedValue();

    await ReservationScheduler.ejecutarCiclo();

    expect(spyHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        reservaId: reservaMock.id,
        tipoEvento: 'RESERVA_RECORDATORIO'
      })
    );
    expect(spyM8).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo_evento: 'RESERVA_RECORDATORIO',
        reserva_id: reservaMock.id
      }),
      expect.stringMatching(/^sched-rem-/)
    );
  });

  it('debe expirar automáticamente reservas cuya fecha_hora ya pasó sin despacho (RF-9.11)', async () => {
    const reservaExpirada: ReservaDTO = {
      id: '33333333-3333-4333-8333-333333333333',
      claveIdempotencia: '44444444-4444-4444-8444-444444444444',
      clienteId: 'cliente-exp-01',
      origen: { direccion: 'Origen 1', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Destino 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'MOTO',
      fechaHora: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      zonaHoraria: 'America/Argentina/Buenos_Aires',
      estado: 'CONFIRMADA',
      tarifaEstimada: 1200,
      moneda: 'ARS',
      condicionesTarifa: null,
      solicitudDespachoId: null,
      motivoCancelacion: null,
      creadoEn: new Date().toISOString(),
      actualizadoEn: new Date().toISOString(),
      creadaEn: new Date().toISOString(),
      modificadaEn: new Date().toISOString()
    };

    jest.spyOn(ReservationRepository, 'obtenerVencidasParaExpirar').mockResolvedValue([reservaExpirada]);
    const spyUpdate = jest
      .spyOn(ReservationRepository, 'actualizarCondicional')
      .mockResolvedValue({ ...reservaExpirada, estado: 'VENCIDA' });
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeRecordatorio').mockResolvedValue([]);
    jest.spyOn(ReservationRepository, 'obtenerPendientesDeActivacion').mockResolvedValue([]);
    const spyHistory = jest.spyOn(HistoryRepository, 'registrar').mockResolvedValue({} as any);
    const spyM8 = jest.spyOn(M8Client, 'notificarEvento').mockResolvedValue();

    await ReservationScheduler.ejecutarCiclo();

    expect(spyUpdate).toHaveBeenCalledWith(
      reservaExpirada.id,
      { estadosPermitidos: ['PENDIENTE', 'CONFIRMADA'], sinDespacho: true },
      { estado: 'VENCIDA' }
    );
    expect(spyHistory).toHaveBeenCalledWith(
      expect.objectContaining({
        reservaId: reservaExpirada.id,
        tipoEvento: 'RESERVA_VENCIDA',
        estadoNuevo: 'VENCIDA'
      })
    );
    expect(spyM8).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo_evento: 'RESERVA_VENCIDA',
        reserva_id: reservaExpirada.id
      }),
      expect.stringMatching(/^sched-exp-/)
    );
  });

  it('debe iniciar y detener el scheduler correctamente', () => {
    jest.useFakeTimers();
    const spyCiclo = jest.spyOn(ReservationScheduler, 'ejecutarCiclo').mockImplementation(async () => {});

    ReservationScheduler.start(5000);
    expect(spyCiclo).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(5000);
    expect(spyCiclo).toHaveBeenCalledTimes(2);

    ReservationScheduler.stop();
    jest.advanceTimersByTime(10000);
    expect(spyCiclo).toHaveBeenCalledTimes(2);

    jest.useRealTimers();
  });
});
