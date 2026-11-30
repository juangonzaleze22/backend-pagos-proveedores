import prisma from '../config/database';
import { env } from '../config/env';
import { comparePassword, hashPassword } from '../utils/hashPassword';
import { generateToken, verifyMfaChallengeToken } from '../utils/jwt';
import { LoginDTO, AuthResponse } from '../types';
import { AppError } from '../middleware/error.middleware';
import {
  decryptSecret,
  encryptSecret
} from '../utils/credentialsCrypto';
import {
  buildOtpAuthUri,
  consumeRecoveryCode,
  generateRecoveryCodes,
  generateTotpSecret,
  verifyTotp
} from '../utils/totp';
import { suscripcionService } from './suscripcion.service';

const AUTH_USER_INCLUDE = {
  rol: true,
  organizacion: {
    include: {
      suscripcion: true,
      suscripcionPagos: {
        where: { estado: 'PENDIENTE' as const },
        select: { id: true },
        take: 1
      }
    }
  }
};

export class AuthService {
  private async audit(
    accion: string,
    detalle: Record<string, unknown>,
    actorId: number | null,
    organizacionId: number | null,
    ip?: string
  ): Promise<void> {
    try {
      await prisma.plataformaAuditLog.create({
        data: {
          actorId,
          organizacionId,
          accion,
          detalle: detalle as any,
          ip: ip ?? null
        }
      });
    } catch {
      // La auditoría nunca debe romper la operación.
    }
  }

  private mapUser(usuario: any): AuthResponse['user'] {
    const suscripcionResumen = usuario.organizacion
      ? suscripcionService.computeResumenFromData(
          usuario.organizacion.suscripcion,
          usuario.organizacion.suscripcionPagos?.length > 0,
          usuario.organizacion.estado
        )
      : null;

    return {
      id: usuario.id,
      email: usuario.email,
      nombre: usuario.nombre,
      activo: usuario.activo,
      mustChangePassword: usuario.mustChangePassword,
      mfaEnabled: usuario.mfaEnabled,
      organizacionId: usuario.organizacionId,
      organizacion: usuario.organizacion
        ? {
            id: usuario.organizacion.id,
            nombre: usuario.organizacion.nombre,
            estado: usuario.organizacion.estado,
            suscripcion: suscripcionResumen
          }
        : null,
      rol: {
        id: usuario.rol.id,
        nombre: usuario.rol.nombre
      }
    };
  }

  private buildToken(usuario: any): string {
    return generateToken({
      userId: usuario.id,
      email: usuario.email,
      nombre: usuario.nombre,
      rolId: usuario.rolId,
      rolNombre: usuario.rol.nombre,
      organizacionId: usuario.organizacionId
    });
  }

  async login(data: LoginDTO, meta?: { ip?: string }): Promise<AuthResponse> {
    const { email, password } = data;
    const ip = meta?.ip;

    const usuario = await prisma.usuario.findUnique({
      where: { email },
      include: AUTH_USER_INCLUDE
    });

    if (!usuario) {
      await this.audit('LOGIN_FALLIDO', { email, motivo: 'usuario_no_encontrado' }, null, null, ip);
      throw new AppError('Credenciales inválidas', 401);
    }

    if (!usuario.activo) {
      await this.audit(
        'LOGIN_FALLIDO',
        { email, motivo: 'usuario_inactivo' },
        usuario.id,
        usuario.organizacionId,
        ip
      );
      throw new AppError('Usuario inactivo. Contacta a tu administrador.', 403);
    }

    if (usuario.organizacion && usuario.organizacion.estado !== 'ACTIVA') {
      await this.audit(
        'LOGIN_FALLIDO',
        { email, motivo: 'organizacion_suspendida' },
        usuario.id,
        usuario.organizacionId,
        ip
      );
      throw new AppError(
        'La organización se encuentra suspendida. Contacta al administrador de la plataforma.',
        403
      );
    }

    const isValidPassword = await comparePassword(password, usuario.password);
    if (!isValidPassword) {
      await this.audit(
        'LOGIN_FALLIDO',
        { email, motivo: 'password_incorrecta' },
        usuario.id,
        usuario.organizacionId,
        ip
      );
      throw new AppError('Credenciales inválidas', 401);
    }

    // El SUPERADMIN con MFA activo necesita un segundo paso antes de emitir sesión.
    const mfaRequired = usuario.rol.nombre === 'SUPERADMIN' && usuario.mfaEnabled;

    if (mfaRequired) {
      await this.audit(
        'LOGIN_MFA_PENDIENTE',
        { email, rol: usuario.rol.nombre },
        usuario.id,
        usuario.organizacionId,
        ip
      );

      return {
        token: '',
        mfaRequired: true,
        user: this.mapUser(usuario)
      };
    }

    const token = this.buildToken(usuario);

    await this.audit(
      'LOGIN_EXITOSO',
      { email: usuario.email, rol: usuario.rol.nombre },
      usuario.id,
      usuario.organizacionId,
      ip
    );

    return {
      token,
      user: this.mapUser(usuario)
    };
  }

  /** Completa el login del SUPERADMIN verificando TOTP o código de recuperación. */
  async verifySuperadminMfa(
    challengeToken: string,
    code: string,
    meta?: { ip?: string }
  ): Promise<AuthResponse> {
    const ip = meta?.ip;
    const userId = verifyMfaChallengeToken(challengeToken);

    const usuario = await prisma.usuario.findUnique({
      where: { id: userId },
      include: AUTH_USER_INCLUDE
    });

    if (!usuario || !usuario.activo) {
      throw new AppError('Usuario no disponible', 401);
    }
    if (usuario.rol.nombre !== 'SUPERADMIN' || !usuario.mfaEnabled || !usuario.mfaSecret) {
      throw new AppError('La verificación MFA no está disponible para este usuario', 400);
    }

    let valid = false;
    try {
      valid = verifyTotp(decryptSecret(usuario.mfaSecret), code);
    } catch {
      valid = false;
    }

    if (!valid && usuario.mfaRecoveryCodes) {
      const remaining = consumeRecoveryCode(code, usuario.mfaRecoveryCodes);
      if (remaining !== null) {
        valid = true;
        await prisma.usuario.update({
          where: { id: usuario.id },
          data: { mfaRecoveryCodes: remaining }
        });
        await this.audit(
          'MFA_RECUPERACION_USADA',
          { email: usuario.email },
          usuario.id,
          usuario.organizacionId,
          ip
        );
      }
    }

    if (!valid) {
      await this.audit(
        'LOGIN_MFA_FALLIDO',
        { email: usuario.email, motivo: 'codigo_invalido' },
        usuario.id,
        usuario.organizacionId,
        ip
      );
      throw new AppError('Código de verificación inválido', 401);
    }

    const token = this.buildToken(usuario);

    await this.audit(
      'LOGIN_EXITOSO',
      { email: usuario.email, rol: usuario.rol.nombre, mfa: true },
      usuario.id,
      usuario.organizacionId,
      ip
    );

    return {
      token,
      user: this.mapUser(usuario)
    };
  }

  async getMfaStatus(userId: number): Promise<{
    enabled: boolean;
    required: boolean;
    enabledAt: Date | null;
    recoveryCodesRemaining: number;
  }> {
    const usuario = await prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        mfaEnabled: true,
        mfaEnabledAt: true,
        mfaRecoveryCodes: true,
        rol: { select: { nombre: true } }
      }
    });

    if (!usuario) {
      throw new AppError('Usuario no encontrado', 404);
    }

    let recoveryCodesRemaining = 0;
    if (usuario.mfaRecoveryCodes) {
      try {
        const parsed = JSON.parse(usuario.mfaRecoveryCodes);
        recoveryCodesRemaining = Array.isArray(parsed) ? parsed.length : 0;
      } catch {
        recoveryCodesRemaining = 0;
      }
    }

    return {
      enabled: usuario.mfaEnabled,
      required: usuario.rol.nombre === 'SUPERADMIN',
      enabledAt: usuario.mfaEnabledAt,
      recoveryCodesRemaining
    };
  }

  async startMfaSetup(userId: number): Promise<{
    secret: string;
    otpauthUri: string;
    issuer: string;
    account: string;
  }> {
    const usuario = await prisma.usuario.findUnique({ where: { id: userId } });
    if (!usuario) {
      throw new AppError('Usuario no encontrado', 404);
    }

    const rol = await prisma.rol.findUnique({ where: { id: usuario.rolId } });
    if (rol?.nombre !== 'SUPERADMIN') {
      throw new AppError('MFA solo está disponible para SUPERADMIN', 403);
    }
    if (usuario.mfaEnabled) {
      throw new AppError('La verificación en dos pasos ya está activada', 400);
    }

    const secret = generateTotpSecret();
    await prisma.usuario.update({
      where: { id: userId },
      data: { mfaSecret: encryptSecret(secret), mfaEnabled: false }
    });

    const issuer = env.MFA_ISSUER || 'Pagos a Proveedores';

    return {
      secret,
      otpauthUri: buildOtpAuthUri(secret, usuario.email, issuer),
      issuer,
      account: usuario.email
    };
  }

  async enableMfa(userId: number, code: string): Promise<{ recoveryCodes: string[] }> {
    const usuario = await prisma.usuario.findUnique({ where: { id: userId } });
    if (!usuario) {
      throw new AppError('Usuario no encontrado', 404);
    }

    if (usuario.mfaEnabled) {
      throw new AppError('La verificación en dos pasos ya está activada', 400);
    }
    if (!usuario.mfaSecret) {
      throw new AppError('Primero inicia la configuración de MFA', 400);
    }

    const secret = decryptSecret(usuario.mfaSecret);
    if (!verifyTotp(secret, code)) {
      throw new AppError('Código de verificación inválido', 400);
    }

    const { plain, hashedJson } = generateRecoveryCodes();

    await prisma.usuario.update({
      where: { id: userId },
      data: {
        mfaEnabled: true,
        mfaEnabledAt: new Date(),
        mfaRecoveryCodes: hashedJson
      }
    });

    await this.audit('MFA_ACTIVADO', { email: usuario.email }, usuario.id, usuario.organizacionId);

    return { recoveryCodes: plain };
  }

  async disableMfa(userId: number, password: string, code: string): Promise<void> {
    const usuario = await prisma.usuario.findUnique({ where: { id: userId } });
    if (!usuario) {
      throw new AppError('Usuario no encontrado', 404);
    }
    if (!usuario.mfaEnabled || !usuario.mfaSecret) {
      throw new AppError('La verificación en dos pasos no está activada', 400);
    }

    const isValidPassword = await comparePassword(password || '', usuario.password);
    if (!isValidPassword) {
      throw new AppError('Contraseña incorrecta', 400);
    }

    let valid = false;
    try {
      valid = verifyTotp(decryptSecret(usuario.mfaSecret), code);
    } catch {
      valid = false;
    }

    if (!valid && usuario.mfaRecoveryCodes) {
      valid = consumeRecoveryCode(code, usuario.mfaRecoveryCodes) !== null;
    }

    if (!valid) {
      throw new AppError('Código de verificación inválido', 400);
    }

    await prisma.usuario.update({
      where: { id: userId },
      data: {
        mfaEnabled: false,
        mfaSecret: null,
        mfaRecoveryCodes: null,
        mfaEnabledAt: null
      }
    });

    await this.audit('MFA_DESACTIVADO', { email: usuario.email }, usuario.id, usuario.organizacionId);
  }

  async getCurrentUser(userId: number) {
    const usuario = await prisma.usuario.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        nombre: true,
        activo: true,
        mustChangePassword: true,
        mfaEnabled: true,
        organizacionId: true,
        organizacion: {
          select: {
            id: true,
            nombre: true,
            estado: true,
            suscripcion: true,
            suscripcionPagos: {
              where: { estado: 'PENDIENTE' },
              select: { id: true },
              take: 1
            }
          }
        },
        rol: {
          select: {
            id: true,
            nombre: true
          }
        }
      }
    });

    if (!usuario) {
      throw new Error('Usuario no encontrado');
    }

    const suscripcionResumen = usuario.organizacion
      ? suscripcionService.computeResumenFromData(
          (usuario.organizacion as any).suscripcion,
          (usuario.organizacion as any).suscripcionPagos?.length > 0,
          usuario.organizacion.estado
        )
      : null;

    return {
      id: usuario.id,
      email: usuario.email,
      nombre: usuario.nombre,
      activo: usuario.activo,
      mustChangePassword: usuario.mustChangePassword,
      mfaEnabled: usuario.mfaEnabled,
      organizacionId: usuario.organizacionId,
      organizacion: usuario.organizacion
        ? {
            id: usuario.organizacion.id,
            nombre: usuario.organizacion.nombre,
            estado: usuario.organizacion.estado,
            suscripcion: suscripcionResumen
          }
        : null,
      rol: usuario.rol
    };
  }

  async changePassword(
    userId: number,
    currentPassword: string,
    newPassword: string
  ): Promise<void> {
    const usuario = await prisma.usuario.findUnique({ where: { id: userId } });
    if (!usuario) {
      throw new AppError('Usuario no encontrado', 404);
    }

    const current = String(currentPassword ?? '');
    const next = String(newPassword ?? '');

    if (!current || !next) {
      throw new AppError('La contraseña actual y la nueva son requeridas', 400);
    }
    if (next.length < 6) {
      throw new AppError('La nueva contraseña debe tener al menos 6 caracteres', 400);
    }
    if (next === current) {
      throw new AppError('La nueva contraseña debe ser diferente a la actual', 400);
    }

    const isValid = await comparePassword(current, usuario.password);
    if (!isValid) {
      throw new AppError('La contraseña actual es incorrecta', 400);
    }

    await prisma.usuario.update({
      where: { id: userId },
      data: {
        password: await hashPassword(next),
        mustChangePassword: false
      }
    });
  }
}
