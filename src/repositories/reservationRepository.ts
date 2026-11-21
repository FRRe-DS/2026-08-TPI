import { v4 as uuidv4 } from 'uuid';
import { db, shouldUseInMemoryFallback, mapDatabaseError } from '../config/database';
import {
  ReservaDTO,
  ReservaEntity,
  Direccion,
  TipoVehiculo,
  EstadoReserva
} from '../types/reservation';

export type ReservaUpdateFields = Partial<{
  origen_direccion: string;
  origen_latitud: number;
  origen_longitud: number;
  origen_alias: string | null;
  origen_piso: string | null;
  origen_indicaciones: string | null;
  destino_direccion: string;
  destino_latitud: number;
  destino_longitud: number;
  destino_alias: string | null;
  destino_piso: string | null;
  destino_indicaciones: string | null;
  tipo_vehiculo: TipoVehiculo;
  fecha_hora: Date | string;
  zona_horaria: string;
  estado: EstadoReserva;
  tarifa_estimada: number | null;
  condiciones_tarifa: string | null;
  solicitud_despacho_id: string | null;
  recordatorio_enviado_en: Date | null;
  motivo_cancelacion: string | null;
}>;

export class ReservationRepository {
  private static inMemoryReservas: Map<string, ReservaEntity> = new Map();

  public static async crear(data: {
    claveIdempotencia: string;
    clienteId: string;
    origen: Direccion;
    destino: Direccion;
    tipoVehiculo: TipoVehiculo;
    fechaHora: string;
    zonaHoraria: string;
    estado: EstadoReserva;
    tarifaEstimada: number | null;
    moneda: string;
    condicionesTarifa: string | null;
  }): Promise<ReservaDTO> {
    const id = uuidv4();
    try {
      const res = await db.query(
        `INSERT INTO reservas (
          id, clave_idempotencia, cliente_id,
          origen_direccion, origen_latitud, origen_longitud, origen_alias, origen_piso, origen_indicaciones,
          destino_direccion, destino_latitud, destino_longitud, destino_alias, destino_piso, destino_indicaciones,
          tipo_vehiculo, fecha_hora, zona_horaria, estado, tarifa_estimada, moneda, condiciones_tarifa,
          creado_en, actualizado_en
        ) VALUES (
          $1, $2, $3,
          $4, $5, $6, $7, $8, $9,
          $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22,
          NOW(), NOW()
        ) RETURNING *`,
        [
          id,
          data.claveIdempotencia,
          data.clienteId,
          data.origen.direccion,
          data.origen.latitud,
          data.origen.longitud,
          data.origen.alias || null,
          data.origen.piso || null,
          data.origen.indicaciones || null,
          data.destino.direccion,
          data.destino.latitud,
          data.destino.longitud,
          data.destino.alias || null,
          data.destino.piso || null,
          data.destino.indicaciones || null,
          data.tipoVehiculo,
          data.fechaHora,
          data.zonaHoraria,
          data.estado,
          data.tarifaEstimada,
          data.moneda,
          data.condicionesTarifa
        ]
      );
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const now = new Date();
      const entity: ReservaEntity = {
        id,
        clave_idempotencia: data.claveIdempotencia,
        cliente_id: data.clienteId,
        origen_direccion: data.origen.direccion,
        origen_latitud: data.origen.latitud,
        origen_longitud: data.origen.longitud,
        origen_alias: data.origen.alias || null,
        origen_piso: data.origen.piso || null,
        origen_indicaciones: data.origen.indicaciones || null,
        destino_direccion: data.destino.direccion,
        destino_latitud: data.destino.latitud,
        destino_longitud: data.destino.longitud,
        destino_alias: data.destino.alias || null,
        destino_piso: data.destino.piso || null,
        destino_indicaciones: data.destino.indicaciones || null,
        tipo_vehiculo: data.tipoVehiculo,
        fecha_hora: new Date(data.fechaHora),
        zona_horaria: data.zonaHoraria,
        estado: data.estado,
        tarifa_estimada: data.tarifaEstimada,
        moneda: data.moneda,
        condiciones_tarifa: data.condicionesTarifa,
        solicitud_despacho_id: null,
        recordatorio_enviado_en: null,
        motivo_cancelacion: null,
        creado_en: now,
        actualizado_en: now
      };
      this.inMemoryReservas.set(id, entity);
      return this.mapEntityToDTO(entity);
    }
  }

  public static async obtenerPorId(id: string): Promise<ReservaDTO | null> {
    try {
      const res = await db.query('SELECT * FROM reservas WHERE id = $1', [id]);
      if (res.rows.length === 0) return null;
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const entity = this.inMemoryReservas.get(id);
      return entity ? this.mapEntityToDTO(entity) : null;
    }
  }

  public static async obtenerPorClaveIdempotencia(clave: string): Promise<ReservaDTO | null> {
    try {
      const res = await db.query('SELECT * FROM reservas WHERE clave_idempotencia = $1', [clave]);
      if (res.rows.length === 0) return null;
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      for (const entity of this.inMemoryReservas.values()) {
        if (entity.clave_idempotencia === clave) {
          return this.mapEntityToDTO(entity);
        }
      }
      return null;
    }
  }

  public static async listarPorCliente(clienteId: string): Promise<ReservaDTO[]> {
    try {
      const res = await db.query(
        'SELECT * FROM reservas WHERE cliente_id = $1 ORDER BY fecha_hora DESC',
        [clienteId]
      );
      return res.rows.map((row) => this.mapEntityToDTO(this.mapRowToEntity(row)));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const list: ReservaEntity[] = [];
      for (const entity of this.inMemoryReservas.values()) {
        if (entity.cliente_id === clienteId) {
          list.push(entity);
        }
      }
      return list
        .sort((a, b) => b.fecha_hora.getTime() - a.fecha_hora.getTime())
        .map((e) => this.mapEntityToDTO(e));
    }
  }

  public static async actualizar(
    id: string,
    updates: ReservaUpdateFields
  ): Promise<ReservaDTO | null> {
    const fields = Object.keys(updates);
    if (fields.length === 0) return this.obtenerPorId(id);

    try {
      const setClauses = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
      const values = fields.map((f) => (updates as Record<string, unknown>)[f]);

      const res = await db.query(
        `UPDATE reservas SET ${setClauses}, actualizado_en = NOW() WHERE id = $1 RETURNING *`,
        [id, ...values]
      );
      if (res.rows.length === 0) return null;
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const entity = this.inMemoryReservas.get(id);
      if (!entity) return null;

      const updatedEntity: ReservaEntity = {
        ...entity,
        ...updates,
        fecha_hora: updates.fecha_hora ? new Date(updates.fecha_hora) : entity.fecha_hora,
        actualizado_en: new Date()
      };
      this.inMemoryReservas.set(id, updatedEntity);
      return this.mapEntityToDTO(updatedEntity);
    }
  }

  /**
   * UPDATE atómico condicional para prevenir race conditions (RNF-08).
   * Retorna null si la reserva no existe o ya no cumple las precondiciones de estado/despacho.
   */
  public static async actualizarCondicional(
    id: string,
    conditions: {
      estadosPermitidos?: EstadoReserva[];
      sinDespacho?: boolean;
    },
    updates: ReservaUpdateFields
  ): Promise<ReservaDTO | null> {
    const fields = Object.keys(updates);
    if (fields.length === 0) return this.obtenerPorId(id);

    try {
      const params: unknown[] = [id];
      const setClauses = fields.map((f) => {
        params.push((updates as Record<string, unknown>)[f]);
        return `${f} = $${params.length}`;
      });

      const whereClauses: string[] = ['id = $1'];
      if (conditions.estadosPermitidos && conditions.estadosPermitidos.length > 0) {
        params.push(conditions.estadosPermitidos);
        whereClauses.push(`estado = ANY($${params.length}::text[])`);
      }
      if (conditions.sinDespacho) {
        whereClauses.push('solicitud_despacho_id IS NULL');
      }

      const res = await db.query(
        `UPDATE reservas SET ${setClauses.join(', ')}, actualizado_en = NOW() WHERE ${whereClauses.join(' AND ')} RETURNING *`,
        params
      );
      if (res.rows.length === 0) return null;
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const entity = this.inMemoryReservas.get(id);
      if (!entity) return null;

      if (
        conditions.estadosPermitidos &&
        conditions.estadosPermitidos.length > 0 &&
        !conditions.estadosPermitidos.includes(entity.estado)
      ) {
        return null;
      }
      if (conditions.sinDespacho && entity.solicitud_despacho_id) {
        return null;
      }

      const updatedEntity: ReservaEntity = {
        ...entity,
        ...updates,
        fecha_hora: updates.fecha_hora ? new Date(updates.fecha_hora) : entity.fecha_hora,
        actualizado_en: new Date()
      };
      this.inMemoryReservas.set(id, updatedEntity);
      return this.mapEntityToDTO(updatedEntity);
    }
  }

  /**
   * RF-9.9: Busca reservas CONFIRMADA vigentes (no expiradas) dentro de la ventana de activación.
   */
  public static async obtenerPendientesDeActivacion(ventanaMinutos: number = 20): Promise<ReservaDTO[]> {
    try {
      const res = await db.query(
        `SELECT * FROM reservas
         WHERE estado = 'CONFIRMADA'
           AND solicitud_despacho_id IS NULL
           AND fecha_hora > NOW()
           AND fecha_hora <= NOW() + ($1 || ' minutes')::INTERVAL
         ORDER BY fecha_hora ASC`,
        [ventanaMinutos]
      );
      return res.rows.map((row) => this.mapEntityToDTO(this.mapRowToEntity(row)));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const now = new Date();
      const limite = new Date(now.getTime() + ventanaMinutos * 60 * 1000);
      const list: ReservaEntity[] = [];
      for (const entity of this.inMemoryReservas.values()) {
        if (
          entity.estado === 'CONFIRMADA' &&
          !entity.solicitud_despacho_id &&
          entity.fecha_hora > now &&
          entity.fecha_hora <= limite
        ) {
          list.push(entity);
        }
      }
      return list
        .sort((a, b) => a.fecha_hora.getTime() - b.fecha_hora.getTime())
        .map((e) => this.mapEntityToDTO(e));
    }
  }

  /**
   * RF-9.8: Busca reservas CONFIRMADA dentro de la ventana de recordatorio que aún no fueron notificadas.
   */
  public static async obtenerPendientesDeRecordatorio(ventanaMinutos: number = 60): Promise<ReservaDTO[]> {
    try {
      const res = await db.query(
        `SELECT * FROM reservas
         WHERE estado = 'CONFIRMADA'
           AND recordatorio_enviado_en IS NULL
           AND fecha_hora > NOW()
           AND fecha_hora <= NOW() + ($1 || ' minutes')::INTERVAL
         ORDER BY fecha_hora ASC`,
        [ventanaMinutos]
      );
      return res.rows.map((row) => this.mapEntityToDTO(this.mapRowToEntity(row)));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const now = new Date();
      const limite = new Date(now.getTime() + ventanaMinutos * 60 * 1000);
      const list: ReservaEntity[] = [];
      for (const entity of this.inMemoryReservas.values()) {
        if (
          entity.estado === 'CONFIRMADA' &&
          !entity.recordatorio_enviado_en &&
          entity.fecha_hora > now &&
          entity.fecha_hora <= limite
        ) {
          list.push(entity);
        }
      }
      return list
        .sort((a, b) => a.fecha_hora.getTime() - b.fecha_hora.getTime())
        .map((e) => this.mapEntityToDTO(e));
    }
  }

  /**
   * RF-9.8: Marca atómicamente que el recordatorio fue enviado para evitar duplicados.
   */
  public static async marcarRecordatorioEnviado(id: string): Promise<ReservaDTO | null> {
    try {
      const res = await db.query(
        `UPDATE reservas
         SET recordatorio_enviado_en = NOW(), actualizado_en = NOW()
         WHERE id = $1 AND estado = 'CONFIRMADA' AND recordatorio_enviado_en IS NULL
         RETURNING *`,
        [id]
      );
      if (res.rows.length === 0) return null;
      return this.mapEntityToDTO(this.mapRowToEntity(res.rows[0]));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const entity = this.inMemoryReservas.get(id);
      if (!entity || entity.estado !== 'CONFIRMADA' || entity.recordatorio_enviado_en) {
        return null;
      }
      const now = new Date();
      const updated: ReservaEntity = {
        ...entity,
        recordatorio_enviado_en: now,
        actualizado_en: now
      };
      this.inMemoryReservas.set(id, updated);
      return this.mapEntityToDTO(updated);
    }
  }

  /**
   * RF-9.11: Busca reservas PENDIENTE o CONFIRMADA sin despacho cuya fecha_hora ya expiró.
   */
  public static async obtenerVencidasParaExpirar(): Promise<ReservaDTO[]> {
    try {
      const res = await db.query(
        `SELECT * FROM reservas
         WHERE estado IN ('PENDIENTE', 'CONFIRMADA')
           AND solicitud_despacho_id IS NULL
           AND fecha_hora <= NOW()
         ORDER BY fecha_hora ASC`
      );
      return res.rows.map((row) => this.mapEntityToDTO(this.mapRowToEntity(row)));
    } catch (err) {
      if (!shouldUseInMemoryFallback(err)) {
        throw mapDatabaseError(err);
      }
      const now = new Date();
      const list: ReservaEntity[] = [];
      for (const entity of this.inMemoryReservas.values()) {
        if (
          (entity.estado === 'PENDIENTE' || entity.estado === 'CONFIRMADA') &&
          !entity.solicitud_despacho_id &&
          entity.fecha_hora <= now
        ) {
          list.push(entity);
        }
      }
      return list
        .sort((a, b) => a.fecha_hora.getTime() - b.fecha_hora.getTime())
        .map((e) => this.mapEntityToDTO(e));
    }
  }

  public static clearMemory(): void {
    this.inMemoryReservas.clear();
  }

  private static mapRowToEntity(row: any): ReservaEntity {
    return {
      id: row.id,
      clave_idempotencia: row.clave_idempotencia,
      cliente_id: row.cliente_id,
      origen_direccion: row.origen_direccion,
      origen_latitud: parseFloat(row.origen_latitud),
      origen_longitud: parseFloat(row.origen_longitud),
      origen_alias: row.origen_alias,
      origen_piso: row.origen_piso,
      origen_indicaciones: row.origen_indicaciones,
      destino_direccion: row.destino_direccion,
      destino_latitud: parseFloat(row.destino_latitud),
      destino_longitud: parseFloat(row.destino_longitud),
      destino_alias: row.destino_alias,
      destino_piso: row.destino_piso,
      destino_indicaciones: row.destino_indicaciones,
      tipo_vehiculo: row.tipo_vehiculo,
      fecha_hora: new Date(row.fecha_hora),
      zona_horaria: row.zona_horaria,
      estado: row.estado,
      tarifa_estimada: row.tarifa_estimada ? parseFloat(row.tarifa_estimada) : null,
      moneda: row.moneda,
      condiciones_tarifa: row.condiciones_tarifa,
      solicitud_despacho_id: row.solicitud_despacho_id,
      recordatorio_enviado_en: row.recordatorio_enviado_en ? new Date(row.recordatorio_enviado_en) : null,
      motivo_cancelacion: row.motivo_cancelacion,
      creado_en: new Date(row.creado_en),
      actualizado_en: new Date(row.actualizado_en)
    };
  }

  public static mapEntityToDTO(entity: ReservaEntity): ReservaDTO {
    return {
      id: entity.id,
      claveIdempotencia: entity.clave_idempotencia,
      clienteId: entity.cliente_id,
      origen: {
        direccion: entity.origen_direccion,
        latitud: entity.origen_latitud,
        longitud: entity.origen_longitud,
        alias: entity.origen_alias,
        piso: entity.origen_piso,
        indicaciones: entity.origen_indicaciones
      },
      destino: {
        direccion: entity.destino_direccion,
        latitud: entity.destino_latitud,
        longitud: entity.destino_longitud,
        alias: entity.destino_alias,
        piso: entity.destino_piso,
        indicaciones: entity.destino_indicaciones
      },
      tipoVehiculo: entity.tipo_vehiculo,
      fechaHora: entity.fecha_hora.toISOString(),
      zonaHoraria: entity.zona_horaria,
      estado: entity.estado,
      tarifaEstimada: entity.tarifa_estimada,
      moneda: entity.moneda,
      condicionesTarifa: entity.condiciones_tarifa,
      solicitudDespachoId: entity.solicitud_despacho_id,
      recordatorioEnviadoEn: entity.recordatorio_enviado_en
        ? entity.recordatorio_enviado_en.toISOString()
        : null,
      motivoCancelacion: entity.motivo_cancelacion,
      creadoEn: entity.creado_en.toISOString(),
      actualizadoEn: entity.actualizado_en.toISOString(),
      creadaEn: entity.creado_en.toISOString(),
      modificadaEn: entity.actualizado_en.toISOString()
    };
  }
}
