import prisma from '../config/database';
import type {
  UserResponse,
  CreateOrganizationUserDTO,
  UpdateOrganizationUserDTO
} from '../types';
import { AppError } from '../middleware/error.middleware';
import { hashPassword } from '../utils/hashPassword';
import { generateTemporaryPassword } from '../utils/credentialsCrypto';

const ALLOWED_ORG_ROLES = ['ADMINISTRADOR', 'SUPERVISOR', 'CAJERO'] as const;

export class UserService {
  /**
   * Lista usuarios de una organización, opcionalmente filtrados por nombre de rol.
   */
  async getUsers(organizacionId: number, role?: string): Promise<UserResponse[]> {
    if (!organizacionId) {
      throw new AppError('Organización requerida', 400);
    }

    const where: any = { organizacionId };
    if (role && role.trim()) {
      where.rol = { nombre: role.trim().toUpperCase() };
    }

    const usuarios = await prisma.usuario.findMany({
      where,
      select: {
        id: true,
        email: true,
        nombre: true,
        activo: true,
        organizacionId: true,
        rol: {
          select: {
            id: true,
            nombre: true
          }
        }
      },
      orderBy: { nombre: 'asc' }
    });

    return usuarios as UserResponse[];
  }

  async createUser(
    organizacionId: number,
    data: CreateOrganizationUserDTO
  ): Promise<{ user: UserResponse; temporaryPassword?: string }> {
    const email = data.email?.trim().toLowerCase();
    const nombre = data.nombre?.trim();
    const rolNombre = (data.rolNombre || '').trim().toUpperCase();

    if (!email) throw new AppError('El email es requerido', 400);
    if (!nombre) throw new AppError('El nombre es requerido', 400);
    if (!ALLOWED_ORG_ROLES.includes(rolNombre as any)) {
      throw new AppError('Rol inválido. Usa ADMINISTRADOR, SUPERVISOR o CAJERO', 400);
    }

    const existing = await prisma.usuario.findUnique({ where: { email } });
    if (existing) {
      throw new AppError('Ya existe un usuario con ese email', 409);
    }

    const rol = await prisma.rol.findUnique({ where: { nombre: rolNombre } });
    if (!rol) {
      throw new AppError('El rol solicitado no existe en el sistema', 400);
    }

    const providedPassword = data.password?.trim();
    const temporaryPassword = providedPassword || generateTemporaryPassword();
    if (temporaryPassword.length < 8) {
      throw new AppError('La contraseña debe tener al menos 8 caracteres', 400);
    }

    const user = await prisma.usuario.create({
      data: {
        email,
        nombre,
        password: await hashPassword(temporaryPassword),
        rolId: rol.id,
        organizacionId,
        activo: true,
        mustChangePassword: true
      },
      select: {
        id: true,
        email: true,
        nombre: true,
        activo: true,
        organizacionId: true,
        rol: { select: { id: true, nombre: true } }
      }
    });

    return {
      user: user as UserResponse,
      temporaryPassword: providedPassword ? undefined : temporaryPassword
    };
  }

  async updateUser(
    organizacionId: number,
    userId: number,
    data: UpdateOrganizationUserDTO,
    actorId: number
  ): Promise<UserResponse> {
    const user = await prisma.usuario.findFirst({
      where: { id: userId, organizacionId }
    });

    if (!user) {
      throw new AppError('Usuario no encontrado', 404);
    }

    const updateData: any = {};
    if (data.nombre !== undefined) {
      const nombre = data.nombre.trim();
      if (!nombre) throw new AppError('El nombre no puede estar vacío', 400);
      updateData.nombre = nombre;
    }

    if (data.rolNombre !== undefined) {
      const rolNombre = data.rolNombre.trim().toUpperCase();
      if (!ALLOWED_ORG_ROLES.includes(rolNombre as any)) {
        throw new AppError('Rol inválido. Usa ADMINISTRADOR, SUPERVISOR o CAJERO', 400);
      }
      const rol = await prisma.rol.findUnique({ where: { nombre: rolNombre } });
      if (!rol) throw new AppError('El rol solicitado no existe en el sistema', 400);
      updateData.rolId = rol.id;
    }

    if (data.activo !== undefined) {
      if (userId === actorId && data.activo === false) {
        throw new AppError('No puedes desactivar tu propio usuario', 400);
      }
      updateData.activo = data.activo;
    }

    const updated = await prisma.usuario.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        email: true,
        nombre: true,
        activo: true,
        organizacionId: true,
        rol: { select: { id: true, nombre: true } }
      }
    });

    return updated as UserResponse;
  }

  async resetPassword(
    organizacionId: number,
    userId: number
  ): Promise<{ temporaryPassword: string }> {
    const user = await prisma.usuario.findFirst({
      where: { id: userId, organizacionId }
    });

    if (!user) {
      throw new AppError('Usuario no encontrado', 404);
    }

    const temporaryPassword = generateTemporaryPassword();
    await prisma.usuario.update({
      where: { id: userId },
      data: { password: await hashPassword(temporaryPassword), mustChangePassword: true }
    });

    return { temporaryPassword };
  }
}
