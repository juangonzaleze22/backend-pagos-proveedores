import { Writable } from 'stream';
import prisma from '../config/database';
import { env } from '../config/env';
import { AppError } from '../middleware/error.middleware';
import { hashPassword } from '../utils/hashPassword';
import {
  encryptSecret,
  decryptSecret,
  generateTemporaryPassword
} from '../utils/credentialsCrypto';
import { generateOnboardingPdf } from '../utils/onboardingPdf';
import {
  CreateOrganizacionDTO,
  UpdateOrganizacionDTO,
  OrganizacionResponse,
  OrganizacionDetailResponse,
  OrganizacionMetrics,
  OnboardingCredentials,
  OnboardingUserCredential,
  SuscripcionResumen
} from '../types';
import { brandingService } from './branding.service';
import { suscripcionService } from './suscripcion.service';

interface ListParams {
  page?: number;
  limit?: number;
  search?: string;
  estado?: 'ACTIVA' | 'SUSPENDIDA';
}

function emptyMetrics(): OrganizacionMetrics {
  return {
    usuarios: 0,
    proveedores: 0
  };
}

export class OrganizacionService {
  private loginUrl(): string {
    return (env.APP_LOGIN_URL || 'http://localhost:4200/login').trim();
  }

  private async audit(
    actorId: number | undefined,
    organizacionId: number | null,
    accion: string,
    detalle?: Record<string, unknown>,
    ip?: string
  ): Promise<void> {
    try {
      await prisma.plataformaAuditLog.create({
        data: {
          actorId: actorId ?? null,
          organizacionId,
          accion,
          detalle: detalle ? (detalle as any) : undefined,
          ip: ip ?? null
        }
      });
    } catch {
      // La auditoría nunca debe romper la operación principal.
    }
  }

  private mapOrganization(org: any, resumen: SuscripcionResumen): OrganizacionResponse {
    const counts = org._count || {};
    return {
      id: org.id,
      nombre: org.nombre,
      rif: org.rif,
      emailContacto: org.emailContacto,
      telefono: org.telefono,
      estado: org.estado,
      adminPrincipal: org.adminUsuario
        ? {
            id: org.adminUsuario.id,
            nombre: org.adminUsuario.nombre,
            email: org.adminUsuario.email,
            activo: org.adminUsuario.activo
          }
        : null,
      metrics: {
        usuarios: counts.usuarios ?? 0,
        proveedores: counts.suppliers ?? 0
      },
      suscripcion: resumen,
      createdAt: org.createdAt,
      updatedAt: org.updatedAt
    };
  }

  async listOrganizations(params: ListParams = {}) {
    const page = Math.max(1, params.page || 1);
    const limit = Math.min(100, Math.max(1, params.limit || 20));
    const search = params.search?.trim();

    const where: any = {};
    if (params.estado) where.estado = params.estado;
    if (search) {
      where.OR = [
        { nombre: { contains: search } },
        { rif: { contains: search } },
        { emailContacto: { contains: search } }
      ];
    }

    const [total, organizations] = await Promise.all([
      prisma.organizacion.count({ where }),
      prisma.organizacion.findMany({
        where,
        include: {
          adminUsuario: {
            select: { id: true, nombre: true, email: true, activo: true }
          },
          suscripcion: true,
          suscripcionPagos: {
            where: { estado: 'PENDIENTE' },
            select: { id: true }
          },
          _count: {
            select: {
              usuarios: true,
              suppliers: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit
      })
    ]);

    const data = organizations.map((org: any) => {
      const resumen = suscripcionService.computeResumenFromData(
        org.suscripcion,
        org.suscripcionPagos.length > 0,
        org.estado
      );
      return this.mapOrganization(org, resumen);
    });

    const summary = {
      organizaciones: total,
      usuarios: data.reduce((sum: number, org: any) => sum + org.metrics.usuarios, 0),
      alDia: data.filter((org: any) => org.suscripcion.estadoSemaforo === 'AL_DIA').length,
      porVencer: data.filter((org: any) => org.suscripcion.estadoSemaforo === 'POR_VENCER').length,
      enGracia: data.filter((org: any) => org.suscripcion.estadoSemaforo === 'EN_GRACIA').length,
      vencidas: data.filter((org: any) => org.suscripcion.estadoSemaforo === 'VENCIDA').length,
      pendientesValidacion: data.filter(
        (org: any) => org.suscripcion.estadoSemaforo === 'PENDIENTE_VALIDACION'
      ).length,
      sinConfigurar: data.filter(
        (org: any) => org.suscripcion.estadoSemaforo === 'SIN_CONFIGURAR'
      ).length,
      pagosPendientes: organizations.reduce(
        (sum: number, org: any) => sum + org.suscripcionPagos.length,
        0
      )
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

  async getOrganizationById(id: number): Promise<OrganizacionDetailResponse> {
    const org = await prisma.organizacion.findUnique({
      where: { id },
      include: {
        adminUsuario: {
          select: { id: true, nombre: true, email: true, activo: true }
        },
        branding: true,
        suscripcion: true,
        suscripcionPagos: {
          where: { estado: 'PENDIENTE' },
          select: { id: true }
        },
        _count: {
          select: {
            usuarios: true,
            suppliers: true
          }
        }
      }
    });

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }

    const usuarios = await prisma.usuario.findMany({
      where: { organizacionId: id },
      select: {
        id: true,
        email: true,
        nombre: true,
        activo: true,
        organizacionId: true,
        rol: { select: { id: true, nombre: true } },
        createdAt: true
      },
      orderBy: { createdAt: 'asc' }
    });

    const resumen = suscripcionService.computeResumenFromData(
      org.suscripcion,
      org.suscripcionPagos.length > 0,
      org.estado
    );
    const base = this.mapOrganization(org, resumen);

    return {
      ...base,
      usuarios: usuarios as any,
      branding: org.branding
        ? {
            appName: org.branding.appName,
            companyName: org.branding.companyName,
            primaryColor: org.branding.primaryColor,
            accentColor: org.branding.accentColor,
            logoPath: org.branding.logoPath
          }
        : null
    };
  }

  async createOrganization(
    data: CreateOrganizacionDTO,
    actorId?: number,
    ip?: string
  ): Promise<{ organization: OrganizacionResponse; credentials: OnboardingCredentials }> {
    const nombre = data.nombre?.trim();
    const adminNombre = data.adminNombre?.trim();
    const adminEmail = data.adminEmail?.trim().toLowerCase();

    if (!nombre || nombre.length < 2) {
      throw new AppError('El nombre de la organización es requerido', 400);
    }
    if (!adminNombre) {
      throw new AppError('El nombre del administrador es requerido', 400);
    }
    if (!adminEmail) {
      throw new AppError('El email del administrador es requerido', 400);
    }

    const existingUser = await prisma.usuario.findUnique({ where: { email: adminEmail } });
    if (existingUser) {
      throw new AppError('Ya existe un usuario con ese email', 409);
    }

    const roles = await prisma.rol.findMany({
      where: { nombre: { in: ['ADMINISTRADOR', 'SUPERVISOR', 'CAJERO'] } }
    });
    const roleMap = new Map<string, any>(roles.map((rol: any) => [rol.nombre, rol]));
    const adminRole = roleMap.get('ADMINISTRADOR');
    const supervisorRole = roleMap.get('SUPERVISOR');
    const cajeroRole = roleMap.get('CAJERO');
    if (!adminRole || !supervisorRole || !cajeroRole) {
      throw new AppError(
        'Faltan roles base (ADMINISTRADOR, SUPERVISOR, CAJERO). Ejecuta el seed de la base de datos.',
        500
      );
    }

    const adminPassword = data.adminPassword?.trim() || generateTemporaryPassword();
    const supervisorPassword = generateTemporaryPassword();
    const cajero1Password = generateTemporaryPassword();
    const cajero2Password = generateTemporaryPassword();

    const [adminHash, supervisorHash, cajero1Hash, cajero2Hash] = await Promise.all([
      hashPassword(adminPassword),
      hashPassword(supervisorPassword),
      hashPassword(cajero1Password),
      hashPassword(cajero2Password)
    ]);

    const emailDomain = adminEmail.split('@')[1] || 'example.com';
    const slugBase =
      nombre
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, 24) || 'org';

    const result = await prisma.$transaction(async (tx: any) => {
      const organization = await tx.organizacion.create({
        data: {
          nombre,
          rif: data.rif?.trim() || null,
          emailContacto: data.emailContacto?.trim() || null,
          telefono: data.telefono?.trim() || null,
          estado: 'ACTIVA'
        }
      });

      const uniqueEmail = async (localBase: string): Promise<string> => {
        let candidate = `${localBase}@${emailDomain}`;
        if (await tx.usuario.findUnique({ where: { email: candidate } })) {
          candidate = `${localBase}.org${organization.id}@${emailDomain}`;
        }
        if (await tx.usuario.findUnique({ where: { email: candidate } })) {
          candidate = `${localBase}.${Date.now()}@${emailDomain}`;
        }
        return candidate;
      };

      const supervisorEmail = await uniqueEmail(`supervisor.${slugBase}`);
      const cajero1Email = await uniqueEmail(`cajero1.${slugBase}`);
      const cajero2Email = await uniqueEmail(`cajero2.${slugBase}`);

      await tx.brandingConfig.create({
        data: {
          organizacionId: organization.id,
          appName: nombre,
          companyName: nombre,
          loginTitle: 'Gestión de Pagos',
          loginSubtitle: 'Bienvenido al portal corporativo',
          footerText: `© ${new Date().getFullYear()} Sistema de Gestión de pagos de proveedores. ${nombre}.`
        }
      });

      if (data.suscripcion?.fechaProximoPago) {
        const monto = Number(data.suscripcion.monto ?? 0);
        if (!Number.isFinite(monto) || monto < 0) {
          throw new AppError('El monto de la suscripción es inválido', 400);
        }
        await tx.suscripcion.create({
          data: {
            organizacionId: organization.id,
            monto,
            moneda: data.suscripcion.moneda || 'USD',
            periodicidad: 'MENSUAL',
            fechaInicio: data.suscripcion.fechaInicio
              ? new Date(data.suscripcion.fechaInicio)
              : new Date(),
            fechaProximoPago: new Date(data.suscripcion.fechaProximoPago),
            diasGracia: Number(data.suscripcion.diasGracia ?? 3),
            diasAviso: Number(data.suscripcion.diasAviso ?? 7)
          }
        });
      }

      const admin = await tx.usuario.create({
        data: {
          email: adminEmail,
          password: adminHash,
          nombre: adminNombre,
          rolId: adminRole.id,
          organizacionId: organization.id,
          activo: true,
          mustChangePassword: true
        }
      });

      await tx.usuario.createMany({
        data: [
          {
            email: supervisorEmail,
            password: supervisorHash,
            nombre: 'Supervisor',
            rolId: supervisorRole.id,
            organizacionId: organization.id,
            activo: true,
            mustChangePassword: true
          },
          {
            email: cajero1Email,
            password: cajero1Hash,
            nombre: 'Cajero 1',
            rolId: cajeroRole.id,
            organizacionId: organization.id,
            activo: true,
            mustChangePassword: true
          },
          {
            email: cajero2Email,
            password: cajero2Hash,
            nombre: 'Cajero 2',
            rolId: cajeroRole.id,
            organizacionId: organization.id,
            activo: true,
            mustChangePassword: true
          }
        ]
      });

      const usuarios: OnboardingUserCredential[] = [
        {
          nombre: adminNombre,
          email: adminEmail,
          rolNombre: 'ADMINISTRADOR',
          temporaryPassword: adminPassword
        },
        {
          nombre: 'Supervisor',
          email: supervisorEmail,
          rolNombre: 'SUPERVISOR',
          temporaryPassword: supervisorPassword
        },
        {
          nombre: 'Cajero 1',
          email: cajero1Email,
          rolNombre: 'CAJERO',
          temporaryPassword: cajero1Password
        },
        {
          nombre: 'Cajero 2',
          email: cajero2Email,
          rolNombre: 'CAJERO',
          temporaryPassword: cajero2Password
        }
      ];

      const updated = await tx.organizacion.update({
        where: { id: organization.id },
        data: {
          adminUsuarioId: admin.id,
          adminCredencialesEnc: encryptSecret(adminPassword),
          onboardingCredencialesEnc: encryptSecret(JSON.stringify(usuarios))
        },
        include: {
          adminUsuario: {
            select: { id: true, nombre: true, email: true, activo: true }
          },
          _count: {
            select: {
              usuarios: true,
              suppliers: true
            }
          }
        }
      });

      return { organization: updated, usuarios };
    });

    await this.audit(actorId, result.organization.id, 'ORGANIZACION_CREADA', {
      nombre,
      adminEmail,
      usuariosGenerados: result.usuarios.length
    }, ip);

    const resumen = await suscripcionService.getResumenForOrganization(result.organization.id);

    return {
      organization: this.mapOrganization(result.organization, resumen),
      credentials: {
        organizacionId: result.organization.id,
        organizacionNombre: result.organization.nombre,
        adminNombre,
        adminEmail,
        temporaryPassword: adminPassword,
        loginUrl: this.loginUrl(),
        createdAt: result.organization.createdAt,
        usuarios: result.usuarios
      }
    };
  }

  async updateOrganization(
    id: number,
    data: UpdateOrganizacionDTO,
    actorId?: number,
    ip?: string
  ): Promise<OrganizacionResponse> {
    const existing = await prisma.organizacion.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError('Organización no encontrada', 404);
    }

    const updateData: any = {};
    if (data.nombre !== undefined) {
      const nombre = data.nombre.trim();
      if (!nombre) throw new AppError('El nombre no puede estar vacío', 400);
      updateData.nombre = nombre;
    }
    if (data.rif !== undefined) updateData.rif = data.rif?.trim() || null;
    if (data.emailContacto !== undefined) updateData.emailContacto = data.emailContacto?.trim() || null;
    if (data.telefono !== undefined) updateData.telefono = data.telefono?.trim() || null;
    if (data.estado !== undefined) updateData.estado = data.estado;

    const org = await prisma.organizacion.update({
      where: { id },
      data: updateData,
      include: {
        adminUsuario: {
          select: { id: true, nombre: true, email: true, activo: true }
        },
        suscripcion: true,
        suscripcionPagos: {
          where: { estado: 'PENDIENTE' },
          select: { id: true }
        },
        _count: {
          select: {
            usuarios: true,
            suppliers: true
          }
        }
      }
    });

    await this.audit(actorId, id, 'ORGANIZACION_ACTUALIZADA', {
      campos: Object.keys(updateData)
    }, ip);

    const resumen = suscripcionService.computeResumenFromData(
      org.suscripcion,
      org.suscripcionPagos.length > 0,
      org.estado
    );
    return this.mapOrganization(org, resumen);
  }

  async updateOrganizationStatus(
    id: number,
    estado: 'ACTIVA' | 'SUSPENDIDA',
    actorId?: number,
    ip?: string
  ): Promise<OrganizacionResponse> {
    if (estado !== 'ACTIVA' && estado !== 'SUSPENDIDA') {
      throw new AppError('Estado inválido', 400);
    }

    const org = await this.updateOrganization(id, { estado }, actorId, ip);

    await this.audit(actorId, id, estado === 'SUSPENDIDA' ? 'ORGANIZACION_SUSPENDIDA' : 'ORGANIZACION_ACTIVADA', undefined, ip);
    return org;
  }

  async getOnboardingCredentials(id: number): Promise<OnboardingCredentials> {
    const org = await prisma.organizacion.findUnique({
      where: { id },
      include: {
        adminUsuario: { select: { id: true, nombre: true, email: true, activo: true } }
      }
    });

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }

    let usuarios: OnboardingUserCredential[] = [];
    if (org.onboardingCredencialesEnc) {
      try {
        const parsed = JSON.parse(decryptSecret(org.onboardingCredencialesEnc));
        if (Array.isArray(parsed)) {
          usuarios = parsed as OnboardingUserCredential[];
        }
      } catch {
        // Si el JSON está corrupto, se intenta el fallback del admin.
      }
    }

    if (usuarios.length === 0 && org.adminUsuario && org.adminCredencialesEnc) {
      usuarios = [
        {
          nombre: org.adminUsuario.nombre,
          email: org.adminUsuario.email,
          rolNombre: 'ADMINISTRADOR',
          temporaryPassword: decryptSecret(org.adminCredencialesEnc)
        }
      ];
    }

    if (usuarios.length === 0) {
      throw new AppError('No hay credenciales temporales disponibles para esta organización', 400);
    }

    const adminCred =
      usuarios.find((u) => u.rolNombre === 'ADMINISTRADOR') || usuarios[0];

    return {
      organizacionId: org.id,
      organizacionNombre: org.nombre,
      adminNombre: adminCred.nombre,
      adminEmail: adminCred.email,
      temporaryPassword: adminCred.temporaryPassword,
      loginUrl: this.loginUrl(),
      createdAt: org.createdAt,
      usuarios
    };
  }

  async streamOnboardingPdf(
    id: number,
    stream: Writable,
    actorId?: number,
    ip?: string
  ): Promise<void> {
    const credentials = await this.getOnboardingCredentials(id);
    const platformBranding = await brandingService.getPlatformConfig();

    await generateOnboardingPdf(
      {
        ...credentials,
        branding: {
          companyName: platformBranding.companyName,
          logoPath: platformBranding.logoPath,
          primaryColor: platformBranding.primaryColor,
          accentColor: platformBranding.accentColor
        }
      },
      stream
    );

    await this.audit(actorId, id, 'CREDENCIALES_DESCARGADAS', {
      adminEmail: credentials.adminEmail
    }, ip);
  }

  async resetOrganizationUserPassword(
    organizacionId: number,
    userId: number,
    actorId?: number,
    ip?: string
  ): Promise<{
    user: { id: number; nombre: string; email: string; rolNombre: string };
    temporaryPassword: string;
  }> {
    const user = await prisma.usuario.findFirst({
      where: { id: userId, organizacionId },
      include: { rol: true }
    });

    if (!user) {
      throw new AppError('Usuario no encontrado en esta organización', 404);
    }
    if (user.rol.nombre === 'SUPERADMIN') {
      throw new AppError('No se puede restablecer la clave de un SUPERADMIN', 400);
    }

    const temporaryPassword = generateTemporaryPassword();
    await prisma.usuario.update({
      where: { id: user.id },
      data: { password: await hashPassword(temporaryPassword), activo: true, mustChangePassword: true }
    });

    await this.audit(actorId, organizacionId, 'USUARIO_CLAVE_RESTABLECIDA', {
      userId: user.id,
      email: user.email
    }, ip);

    return {
      user: {
        id: user.id,
        nombre: user.nombre,
        email: user.email,
        rolNombre: user.rol.nombre
      },
      temporaryPassword
    };
  }

  async resetAdminCredentials(
    id: number,
    actorId?: number,
    ip?: string
  ): Promise<OnboardingCredentials> {
    const org = await prisma.organizacion.findUnique({
      where: { id },
      include: { adminUsuario: true }
    });

    if (!org) {
      throw new AppError('Organización no encontrada', 404);
    }
    if (!org.adminUsuario) {
      throw new AppError('La organización no tiene administrador principal', 400);
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);

    let usuarios: OnboardingUserCredential[] = [];
    if (org.onboardingCredencialesEnc) {
      try {
        const parsed = JSON.parse(decryptSecret(org.onboardingCredencialesEnc));
        if (Array.isArray(parsed)) {
          usuarios = parsed as OnboardingUserCredential[];
        }
      } catch {
        // Se regenera la lista abajo.
      }
    }

    if (usuarios.length === 0) {
      usuarios = [
        {
          nombre: org.adminUsuario.nombre,
          email: org.adminUsuario.email,
          rolNombre: 'ADMINISTRADOR',
          temporaryPassword
        }
      ];
    } else {
      const adminIndex = usuarios.findIndex(
        (u) => u.rolNombre === 'ADMINISTRADOR' || u.email === org.adminUsuario!.email
      );
      if (adminIndex >= 0) {
        usuarios[adminIndex] = {
          ...usuarios[adminIndex],
          nombre: org.adminUsuario.nombre,
          email: org.adminUsuario.email,
          temporaryPassword
        };
      } else {
        usuarios.unshift({
          nombre: org.adminUsuario.nombre,
          email: org.adminUsuario.email,
          rolNombre: 'ADMINISTRADOR',
          temporaryPassword
        });
      }
    }

    const encryptedPassword = encryptSecret(temporaryPassword);
    const encryptedOnboarding = encryptSecret(JSON.stringify(usuarios));

    await prisma.$transaction([
      prisma.usuario.update({
        where: { id: org.adminUsuario.id },
        data: { password: passwordHash, activo: true, mustChangePassword: true }
      }),
      prisma.organizacion.update({
        where: { id },
        data: {
          adminCredencialesEnc: encryptedPassword,
          onboardingCredencialesEnc: encryptedOnboarding
        }
      })
    ]);

    await this.audit(actorId, id, 'CREDENCIALES_RESETEADAS', {
      adminEmail: org.adminUsuario.email
    }, ip);

    const adminCred =
      usuarios.find((u) => u.rolNombre === 'ADMINISTRADOR') || usuarios[0];

    return {
      organizacionId: org.id,
      organizacionNombre: org.nombre,
      adminNombre: adminCred.nombre,
      adminEmail: adminCred.email,
      temporaryPassword,
      loginUrl: this.loginUrl(),
      createdAt: new Date(),
      usuarios
    };
  }
}

export const organizacionService = new OrganizacionService();
