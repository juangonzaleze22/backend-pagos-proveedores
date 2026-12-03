import path from 'path';
import fs from 'fs';
import prisma from '../config/database';
import { env } from '../config/env';
import { AppError } from '../middleware/error.middleware';
import {
  CreateSuscripcionDTO,
  CreateSuscripcionPagoDTO,
  SuscripcionAcceso,
  SuscripcionEstadoSemaforo,
  SuscripcionPagoResponse,
  SuscripcionResumen,
  UpdateSuscripcionDTO
} from '../types';
import {
  getSubscriptionProofFileNames,
  buildSubscriptionProofUrls
} from '../utils/subscriptionProofUrls';

interface Pagination {
  page?: number;
  limit?: number;
}

function startOfDay(value: Date): Date {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
}

function daysBetween(target: Date, base: Date): number {
  return Math.round((startOfDay(target).getTime() - startOfDay(base).getTime()) / 86400000);
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setMonth(result.getMonth() + months);
  return result;
}

export class SuscripcionService {
  computeResumenFromData(
    suscripcion: any | null,
    hasPendingPayment: boolean,
    organizacionEstado: 'ACTIVA' | 'SUSPENDIDA' = 'ACTIVA'
  ): SuscripcionResumen {
    return this.computeResumen(suscripcion, hasPendingPayment, organizacionEstado);
  }

  private computeResumen(
    suscripcion: any | null,
    hasPendingPayment: boolean,
    organizacionEstado: 'ACTIVA' | 'SUSPENDIDA' = 'ACTIVA'
  ): SuscripcionResumen {
    if (!suscripcion) {
      return {
        id: null,
        monto: 0,
        moneda: 'USD',
        fechaInicio: null,
        fechaProximoPago: null,
        diasGracia: 0,
        diasAviso: 7,
        estadoSemaforo: 'SIN_CONFIGURAR',
        acceso: 'COMPLETO',
        diasParaVencimiento: null,
        pagoPendiente: hasPendingPayment
      };
    }

    const monto = Number(suscripcion.monto);
    const due = new Date(suscripcion.fechaProximoPago);
    const days = daysBetween(due, new Date());
    const diasGracia = Number(suscripcion.diasGracia ?? 0);
    const diasAviso = Number(suscripcion.diasAviso ?? 7);

    let estadoSemaforo: SuscripcionEstadoSemaforo;
    let acceso: SuscripcionAcceso = 'COMPLETO';

    if (organizacionEstado === 'SUSPENDIDA') {
      estadoSemaforo = 'ADMIN_SUSPENDIDA';
      acceso = 'SOLO_LECTURA';
    } else if (monto <= 0) {
      estadoSemaforo = 'AL_DIA';
    } else if (hasPendingPayment) {
      estadoSemaforo = 'PENDIENTE_VALIDACION';
    } else if (days > diasAviso) {
      estadoSemaforo = 'AL_DIA';
    } else if (days >= 0) {
      estadoSemaforo = 'POR_VENCER';
    } else if (days >= -diasGracia) {
      estadoSemaforo = 'EN_GRACIA';
    } else {
      estadoSemaforo = 'VENCIDA';
      acceso = 'SOLO_LECTURA';
    }

    return {
      id: suscripcion.id,
      monto,
      moneda: suscripcion.moneda || 'USD',
      fechaInicio: suscripcion.fechaInicio,
      fechaProximoPago: suscripcion.fechaProximoPago,
      diasGracia,
      diasAviso,
      estadoSemaforo,
      acceso,
      diasParaVencimiento: days,
      pagoPendiente: hasPendingPayment
    };
  }

  async getResumenForOrganization(organizacionId: number): Promise<SuscripcionResumen> {
    const org = await prisma.organizacion.findUnique({
      where: { id: organizacionId },
      include: {
        suscripcion: true,
        suscripcionPagos: {
          where: { estado: 'PENDIENTE' },
          select: { id: true },
          take: 1
        }
      }
    });

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }

    return this.computeResumen(org.suscripcion, org.suscripcionPagos.length > 0, org.estado);
  }

  async getAccessForOrganization(organizacionId: number): Promise<SuscripcionResumen> {
    return this.getResumenForOrganization(organizacionId);
  }

  private mapPayment(payment: any): SuscripcionPagoResponse {
    const fileNames = getSubscriptionProofFileNames(payment);
    return {
      id: payment.id,
      organizacionId: payment.organizacionId,
      organizacionNombre: payment.organizacion?.nombre,
      monto: Number(payment.monto),
      moneda: payment.moneda || 'USD',
      tasaCambio: payment.tasaCambio != null ? Number(payment.tasaCambio) : null,
      montoBs: payment.montoBs != null ? Number(payment.montoBs) : null,
      fechaPago: payment.fechaPago,
      metodo: payment.metodo,
      metodoPagoId: payment.metodoPagoId ?? null,
      referencia: payment.referencia ?? null,
      nota: payment.nota ?? null,
      comprobantes: buildSubscriptionProofUrls(payment.id, fileNames),
      estado: payment.estado,
      periodoDesde: payment.periodoDesde ?? null,
      periodoHasta: payment.periodoHasta ?? null,
      revisadoPor: payment.revisadoPor ?? null,
      revisadoPorUser: payment.revisadoPorUser || null,
      revisadoAt: payment.revisadoAt ?? null,
      motivoRechazo: payment.motivoRechazo ?? null,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt
    };
  }

  async getOrganizationSubscription(
    organizacionId: number,
    params: Pagination = {}
  ): Promise<{
    resumen: SuscripcionResumen;
    suscripcion: any | null;
    metodosPago: any[];
    tasaCambioBs: number | null;
    pagos: SuscripcionPagoResponse[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));

    const org = await prisma.organizacion.findUnique({
      where: { id: organizacionId },
      include: {
        suscripcion: true,
        suscripcionPagos: {
          where: { estado: 'PENDIENTE' },
          select: { id: true },
          take: 1
        }
      }
    });

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }

    const [pagos, total, metodosPago, settings] = await Promise.all([
      prisma.suscripcionPago.findMany({
        where: { organizacionId },
        include: {
          revisadoPorUser: { select: { id: true, nombre: true, email: true } },
          organizacion: { select: { nombre: true } }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.suscripcionPago.count({ where: { organizacionId } }),
      prisma.platformPaymentMethod.findMany({
        where: { activo: true },
        orderBy: { id: 'asc' }
      }),
      prisma.platformSettings.findFirst({ orderBy: { id: 'asc' } })
    ]);

    return {
      resumen: this.computeResumen(org.suscripcion, org.suscripcionPagos.length > 0, org.estado),
      suscripcion: org.suscripcion
        ? {
            ...org.suscripcion,
            monto: Number(org.suscripcion.monto)
          }
        : null,
      metodosPago,
      tasaCambioBs: settings?.tasaCambioBs != null ? Number(settings.tasaCambioBs) : null,
      pagos: pagos.map((pago: any) => this.mapPayment(pago)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  async upsertSubscription(
    organizacionId: number,
    data: UpdateSuscripcionDTO & { fechaInicio?: Date | string; periodicidad?: 'MENSUAL' },
    actorId?: number
  ): Promise<SuscripcionResumen> {
    const org = await prisma.organizacion.findUnique({ where: { id: organizacionId } });
    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }

    if (data.monto !== undefined && (Number(data.monto) < 0 || !Number.isFinite(Number(data.monto)))) {
      throw new AppError('El monto de la suscripción es inválido', 400);
    }
    if (data.diasGracia !== undefined && Number(data.diasGracia) < 0) {
      throw new AppError('Los días de gracia no pueden ser negativos', 400);
    }
    if (data.diasAviso !== undefined && Number(data.diasAviso) < 0) {
      throw new AppError('Los días de aviso no pueden ser negativos', 400);
    }

    const existing = await prisma.suscripcion.findUnique({ where: { organizacionId } });

    if (existing) {
      const updateData: any = {};
      if (data.monto !== undefined) updateData.monto = Number(data.monto);
      if (data.moneda !== undefined) updateData.moneda = data.moneda;
      if (data.fechaProximoPago !== undefined) updateData.fechaProximoPago = new Date(data.fechaProximoPago);
      if (data.diasGracia !== undefined) updateData.diasGracia = Number(data.diasGracia);
      if (data.diasAviso !== undefined) updateData.diasAviso = Number(data.diasAviso);

      await prisma.suscripcion.update({ where: { id: existing.id }, data: updateData });
    } else {
      if (data.fechaProximoPago === undefined) {
        throw new AppError('La fecha del próximo pago es requerida', 400);
      }
      await prisma.suscripcion.create({
        data: {
          organizacionId,
          monto: Number(data.monto ?? 0),
          moneda: data.moneda || 'USD',
          periodicidad: 'MENSUAL',
          fechaInicio: data.fechaInicio ? new Date(data.fechaInicio) : new Date(),
          fechaProximoPago: new Date(data.fechaProximoPago),
          diasGracia: Number(data.diasGracia ?? 3),
          diasAviso: Number(data.diasAviso ?? 7)
        }
      });
    }

    await this.audit(actorId, organizacionId, 'SUSCRIPCION_CONFIGURADA', {
      campos: Object.keys(data)
    });

    return this.getResumenForOrganization(organizacionId);
  }

  async replacePlatformPaymentMethods(methods: any[], actorId?: number): Promise<any[]> {
    if (!Array.isArray(methods)) {
      throw new AppError('Los métodos de pago deben ser un arreglo', 400);
    }
    if (methods.length > 10) {
      throw new AppError('Puedes configurar hasta 10 métodos de pago', 400);
    }

    const validTypes = ['ZELLE', 'TRANSFER', 'PAGO_MOVIL', 'CASH', 'OTRO'];
    const clean = methods.map((method) => {
      const tipo = String(method.tipo || '').toUpperCase();
      if (!validTypes.includes(tipo)) {
        throw new AppError('Tipo de método de pago inválido', 400);
      }
      return {
        tipo,
        banco: method.banco?.toString().trim() || null,
        cuenta: method.cuenta?.toString().trim() || null,
        titular: method.titular?.toString().trim() || null,
        cedula: method.cedula?.toString().trim() || null,
        telefono: method.telefono?.toString().trim() || null,
        email: method.email?.toString().trim() || null,
        instrucciones: method.instrucciones?.toString().trim() || null,
        activo: method.activo !== false
      };
    });

    await prisma.$transaction(async (tx: any) => {
      await tx.platformPaymentMethod.deleteMany({});
      if (clean.length > 0) {
        await tx.platformPaymentMethod.createMany({ data: clean });
      }
    });

    await this.audit(actorId, null, 'PLATAFORMA_METODOS_PAGO_ACTUALIZADOS', {
      cantidad: clean.length
    });

    return prisma.platformPaymentMethod.findMany({ orderBy: { id: 'asc' } });
  }

  async getPlatformPaymentMethods(): Promise<any[]> {
    return prisma.platformPaymentMethod.findMany({ orderBy: { id: 'asc' } });
  }

  private serializePlatformSettings(settings: any) {
    return {
      tasaCambioBs: settings.tasaCambioBs != null ? Number(settings.tasaCambioBs) : null,
      planMonto: Number(settings.planMonto ?? 0),
      planMoneda: settings.planMoneda ?? 'USD',
      planDiasGracia: Number(settings.planDiasGracia ?? 3),
      planDiasAviso: Number(settings.planDiasAviso ?? 7)
    };
  }

  async getPlatformSettings(): Promise<{
    tasaCambioBs: number | null;
    planMonto: number;
    planMoneda: string;
    planDiasGracia: number;
    planDiasAviso: number;
  }> {
    let settings = await prisma.platformSettings.findFirst({ orderBy: { id: 'asc' } });
    if (!settings) {
      settings = await prisma.platformSettings.create({ data: {} });
    }
    return this.serializePlatformSettings(settings);
  }

  async updatePlatformSettings(
    data: {
      tasaCambioBs?: number | null;
      planMonto?: number;
      planMoneda?: string;
      planDiasGracia?: number;
      planDiasAviso?: number;
    },
    actorId?: number
  ): Promise<{
    tasaCambioBs: number | null;
    planMonto: number;
    planMoneda: string;
    planDiasGracia: number;
    planDiasAviso: number;
  }> {
    let settings = await prisma.platformSettings.findFirst({ orderBy: { id: 'asc' } });
    if (!settings) {
      settings = await prisma.platformSettings.create({ data: {} });
    }

    const updateData: any = { updatedBy: actorId ?? null };

    if (data.tasaCambioBs !== undefined) {
      if (data.tasaCambioBs === null) {
        updateData.tasaCambioBs = null;
      } else {
        const value = Number(data.tasaCambioBs);
        if (!Number.isFinite(value) || value <= 0) {
          throw new AppError('La tasa de cambio debe ser mayor a 0', 400);
        }
        updateData.tasaCambioBs = value;
      }
    }

    if (data.planMonto !== undefined) {
      const value = Number(data.planMonto);
      if (!Number.isFinite(value) || value < 0) {
        throw new AppError('El monto del plan debe ser mayor o igual a 0', 400);
      }
      updateData.planMonto = value;
    }

    if (data.planMoneda !== undefined) {
      updateData.planMoneda = String(data.planMoneda || 'USD').toUpperCase().slice(0, 3);
    }

    if (data.planDiasGracia !== undefined) {
      const value = Number(data.planDiasGracia);
      if (!Number.isFinite(value) || value < 0) {
        throw new AppError('Los días de gracia deben ser mayor o igual a 0', 400);
      }
      updateData.planDiasGracia = Math.trunc(value);
    }

    if (data.planDiasAviso !== undefined) {
      const value = Number(data.planDiasAviso);
      if (!Number.isFinite(value) || value < 0) {
        throw new AppError('Los días de aviso deben ser mayor o igual a 0', 400);
      }
      updateData.planDiasAviso = Math.trunc(value);
    }

    const updated = await prisma.platformSettings.update({
      where: { id: settings.id },
      data: updateData
    });

    await this.audit(actorId, null, 'PLATAFORMA_CONFIGURACION_ACTUALIZADA', {
      campos: Object.keys(data).filter((key) => (data as any)[key] !== undefined)
    });

    return this.serializePlatformSettings(updated);
  }

  async createPayment(
    organizacionId: number,
    userId: number,
    data: CreateSuscripcionPagoDTO,
    fileNames: string[] = []
  ): Promise<{ payment: SuscripcionPagoResponse; resumen: SuscripcionResumen }> {
    const [org, methods, settings] = await Promise.all([
      prisma.organizacion.findUnique({
        where: { id: organizacionId },
        include: { suscripcion: true }
      }),
      prisma.platformPaymentMethod.findMany({ where: { activo: true } }),
      prisma.platformSettings.findFirst({ orderBy: { id: 'asc' } })
    ]);

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }
    if (!org.suscripcion) {
      throw new AppError('La organización no tiene una suscripción configurada', 400);
    }
    if (!methods.length) {
      throw new AppError('La plataforma no ha configurado métodos de pago.', 400);
    }

    const metodoPagoId = Number(data.metodoPagoId);
    const metodoPago = methods.find((m: any) => m.id === metodoPagoId);
    if (!metodoPago) {
      throw new AppError('Selecciona un método de pago válido', 400);
    }

    const monto = Number(org.suscripcion.monto);
    if (!(monto > 0)) {
      throw new AppError('El monto de la suscripción no está configurado correctamente', 400);
    }

    const tasaCambio = settings?.tasaCambioBs != null ? Number(settings.tasaCambioBs) : null;
    const montoBs = tasaCambio ? Number((monto * tasaCambio).toFixed(2)) : null;

    const pending = await prisma.suscripcionPago.findFirst({
      where: { organizacionId, estado: 'PENDIENTE' }
    });
    if (pending) {
      throw new AppError('Ya existe un comprobante pendiente de validación', 409);
    }

    const payment = await prisma.suscripcionPago.create({
      data: {
        organizacionId,
        suscripcionId: org.suscripcion.id,
        monto,
        moneda: org.suscripcion.moneda || 'USD',
        tasaCambio,
        montoBs,
        fechaPago: new Date(data.fechaPago),
        metodo: metodoPago.tipo,
        metodoPagoId: metodoPago.id,
        referencia: data.referencia?.trim() || null,
        nota: data.nota?.trim() || null,
        comprobantes: fileNames.length > 0 ? (fileNames as any) : undefined,
        estado: 'PENDIENTE',
        periodoDesde: org.suscripcion.fechaProximoPago
      },
      include: {
        organizacion: { select: { nombre: true } },
        revisadoPorUser: { select: { id: true, nombre: true, email: true } }
      }
    });

    await this.audit(userId, organizacionId, 'SUSCRIPCION_COMPROBANTE_SUBIDO', {
      pagoId: payment.id,
      monto: Number(payment.monto)
    });

    return {
      payment: this.mapPayment(payment),
      resumen: await this.getResumenForOrganization(organizacionId)
    };
  }

  async listOrganizationPayments(
    organizacionId: number,
    params: Pagination = {}
  ): Promise<{ data: SuscripcionPagoResponse[]; pagination: any }> {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const where = { organizacionId };

    const [pagos, total] = await Promise.all([
      prisma.suscripcionPago.findMany({
        where,
        include: {
          organizacion: { select: { nombre: true } },
          revisadoPorUser: { select: { id: true, nombre: true, email: true } }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.suscripcionPago.count({ where })
    ]);

    return {
      data: pagos.map((pago: any) => this.mapPayment(pago)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  async getProofFile(
    paymentId: number,
    filename: string,
    expectedOrganizacionId?: number
  ): Promise<string> {
    const payment = await prisma.suscripcionPago.findUnique({
      where: { id: paymentId },
      select: { id: true, organizacionId: true, comprobantes: true }
    });

    if (!payment) {
      throw new AppError('Pago de suscripción no encontrado', 404);
    }
    if (expectedOrganizacionId && payment.organizacionId !== expectedOrganizacionId) {
      throw new AppError('Comprobante no encontrado', 404);
    }

    const names = getSubscriptionProofFileNames(payment);
    if (!names.includes(filename)) {
      throw new AppError('Comprobante no encontrado', 404);
    }

    const primaryPath = path.resolve(
      env.UPLOAD_PATH,
      `org-${payment.organizacionId}`,
      'subscription',
      filename
    );
    if (fs.existsSync(primaryPath)) return primaryPath;

    const legacyPath = path.resolve(env.UPLOAD_PATH, 'subscription', filename);
    if (fs.existsSync(legacyPath)) return legacyPath;

    throw new AppError('Archivo de comprobante no encontrado', 404);
  }

  async listSuperadminSubscriptions(params: {
    page?: number;
    limit?: number;
    search?: string;
    estado?: SuscripcionEstadoSemaforo | '';
  }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const search = params.search?.trim();

    const where: any = {};
    if (search) {
      where.OR = [
        { nombre: { contains: search } },
        { rif: { contains: search } },
        { emailContacto: { contains: search } }
      ];
    }

    const organizations = await prisma.organizacion.findMany({
      where,
      include: {
        adminUsuario: { select: { id: true, nombre: true, email: true, activo: true } },
        suscripcion: true,
        suscripcionPagos: {
          where: { estado: 'PENDIENTE' },
          select: { id: true }
        },
        _count: { select: { usuarios: true, suppliers: true } }
      },
      orderBy: { createdAt: 'desc' }
    });

    const mapped = organizations.map((org: any) => {
      const resumen = this.computeResumen(
        org.suscripcion,
        org.suscripcionPagos.length > 0,
        org.estado
      );
      return {
        id: org.id,
        nombre: org.nombre,
        rif: org.rif,
        estado: org.estado,
        adminPrincipal: org.adminUsuario,
        metrics: {
          usuarios: org._count.usuarios,
          proveedores: org._count.suppliers
        },
        suscripcion: resumen,
        pagosPendientes: org.suscripcionPagos.length,
        createdAt: org.createdAt,
        updatedAt: org.updatedAt
      };
    });

    const filtered = params.estado
      ? mapped.filter((item: any) => item.suscripcion.estadoSemaforo === params.estado)
      : mapped;

    const total = filtered.length;
    const data = filtered.slice((page - 1) * limit, page * limit);

    const summary = {
      total: mapped.length,
      activas: mapped.filter((o: any) => o.estado === 'ACTIVA').length,
      suspendidas: mapped.filter((o: any) => o.estado === 'SUSPENDIDA').length,
      usuarios: mapped.reduce((sum: number, o: any) => sum + o.metrics.usuarios, 0),
      proveedores: mapped.reduce((sum: number, o: any) => sum + o.metrics.proveedores, 0),
      alDia: mapped.filter((o: any) => o.suscripcion.estadoSemaforo === 'AL_DIA').length,
      porVencer: mapped.filter((o: any) => o.suscripcion.estadoSemaforo === 'POR_VENCER').length,
      enGracia: mapped.filter((o: any) => o.suscripcion.estadoSemaforo === 'EN_GRACIA').length,
      vencidas: mapped.filter((o: any) => o.suscripcion.estadoSemaforo === 'VENCIDA').length,
      pendientesValidacion: mapped.filter(
        (o: any) => o.suscripcion.estadoSemaforo === 'PENDIENTE_VALIDACION'
      ).length,
      sinConfigurar: mapped.filter((o: any) => o.suscripcion.estadoSemaforo === 'SIN_CONFIGURAR').length,
      pagosPendientes: mapped.reduce((sum: number, o: any) => sum + o.pagosPendientes, 0)
    };

    return {
      data,
      summary,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  async listSuperadminPayments(params: { page?: number; limit?: number; estado?: string; search?: string }) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const where: any = {};

    if (params.estado && ['PENDIENTE', 'APROBADO', 'RECHAZADO'].includes(params.estado)) {
      where.estado = params.estado;
    }
    if (params.search?.trim()) {
      const search = params.search.trim();
      where.OR = [
        { referencia: { contains: search } },
        { organizacion: { nombre: { contains: search } } }
      ];
    }

    const [pagos, total] = await Promise.all([
      prisma.suscripcionPago.findMany({
        where,
        include: {
          organizacion: { select: { nombre: true } },
          revisadoPorUser: { select: { id: true, nombre: true, email: true } }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      }),
      prisma.suscripcionPago.count({ where })
    ]);

    const summary = {
      pendientes: await prisma.suscripcionPago.count({ where: { estado: 'PENDIENTE' } }),
      aprobados: await prisma.suscripcionPago.count({ where: { estado: 'APROBADO' } }),
      rechazados: await prisma.suscripcionPago.count({ where: { estado: 'RECHAZADO' } })
    };

    return {
      data: pagos.map((pago: any) => this.mapPayment(pago)),
      summary,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1
      }
    };
  }

  async approvePayment(paymentId: number, actorId: number) {
    const payment = await prisma.suscripcionPago.findUnique({
      where: { id: paymentId },
      include: { suscripcion: true, organizacion: { select: { nombre: true } } }
    });

    if (!payment) throw new AppError('Pago de suscripción no encontrado', 404);
    if (payment.estado !== 'PENDIENTE') {
      throw new AppError('Este pago ya fue revisado', 400);
    }
    if (!payment.suscripcion) {
      throw new AppError('La suscripción no existe', 400);
    }

    const base = new Date(
      Math.max(
        new Date(payment.suscripcion.fechaProximoPago).getTime(),
        new Date(payment.fechaPago).getTime()
      )
    );
    const newDueDate = addMonths(base, 1);

    const updated = await prisma.$transaction(async (tx: any) => {
      const reviewed = await tx.suscripcionPago.update({
        where: { id: paymentId },
        data: {
          estado: 'APROBADO',
          revisadoPor: actorId,
          revisadoAt: new Date(),
          motivoRechazo: null,
          periodoDesde: payment.suscripcion!.fechaProximoPago,
          periodoHasta: newDueDate
        },
        include: {
          organizacion: { select: { nombre: true } },
          revisadoPorUser: { select: { id: true, nombre: true, email: true } }
        }
      });

      await tx.suscripcion.update({
        where: { id: payment.suscripcionId },
        data: { fechaProximoPago: newDueDate }
      });

      return reviewed;
    });

    await this.audit(actorId, payment.organizacionId, 'SUSCRIPCION_PAGO_APROBADO', {
      pagoId: payment.id,
      nuevaFechaProximoPago: newDueDate
    });

    return {
      payment: this.mapPayment(updated),
      resumen: await this.getResumenForOrganization(payment.organizacionId)
    };
  }

  async rejectPayment(paymentId: number, actorId: number, motivo: string) {
    if (!motivo?.trim()) {
      throw new AppError('El motivo de rechazo es requerido', 400);
    }

    const payment = await prisma.suscripcionPago.findUnique({ where: { id: paymentId } });
    if (!payment) throw new AppError('Pago de suscripción no encontrado', 404);
    if (payment.estado !== 'PENDIENTE') {
      throw new AppError('Este pago ya fue revisado', 400);
    }

    const updated = await prisma.suscripcionPago.update({
      where: { id: paymentId },
      data: {
        estado: 'RECHAZADO',
        revisadoPor: actorId,
        revisadoAt: new Date(),
        motivoRechazo: motivo.trim()
      },
      include: {
        organizacion: { select: { nombre: true } },
        revisadoPorUser: { select: { id: true, nombre: true, email: true } }
      }
    });

    await this.audit(actorId, payment.organizacionId, 'SUSCRIPCION_PAGO_RECHAZADO', {
      pagoId: payment.id,
      motivo: motivo.trim()
    });

    return {
      payment: this.mapPayment(updated),
      resumen: await this.getResumenForOrganization(payment.organizacionId)
    };
  }

  private async audit(
    actorId: number | undefined,
    organizacionId: number | null,
    accion: string,
    detalle?: Record<string, unknown>
  ): Promise<void> {
    try {
      await prisma.plataformaAuditLog.create({
        data: {
          actorId: actorId ?? null,
          organizacionId,
          accion,
          detalle: detalle ? (detalle as any) : undefined
        }
      });
    } catch {
      // La auditoría no debe romper la operación.
    }
  }
}

export const suscripcionService = new SuscripcionService();
