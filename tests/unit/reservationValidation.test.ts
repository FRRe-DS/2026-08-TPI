import {
  CrearReservaSchema,
  ModificarReservaSchema,
  CancelarReservaSchema
} from '../../src/controllers/reservationController';

describe('Reservation Schema Validations (Unit - Real Schemas)', () => {
  it('debe validar un payload de creación de reserva correcto', () => {
    const validPayload = {
      claveIdempotencia: '6f1c2b8e-3a4d-4c5e-9f60-7a8b9c0d1e2f',
      clienteId: 'cliente-01',
      origen: { direccion: 'Calle 1', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Calle 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'AUTO',
      fechaHora: '2026-10-22T18:30:00-03:00',
      zonaHoraria: 'America/Argentina/Buenos_Aires'
    };

    expect(() => CrearReservaSchema.parse(validPayload)).not.toThrow();
  });

  it('debe rechazar tipo de vehículo no admitido (ej: BICICLETA)', () => {
    const invalidPayload = {
      claveIdempotencia: '6f1c2b8e-3a4d-4c5e-9f60-7a8b9c0d1e2f',
      clienteId: 'cliente-01',
      origen: { direccion: 'Calle 1', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Calle 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'BICICLETA',
      fechaHora: '2026-10-22T18:30:00-03:00',
      zonaHoraria: 'America/Argentina/Buenos_Aires'
    };

    expect(() => CrearReservaSchema.parse(invalidPayload)).toThrow();
  });

  it('debe rechazar coordenadas fuera de rango (-90..90, -180..180)', () => {
    const invalidPayload = {
      claveIdempotencia: '6f1c2b8e-3a4d-4c5e-9f60-7a8b9c0d1e2f',
      clienteId: 'cliente-01',
      origen: { direccion: 'Calle 1', latitud: 95.0, longitud: -58.98 },
      destino: { direccion: 'Calle 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'AUTO',
      fechaHora: '2026-10-22T18:30:00-03:00',
      zonaHoraria: 'America/Argentina/Buenos_Aires'
    };

    expect(() => CrearReservaSchema.parse(invalidPayload)).toThrow();
  });

  it('debe rechazar fechaHora sin hora ni zona/offset ISO 8601', () => {
    const invalidPayload = {
      claveIdempotencia: '6f1c2b8e-3a4d-4c5e-9f60-7a8b9c0d1e2f',
      clienteId: 'cliente-01',
      origen: { direccion: 'Calle 1', latitud: -27.45, longitud: -58.98 },
      destino: { direccion: 'Calle 2', latitud: -27.46, longitud: -58.99 },
      tipoVehiculo: 'AUTO',
      fechaHora: '2026-10-22',
      zonaHoraria: 'America/Argentina/Buenos_Aires'
    };

    expect(() => CrearReservaSchema.parse(invalidPayload)).toThrow();
  });

  it('debe rechazar PATCH vacío o con campos prohibidos (strict + minProperties)', () => {
    expect(() => ModificarReservaSchema.parse({})).toThrow();
    expect(() => ModificarReservaSchema.parse({ estado: 'ACTIVADA' })).toThrow();
    expect(() => ModificarReservaSchema.parse({ zonaHoraria: 'America/Argentina/Buenos_Aires' })).not.toThrow();
  });

  it('debe rechazar motivo de cancelación menor a 3 caracteres', () => {
    expect(() => CancelarReservaSchema.parse({ motivo: 'ab' })).toThrow();
    expect(() => CancelarReservaSchema.parse({ motivo: 'abc' })).not.toThrow();
  });
});
