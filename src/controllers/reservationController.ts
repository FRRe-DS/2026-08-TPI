import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ReservationService } from '../services/reservationService';
import { AppError } from '../types/problem';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ISO_DATETIME_TZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_PAGE_SIZE = 100;

export const assertValidUuid = (id: string): void => {
  if (!id || !UUID_REGEX.test(id)) {
    throw new AppError({
      status: 400,
      code: 'ID_INVALIDO',
      title: 'Identificador inválido',
      detail: 'El identificador de la reserva debe tener formato UUID válido.'
    });
  }
};

export const DireccionSchema = z.object({
  direccion: z.string().min(1, 'La dirección es obligatoria'),
  latitud: z.number().min(-90, 'Latitud debe estar entre -90 y 90').max(90, 'Latitud debe estar entre -90 y 90'),
  longitud: z.number().min(-180, 'Longitud debe estar entre -180 y 180').max(180, 'Longitud debe estar entre -180 y 180'),
  alias: z.string().nullable().optional(),
  piso: z.string().nullable().optional(),
  indicaciones: z.string().nullable().optional()
});

export const UbicacionEntradaSchema = z.union([
  DireccionSchema,
  z.string().trim().min(2, 'La dirección debe tener al menos 2 caracteres')
]);

const FechaHoraIsoSchema = z
  .string()
  .refine((val) => ISO_DATETIME_TZ_REGEX.test(val) && !isNaN(Date.parse(val)), {
    message: 'La fechaHora debe tener formato ISO 8601 con hora y zona/offset válido (ej: Z o -03:00)'
  });

export const CrearReservaSchema = z.object({
  claveIdempotencia: z.string().min(1, 'La clave de idempotencia es obligatoria'),
  clienteId: z.string().min(1, 'El clienteId es obligatorio'),
  origen: UbicacionEntradaSchema,
  destino: UbicacionEntradaSchema,
  tipoVehiculo: z.enum(['AUTO', 'MOTO'], {
    errorMap: () => ({ message: "El tipo de vehículo debe ser 'AUTO' o 'MOTO'" })
  }),
  fechaHora: FechaHoraIsoSchema,
  zonaHoraria: z.string().min(1, 'La zona horaria es obligatoria')
});

export const ModificarReservaSchema = z
  .object({
    origen: UbicacionEntradaSchema.optional(),
    destino: UbicacionEntradaSchema.optional(),
    tipoVehiculo: z.enum(['AUTO', 'MOTO']).optional(),
    fechaHora: FechaHoraIsoSchema.optional(),
    zonaHoraria: z.string().min(1, 'La zona horaria no puede estar vacía').optional()
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe proporcionar al menos un campo para modificar'
  });

export const CancelarReservaSchema = z.object({
  motivo: z.string().min(3, 'El motivo de cancelación debe tener al menos 3 caracteres')
});

export class ReservationController {
  public static async crear(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Soporta también Idempotency-Key en header si no vino en el body
      const idempotencyHeader = req.header('Idempotency-Key') || req.header('idempotency-key');
      const bodyWithIdempotency = {
        ...req.body,
        claveIdempotencia: req.body?.claveIdempotencia || idempotencyHeader
      };

      const validatedData = CrearReservaSchema.parse(bodyWithIdempotency);
      const user = req.user!;

      const { reserva, esRepeticion } = await ReservationService.crearReserva(
        validatedData,
        user,
        req.id
      );

      const statusCode = esRepeticion ? 200 : 201;
      if (statusCode === 201) {
        res.setHeader('Location', `/reservas/${reserva.id}`);
      }

      const condiciones = {
        confirmacion: 'Inmediata al validar cliente, cobertura y cotización.',
        modificacion: 'Permitida mientras la reserva no esté en despacho ni activada.',
        cancelacion: 'Permitida con motivo obligatorio de al menos 3 caracteres.',
        activacion: 'Se solicitará conductor a M5 al aproximarse la hora del viaje.',
        tarifa: reserva.condicionesTarifa || 'Tarifa sujeta a demoras de tráfico y variaciones climáticas.'
      };

      res.status(statusCode).json({
        mensaje: esRepeticion
          ? 'Reserva existente recuperada exitosamente'
          : 'Reserva creada y confirmada correctamente',
        motivo: reserva.estado === 'PENDIENTE' ? 'Pendiente de confirmación externa' : null,
        reserva,
        condiciones
      });
    } catch (error) {
      next(error);
    }
  }

  public static async listar(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const clienteId = req.query.clienteId as string;
      if (!clienteId || clienteId.trim().length === 0) {
        throw new AppError({
          status: 400,
          code: 'CLIENTE_ID_REQUERIDO',
          title: 'Parámetro requerido faltante',
          detail: 'El parámetro de consulta ?clienteId=... es obligatorio.'
        });
      }

      const hasPage = req.query.page !== undefined;
      const hasSize = req.query.size !== undefined;

      let page = 1;
      let size = 10;

      if (hasPage) {
        const parsedPage = Number(req.query.page);
        if (!Number.isInteger(parsedPage) || parsedPage < 1) {
          throw new AppError({
            status: 400,
            code: 'DATOS_INVALIDOS',
            title: 'Parámetro de paginación inválido',
            detail: 'El parámetro page debe ser un número entero mayor o igual a 1.'
          });
        }
        page = parsedPage;
      }

      if (hasSize) {
        const parsedSize = Number(req.query.size);
        if (!Number.isInteger(parsedSize) || parsedSize < 1 || parsedSize > MAX_PAGE_SIZE) {
          throw new AppError({
            status: 400,
            code: 'DATOS_INVALIDOS',
            title: 'Parámetro de paginación inválido',
            detail: `El parámetro size debe ser un número entero entre 1 y ${MAX_PAGE_SIZE}.`
          });
        }
        size = parsedSize;
      }

      const user = req.user!;
      const reservas = await ReservationService.listarPorCliente(clienteId.trim(), user);

      const total = reservas.length;
      res.setHeader('X-Total-Count', total.toString());

      if (hasPage || hasSize) {
        const totalPages = Math.ceil(total / size) || 1;
        const offset = (page - 1) * size;
        const paginated = reservas.slice(offset, offset + size);

        res.setHeader('X-Page', page.toString());
        res.setHeader('X-Page-Size', size.toString());
        res.setHeader('X-Total-Pages', totalPages.toString());
        res.status(200).json(paginated);
        return;
      }

      res.status(200).json(reservas);
    } catch (error) {
      next(error);
    }
  }

  public static async obtenerPorId(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id;
      assertValidUuid(id);
      const user = req.user!;
      const reserva = await ReservationService.obtenerPorId(id, user);
      res.status(200).json(reserva);
    } catch (error) {
      next(error);
    }
  }

  public static async modificar(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id;
      assertValidUuid(id);
      const validatedData = ModificarReservaSchema.parse(req.body);
      const user = req.user!;

      const reservaActualizada = await ReservationService.modificarReserva(
        id,
        validatedData,
        user,
        req.id
      );
      res.status(200).json(reservaActualizada);
    } catch (error) {
      next(error);
    }
  }

  public static async cancelar(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id;
      assertValidUuid(id);
      const validatedData = CancelarReservaSchema.parse(req.body);
      const user = req.user!;

      const reservaCancelada = await ReservationService.cancelarReserva(
        id,
        validatedData.motivo,
        user,
        req.id
      );
      res.status(200).json(reservaCancelada);
    } catch (error) {
      next(error);
    }
  }

  public static async historial(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const id = req.params.id;
      assertValidUuid(id);
      const user = req.user!;
      const eventos = await ReservationService.consultarHistorial(id, user);
      res.status(200).json(eventos);
    } catch (error) {
      next(error);
    }
  }
}
