import { ReservationRepository } from '../repositories/reservationRepository';
import { HistoryRepository } from '../repositories/historyRepository';
import { IdempotencyRepository } from '../repositories/idempotencyRepository';
import { AnticipationValidator } from './anticipationValidator';
import { M2Client } from '../clients/m2Client';
import { M4Client } from '../clients/m4Client';
import { M7Client } from '../clients/m7Client';
import { M8Client } from '../clients/m8Client';
import {
  CrearReservaDTO,
  ModificarReservaDTO,
  ReservaDTO,
  HistorialEventoDTO,
  Direccion,
  UbicacionEntrada,
  RolActorHistorial
} from '../types/reservation';
import { JwtUserPayload } from '../types/auth';
import { isAuthorizedPrivilegedUser, isServiceUser } from '../middlewares/auth';
import { AppError } from '../types/problem';
import { config } from '../config/env';
import { redisClient } from '../config/redis';
import { logger } from '../config/logger';
import {
  reservasCancelacionesCounter,
  reservasCreadasCounter,
  reservasModificacionesCounter
} from '../telemetry/metrics';

export const resolveRolActor = (user: JwtUserPayload): RolActorHistorial => {
  if (isServiceUser(user)) return 'SISTEMA';
  const isOperador = user.roles.some((r) => {
    const n = r.trim().toLowerCase();
    return n === 'operador' || n === 'admin' || n === 'administrador';
  });
  return isOperador ? 'OPERADOR' : 'CLIENTE';
};

const validarOrigenDestinoDistintos = (origen: Direccion, destino: Direccion): void => {
  const mismasCoords =
    Math.abs(origen.latitud - destino.latitud) < 0.00001 &&
    Math.abs(origen.longitud - destino.longitud) < 0.00001;
  const mismaDireccion =
    origen.direccion.trim().toLowerCase() === destino.direccion.trim().toLowerCase();

  if (mismasCoords || mismaDireccion) {
    throw new AppError({
      status: 400,
      code: 'ORIGEN_DESTINO_IGUALES',
      title: 'Origen y destino iguales',
      detail: 'El origen y el destino de la reserva no pueden ser idénticos.'
    });
  }
};

const validarZonaHoraria = (zonaHoraria: string): void => {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: zonaHoraria });
  } catch {
    throw new AppError({
      status: 400,
      code: 'ZONA_HORARIA_INVALIDA',
      title: 'Zona horaria inválida',
      detail: `La zona horaria '${zonaHoraria}' no es un identificador IANA válido.`
    });
  }
};

export class ReservationService {
  /**
   * RF-9.1, RF-9.2, RF-9.3, RF-9.4, RF-9.5, RF-9.8, RF-9.10
   * Creación de reserva con autorización previa, validación completa, estimación de tarifa e idempotencia
   */
  public static async crearReserva(
    data: CrearReservaDTO,
    user: JwtUserPayload,
    requestId?: string
  ): Promise<{ reserva: ReservaDTO; esRepeticion: boolean }> {
    // 1. Control de Autorización ANTES de consultar idempotencia (previene IDOR / sondeo de claves ajenas)
    const esAdmin = isAuthorizedPrivilegedUser(user);
    if (!esAdmin && user.sub !== data.clienteId) {
      throw new AppError({
        status: 403,
        title: 'Acceso no autorizado',
        detail: `No tiene permisos para crear una reserva para el cliente ${data.clienteId}`
      });
    }

    // 2. Verificación de Idempotencia previa (RF-9.10 / RNF-09)
    const existenteIdempotente = await IdempotencyRepository.obtener(data.claveIdempotencia);
    if (existenteIdempotente) {
      const reserva = existenteIdempotente.cuerpoRespuesta as ReservaDTO;
      if (reserva && reserva.clienteId) {
        if (!esAdmin && reserva.clienteId !== user.sub) {
          throw new AppError({
            status: 403,
            title: 'Acceso no autorizado',
            detail: 'La clave de idempotencia pertenece a otro cliente.'
          });
        }
        this.validarCoincidenciaIdempotencia(reserva, data);
      }
      reservasCreadasCounter.add(1, { resultado: 'repetida', tipoVehiculo: data.tipoVehiculo });
      return {
        reserva,
        esRepeticion: true
      };
    }

    const reservaExistente = await ReservationRepository.obtenerPorClaveIdempotencia(data.claveIdempotencia);
    if (reservaExistente) {
      if (!esAdmin && reservaExistente.clienteId !== user.sub) {
        throw new AppError({
          status: 403,
          title: 'Acceso no autorizado',
          detail: 'La clave de idempotencia pertenece a otro cliente.'
        });
      }
      this.validarCoincidenciaIdempotencia(reservaExistente, data);
      await IdempotencyRepository.guardar(data.claveIdempotencia, '/reservas', 200, reservaExistente);
      return {
        reserva: reservaExistente,
        esRepeticion: true
      };
    }

    // 3. Validaciones rápidas previas (texto idéntico y Ventana de Anticipación) y resolución de ubicaciones
    if (typeof data.origen === 'string' && typeof data.destino === 'string') {
      if (data.origen.trim().toLowerCase() === data.destino.trim().toLowerCase()) {
        throw new AppError({
          status: 400,
          code: 'ORIGEN_DESTINO_IGUALES',
          title: 'Origen y destino iguales',
          detail: 'El origen y el destino de la reserva no pueden ser idénticos.'
        });
      }
    }
    AnticipationValidator.validar(data.fechaHora, data.zonaHoraria);

    const origenResuelto = await this.resolverUbicacion(data.origen, requestId);
    const destinoResuelto = await this.resolverUbicacion(data.destino, requestId);
    validarOrigenDestinoDistintos(origenResuelto, destinoResuelto);

    // 4. Validación de Cuenta de Cliente en M2 (RF-9.3)
    const estadoCuenta = await M2Client.verificarEstadoCuenta(data.clienteId, requestId);
    if (estadoCuenta.estado === 'BLOQUEADO') {
      throw new AppError({
        status: 422,
        title: 'Cliente bloqueado',
        detail: `El cliente ${data.clienteId} se encuentra bloqueado para realizar reservas.`
      });
    }

    // 5. Validación de Ubicaciones y Cobertura en M4 (RF-9.3 / RF-9.4)
    const estimacionUbicacion = await M4Client.validarYEstimar(
      {
        origen: { latitud: origenResuelto.latitud, longitud: origenResuelto.longitud },
        destino: { latitud: destinoResuelto.latitud, longitud: destinoResuelto.longitud },
        tipo_vehiculo: data.tipoVehiculo,
        fecha_hora: data.fechaHora
      },
      requestId
    );

    if (!estimacionUbicacion.origen_valido || !estimacionUbicacion.destino_valido) {
      throw new AppError({
        status: 422,
        title: 'Ubicación no válida',
        detail: `Origen o destino no válidos en M4. Motivo: ${estimacionUbicacion.motivo || 'FUERA_DE_COBERTURA'}`
      });
    }

    // 6. Estimación de Tarifa en M7 (RF-9.4)
    const estimacionTarifa = await M7Client.estimarTarifa(
      {
        distancia_km: estimacionUbicacion.distancia_km,
        tiempo_estimado_min: estimacionUbicacion.tiempo_estimado_min,
        tipo_vehiculo: data.tipoVehiculo,
        fecha_hora: data.fechaHora
      },
      requestId
    );

    // 7. Lock por clave de idempotencia para blindar creaciones simultáneas en el mismo ms (RNF-08 / RNF-09)
    const idempLockKey = `lock:idempotencia:${data.claveIdempotencia}`;
    const lockToken = await redisClient.acquireLock(idempLockKey, 10);
    if (!lockToken) {
      // Otro request concurrente con la misma clave está creando la reserva
      await new Promise((r) => setTimeout(r, 50));
      const creadaEnParalelo = await ReservationRepository.obtenerPorClaveIdempotencia(data.claveIdempotencia);
      if (creadaEnParalelo) {
        this.validarCoincidenciaIdempotencia(creadaEnParalelo, data);
        return { reserva: creadaEnParalelo, esRepeticion: true };
      }
      throw new AppError({
        status: 409,
        code: 'CONFLICTO_IDEMPOTENCIA',
        title: 'Solicitud en curso',
        detail: 'Ya existe una solicitud concurrente procesándose con la misma clave de idempotencia.'
      });
    }

    try {
      // Doble verificación dentro del lock
      const yaCreada = await ReservationRepository.obtenerPorClaveIdempotencia(data.claveIdempotencia);
      if (yaCreada) {
        this.validarCoincidenciaIdempotencia(yaCreada, data);
        return { reserva: yaCreada, esRepeticion: true };
      }

      // 8. Persistencia en Base de Datos (Estado CONFIRMADA)
      const reservaCreada = await ReservationRepository.crear({
        claveIdempotencia: data.claveIdempotencia,
        clienteId: data.clienteId,
        origen: origenResuelto,
        destino: destinoResuelto,
        tipoVehiculo: data.tipoVehiculo,
        fechaHora: data.fechaHora,
        zonaHoraria: data.zonaHoraria,
        estado: 'CONFIRMADA',
        tarifaEstimada: estimacionTarifa.tarifa_estimada,
        moneda: estimacionTarifa.moneda || 'ARS',
        condicionesTarifa: estimacionTarifa.condiciones
      });

      const rolActor = resolveRolActor(user);

      // 9. Registro de Auditoría / Historial (RF-9.12)
      await HistoryRepository.registrar({
        reservaId: reservaCreada.id,
        tipoEvento: 'RESERVA_CREADA',
        estadoAnterior: null,
        estadoNuevo: 'CONFIRMADA',
        actor: user.sub,
        detalles: {
          rolActor,
          origen: origenResuelto.direccion,
          destino: destinoResuelto.direccion,
          distanciaKm: estimacionUbicacion.distancia_km,
          tiempoEstimadoMin: estimacionUbicacion.tiempo_estimado_min,
          tarifaEstimada: estimacionTarifa.tarifa_estimada
        }
      });

      // 10. Notificación a M8 (RF-9.8 - Asíncrono no bloqueante)
      M8Client.notificarEvento(
        {
          tipo_evento: 'RESERVA_CONFIRMADA',
          reserva_id: reservaCreada.id,
          cliente_id: reservaCreada.clienteId,
          fecha_hora: reservaCreada.fechaHora,
          zona_horaria: reservaCreada.zonaHoraria,
          origen_direccion: reservaCreada.origen.direccion,
          destino_direccion: reservaCreada.destino.direccion,
          tipo_vehiculo: reservaCreada.tipoVehiculo,
          tarifa_estimada: reservaCreada.tarifaEstimada,
          ocurrido_en: new Date().toISOString()
        },
        requestId
      ).catch((err) =>
        logger.warn('Error al emitir notificación M8', {
          reservaId: reservaCreada.id,
          requestId,
          error: (err as Error).message
        })
      );

      // 11. Cachear en Idempotencia
      await IdempotencyRepository.guardar(data.claveIdempotencia, '/reservas', 201, reservaCreada);

      reservasCreadasCounter.add(1, { resultado: 'creada', tipoVehiculo: data.tipoVehiculo });

      return {
        reserva: reservaCreada,
        esRepeticion: false
      };
    } finally {
      await redisClient.releaseLock(idempLockKey, lockToken);
    }
  }

  /**
   * Listar reservas por cliente
   */
  public static async listarPorCliente(clienteId: string, user: JwtUserPayload): Promise<ReservaDTO[]> {
    const esAdmin = isAuthorizedPrivilegedUser(user);
    if (!esAdmin && user.sub !== clienteId) {
      throw new AppError({
        status: 403,
        title: 'Acceso no autorizado',
        detail: 'No tiene permisos para ver las reservas de otro cliente'
      });
    }

    return ReservationRepository.listarPorCliente(clienteId);
  }

  /**
   * Consultar reserva por ID (con caché Redis para lecturas y control IDOR para CONDUCTOR)
   */
  public static async obtenerPorId(id: string, user: JwtUserPayload): Promise<ReservaDTO> {
    const cacheKey = `cache:reserva:${id}`;
    let reserva: ReservaDTO | null = null;

    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        reserva = JSON.parse(cached) as ReservaDTO;
      }
    } catch {
      // Ignorar error de lectura de caché
    }

    if (!reserva) {
      reserva = await ReservationRepository.obtenerPorId(id);
      if (reserva) {
        try {
          await redisClient.set(cacheKey, JSON.stringify(reserva), config.redis.ttlReservaSegundos);
        } catch {
          // Ignorar error de escritura de caché
        }
      }
    }

    if (!reserva) {
      throw new AppError({
        status: 404,
        title: 'Reserva no encontrada',
        detail: `No existe ninguna reserva con el identificador ${id}`
      });
    }

    const esPrivilegiado = isAuthorizedPrivilegedUser(user);
    const esConductor = user.roles.some((r) => r.trim().toUpperCase() === 'CONDUCTOR');

    if (esPrivilegiado || user.sub === reserva.clienteId) {
      return reserva;
    }

    // Control anti-IDOR: un CONDUCTOR solo puede ver reservas en despacho o activadas
    if (esConductor && (reserva.estado === 'ACTIVADA' || Boolean(reserva.solicitudDespachoId))) {
      return reserva;
    }

    throw new AppError({
      status: 403,
      title: 'Acceso no autorizado',
      detail: 'No tiene permisos para ver esta reserva'
    });
  }

  /**
   * RF-9.6 Modificar o reprogramar reserva (con lectura directa de DB y lock distribuido)
   */
  public static async modificarReserva(
    id: string,
    data: ModificarReservaDTO,
    user: JwtUserPayload,
    requestId?: string
  ): Promise<ReservaDTO> {
    const lockKey = `lock:reserva:${id}`;
    const lockToken = await redisClient.acquireLock(lockKey, 10);
    if (!lockToken) {
      throw new AppError({
        status: 409,
        code: 'CONFLICTO',
        title: 'Operación concurrente en curso',
        detail: 'La reserva está siendo modificada o procesada por otra solicitud en este momento.'
      });
    }

    try {
      // Leer fuente de verdad directamente de PostgreSQL (evitar stale reads de Redis)
      const reserva = await ReservationRepository.obtenerPorId(id);
      if (!reserva) {
        throw new AppError({
          status: 404,
          title: 'Reserva no encontrada',
          detail: `No existe ninguna reserva con el identificador ${id}`
        });
      }

      const esAdmin = isAuthorizedPrivilegedUser(user);
      if (!esAdmin && user.sub !== reserva.clienteId) {
        throw new AppError({
          status: 403,
          title: 'Acceso no autorizado',
          detail: 'No tiene permisos para modificar esta reserva'
        });
      }

      // Validación de estado permitido
      if (reserva.estado !== 'PENDIENTE' && reserva.estado !== 'CONFIRMADA') {
        throw new AppError({
          status: 409,
          title: 'Estado no modificable',
          detail: `La reserva se encuentra en estado '${reserva.estado}' y no puede ser modificada.`
        });
      }

      // Si ya fue enviada a despacho, tampoco se permite modificar
      if (reserva.solicitudDespachoId) {
        throw new AppError({
          status: 409,
          title: 'Reserva en despacho',
          detail: 'La reserva ya fue enviada a despacho y no admite modificaciones.'
        });
      }

      // Validar límite temporal sobre la fechaHora ACTUAL de la reserva (RF-9.6)
      const minutosHastaViajeActual = Math.floor(
        (new Date(reserva.fechaHora).getTime() - Date.now()) / (1000 * 60)
      );
      if (minutosHastaViajeActual < config.anticipation.minMinutes) {
        throw new AppError({
          status: 422,
          code: 'LIMITE_MODIFICACION_SUPERADO',
          title: 'Límite de modificación superado',
          detail: `No se puede modificar una reserva cuando faltan menos de ${config.anticipation.minMinutes} minutos para el viaje.`
        });
      }

      // Validar zonaHoraria de forma independiente (aunque no se envíe fechaHora)
      let nuevaZonaHoraria = reserva.zonaHoraria;
      if (data.zonaHoraria) {
        validarZonaHoraria(data.zonaHoraria);
        nuevaZonaHoraria = data.zonaHoraria;
      }

      let nuevaFechaHora = reserva.fechaHora;
      if (data.fechaHora) {
        AnticipationValidator.validar(data.fechaHora, nuevaZonaHoraria);
        nuevaFechaHora = data.fechaHora;
      }

      const nuevoOrigen = data.origen
        ? await this.resolverUbicacion(data.origen, requestId)
        : reserva.origen;
      const nuevoDestino = data.destino
        ? await this.resolverUbicacion(data.destino, requestId)
        : reserva.destino;
      const nuevoTipoVehiculo = data.tipoVehiculo || reserva.tipoVehiculo;

      validarOrigenDestinoDistintos(nuevoOrigen, nuevoDestino);

      // Revalidar que el cliente siga habilitado en M2
      const estadoCuenta = await M2Client.verificarEstadoCuenta(reserva.clienteId, requestId);
      if (estadoCuenta.estado === 'BLOQUEADO') {
        throw new AppError({
          status: 422,
          title: 'Cliente bloqueado',
          detail: `El cliente ${reserva.clienteId} se encuentra bloqueado y no puede modificar la reserva.`
        });
      }

      const rutaOCambioVehiculo =
        Boolean(data.origen) || Boolean(data.destino) || Boolean(data.tipoVehiculo);

      let nuevaTarifa = reserva.tarifaEstimada;
      let nuevasCondiciones = reserva.condicionesTarifa;

      if (rutaOCambioVehiculo || Boolean(data.fechaHora)) {
        // Re-estimar con M4 y M7
        const estimacionUbicacion = await M4Client.validarYEstimar(
          {
            origen: { latitud: nuevoOrigen.latitud, longitud: nuevoOrigen.longitud },
            destino: { latitud: nuevoDestino.latitud, longitud: nuevoDestino.longitud },
            tipo_vehiculo: nuevoTipoVehiculo,
            fecha_hora: nuevaFechaHora
          },
          requestId
        );

        if (!estimacionUbicacion.origen_valido || !estimacionUbicacion.destino_valido) {
          throw new AppError({
            status: 422,
            title: 'Ubicación no válida',
            detail: `Ubicación no válida en M4: ${estimacionUbicacion.motivo || 'FUERA_DE_COBERTURA'}`
          });
        }

        const estimacionTarifa = await M7Client.estimarTarifa(
          {
            distancia_km: estimacionUbicacion.distancia_km,
            tiempo_estimado_min: estimacionUbicacion.tiempo_estimado_min,
            tipo_vehiculo: nuevoTipoVehiculo,
            fecha_hora: nuevaFechaHora
          },
          requestId
        );

        nuevaTarifa = estimacionTarifa.tarifa_estimada;
        nuevasCondiciones = estimacionTarifa.condiciones;
      }

      // Capturar valores anteriores reales para auditoría (RF-9.12)
      const valoresAnteriores: Record<string, unknown> = {};
      if (data.origen) valoresAnteriores.origen = reserva.origen;
      if (data.destino) valoresAnteriores.destino = reserva.destino;
      if (data.tipoVehiculo) valoresAnteriores.tipoVehiculo = reserva.tipoVehiculo;
      if (data.fechaHora) valoresAnteriores.fechaHora = reserva.fechaHora;
      if (data.zonaHoraria) valoresAnteriores.zonaHoraria = reserva.zonaHoraria;

      // UPDATE atómico condicional (RNF-08)
      const reservaActualizada = await ReservationRepository.actualizarCondicional(
        id,
        { estadosPermitidos: ['PENDIENTE', 'CONFIRMADA'], sinDespacho: true },
        {
          origen_direccion: nuevoOrigen.direccion,
          origen_latitud: nuevoOrigen.latitud,
          origen_longitud: nuevoOrigen.longitud,
          origen_alias: nuevoOrigen.alias || null,
          origen_piso: nuevoOrigen.piso || null,
          origen_indicaciones: nuevoOrigen.indicaciones || null,
          destino_direccion: nuevoDestino.direccion,
          destino_latitud: nuevoDestino.latitud,
          destino_longitud: nuevoDestino.longitud,
          destino_alias: nuevoDestino.alias || null,
          destino_piso: nuevoDestino.piso || null,
          destino_indicaciones: nuevoDestino.indicaciones || null,
          tipo_vehiculo: nuevoTipoVehiculo,
          fecha_hora: nuevaFechaHora,
          zona_horaria: nuevaZonaHoraria,
          tarifa_estimada: nuevaTarifa,
          condiciones_tarifa: nuevasCondiciones
        }
      );

      if (!reservaActualizada) {
        throw new AppError({
          status: 409,
          code: 'CONFLICTO',
          title: 'Estado modificado concurrentemente',
          detail: 'La reserva cambió de estado o fue enviada a despacho durante la modificación.'
        });
      }

      // Invalidar caché en Redis (RNF-11)
      await redisClient.del(`cache:reserva:${id}`).catch(() => {});

      // Registrar en Historial (RF-9.12) con valoresAnteriores reales y rolActor del JWT
      await HistoryRepository.registrar({
        reservaId: id,
        tipoEvento: 'RESERVA_MODIFICADA',
        estadoAnterior: reserva.estado,
        estadoNuevo: reservaActualizada.estado,
        actor: user.sub,
        detalles: {
          rolActor: resolveRolActor(user),
          valoresAnteriores,
          cambios: data,
          nuevaTarifa
        }
      });

      // Notificar a M8 (RF-9.8)
      M8Client.notificarEvento(
        {
          tipo_evento: 'RESERVA_MODIFICADA',
          reserva_id: reservaActualizada.id,
          cliente_id: reservaActualizada.clienteId,
          fecha_hora: reservaActualizada.fechaHora,
          zona_horaria: reservaActualizada.zonaHoraria,
          origen_direccion: reservaActualizada.origen.direccion,
          destino_direccion: reservaActualizada.destino.direccion,
          tipo_vehiculo: reservaActualizada.tipoVehiculo,
          tarifa_estimada: reservaActualizada.tarifaEstimada,
          ocurrido_en: new Date().toISOString()
        },
        requestId
      ).catch((err) =>
        logger.warn('Error al emitir notificación M8', {
          reservaId: reservaActualizada.id,
          requestId,
          error: (err as Error).message
        })
      );

      reservasModificacionesCounter.add(1, { tipoVehiculo: reservaActualizada.tipoVehiculo });

      return reservaActualizada;
    } finally {
      await redisClient.releaseLock(lockKey, lockToken);
    }
  }

  /**
   * RF-9.7 Cancelación de reserva (con lectura directa de DB y lock distribuido anti doble cobro en M7)
   */
  public static async cancelarReserva(
    id: string,
    motivo: string,
    user: JwtUserPayload,
    requestId?: string
  ): Promise<ReservaDTO> {
    if (!motivo || motivo.trim().length < 3) {
      throw new AppError({
        status: 400,
        title: 'Motivo inválido',
        detail: 'El motivo de cancelación debe contener al menos 3 caracteres.'
      });
    }

    const lockKey = `lock:reserva:${id}`;
    const lockToken = await redisClient.acquireLock(lockKey, 10);
    if (!lockToken) {
      throw new AppError({
        status: 409,
        code: 'CONFLICTO',
        title: 'Operación concurrente en curso',
        detail: 'La reserva ya está siendo cancelada o procesada por otra solicitud.'
      });
    }

    try {
      // Leer estado vigente directamente de PostgreSQL (evitar stale reads de Redis)
      const reserva = await ReservationRepository.obtenerPorId(id);
      if (!reserva) {
        throw new AppError({
          status: 404,
          title: 'Reserva no encontrada',
          detail: `No existe ninguna reserva con el identificador ${id}`
        });
      }

      const esAdmin = isAuthorizedPrivilegedUser(user);
      if (!esAdmin && user.sub !== reserva.clienteId) {
        throw new AppError({
          status: 403,
          title: 'Acceso no autorizado',
          detail: 'No tiene permisos para cancelar esta reserva'
        });
      }

      if (reserva.estado !== 'PENDIENTE' && reserva.estado !== 'CONFIRMADA') {
        throw new AppError({
          status: 409,
          title: 'Cancelación no permitida',
          detail: `No se puede cancelar una reserva en estado '${reserva.estado}'.`
        });
      }

      if (reserva.solicitudDespachoId) {
        throw new AppError({
          status: 409,
          title: 'Cancelación rechazada',
          detail: 'La reserva ya fue enviada a despacho y no puede ser cancelada directamente.'
        });
      }

      // Calcular minutos restantes hasta la hora programada del viaje (RF-9.7)
      const ahora = new Date();
      const fechaViaje = new Date(reserva.fechaHora);
      const minutosRestantes = Math.floor((fechaViaje.getTime() - ahora.getTime()) / (1000 * 60));
      const esCancelacionTardia = minutosRestantes < config.anticipation.freeCancellationMinutes;

      // Integrar con M7 para evaluar/aplicar cargos de cancelación (protegido por lock distribuido)
      const resultadoFinanciero = await M7Client.procesarCancelacion(
        {
          reserva_id: reserva.id,
          cliente_id: reserva.clienteId,
          tarifa_estimada: reserva.tarifaEstimada || 0,
          cancelacion_tardia: esCancelacionTardia,
          minutos_anticipacion: minutosRestantes,
          tipo_vehiculo: reserva.tipoVehiculo,
          motivo: motivo.trim()
        },
        requestId
      );

      // UPDATE atómico condicional (RNF-08)
      const reservaCancelada = await ReservationRepository.actualizarCondicional(
        id,
        { estadosPermitidos: ['PENDIENTE', 'CONFIRMADA'], sinDespacho: true },
        {
          estado: 'CANCELADA',
          motivo_cancelacion: motivo.trim()
        }
      );

      if (!reservaCancelada) {
        throw new AppError({
          status: 409,
          code: 'CONFLICTO',
          title: 'Cancelación no permitida',
          detail: 'La reserva cambió de estado o fue enviada a despacho durante la cancelación.'
        });
      }

      // Invalidar caché en Redis (RNF-11)
      await redisClient.del(`cache:reserva:${id}`).catch(() => {});

      // Registrar en Historial con rolActor real del JWT
      await HistoryRepository.registrar({
        reservaId: id,
        tipoEvento: 'RESERVA_CANCELADA',
        estadoAnterior: reserva.estado,
        estadoNuevo: 'CANCELADA',
        actor: user.sub,
        detalles: {
          rolActor: resolveRolActor(user),
          motivo: motivo.trim(),
          cancelacionTardia: esCancelacionTardia,
          cargoAplicado: resultadoFinanciero.cargo_aplicado,
          estadoFinanciero: resultadoFinanciero.estado_financiero
        }
      });

      // Notificar a M8
      M8Client.notificarEvento(
        {
          tipo_evento: 'RESERVA_CANCELADA',
          reserva_id: reservaCancelada.id,
          cliente_id: reservaCancelada.clienteId,
          fecha_hora: reservaCancelada.fechaHora,
          zona_horaria: reservaCancelada.zonaHoraria,
          origen_direccion: reservaCancelada.origen.direccion,
          destino_direccion: reservaCancelada.destino.direccion,
          tipo_vehiculo: reservaCancelada.tipoVehiculo,
          tarifa_estimada: reservaCancelada.tarifaEstimada,
          motivo_cancelacion: motivo.trim(),
          ocurrido_en: new Date().toISOString()
        },
        requestId
      ).catch((err) =>
        logger.warn('Error al emitir notificación M8', {
          reservaId: reservaCancelada.id,
          requestId,
          error: (err as Error).message
        })
      );

      reservasCancelacionesCounter.add(1, { cancelacionTardia: String(esCancelacionTardia) });

      return reservaCancelada;
    } finally {
      await redisClient.releaseLock(lockKey, lockToken);
    }
  }

  /**
   * RF-9.12 Consultar Historial
   */
  public static async consultarHistorial(id: string, user: JwtUserPayload): Promise<HistorialEventoDTO[]> {
    await this.obtenerPorId(id, user);
    return HistoryRepository.listarPorReserva(id);
  }

  private static async resolverUbicacion(ubicacion: UbicacionEntrada, requestId?: string): Promise<Direccion> {
    if (typeof ubicacion === 'string') {
      return M4Client.geocodificar(ubicacion, requestId);
    }
    return ubicacion;
  }

  private static coincideUbicacion(guardada: Direccion, entrada: UbicacionEntrada): boolean {
    if (typeof entrada === 'string') {
      return guardada.direccion.trim().toLowerCase() === entrada.trim().toLowerCase();
    }
    return (
      Math.abs(guardada.latitud - entrada.latitud) < 0.0001 &&
      Math.abs(guardada.longitud - entrada.longitud) < 0.0001 &&
      guardada.direccion.trim() === entrada.direccion.trim()
    );
  }

  /**
   * RNF-09: Validar que una clave de idempotencia repetida coincida exactamente en sus datos
   */
  private static validarCoincidenciaIdempotencia(reserva: ReservaDTO, data: CrearReservaDTO): void {
    const coincideCliente = reserva.clienteId === data.clienteId;
    const coincideVehiculo = reserva.tipoVehiculo === data.tipoVehiculo;
    const coincideFecha = new Date(reserva.fechaHora).getTime() === new Date(data.fechaHora).getTime();
    const coincideZona = reserva.zonaHoraria === data.zonaHoraria;
    const coincideOrigen = this.coincideUbicacion(reserva.origen, data.origen);
    const coincideDestino = this.coincideUbicacion(reserva.destino, data.destino);

    if (
      !coincideCliente ||
      !coincideVehiculo ||
      !coincideFecha ||
      !coincideZona ||
      !coincideOrigen ||
      !coincideDestino
    ) {
      throw new AppError({
        status: 409,
        code: 'CONFLICTO_IDEMPOTENCIA',
        title: 'Conflicto de idempotencia',
        detail: 'La clave de idempotencia ya fue utilizada con datos diferentes'
      });
    }
  }
}
