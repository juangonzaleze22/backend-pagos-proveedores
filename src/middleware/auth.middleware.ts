import { Request, Response, NextFunction } from 'express';
import { verifyToken, JwtPayload } from '../utils/jwt';
import { getAuthTokenFromCookies } from '../utils/authCookies';
import prisma from '../config/database';

// Extender el tipo Request para incluir el usuario
declare global {
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export const authenticate = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization;
    const headerToken = authHeader
      ? authHeader.startsWith('Bearer ')
        ? authHeader.slice(7)
        : authHeader
      : undefined;

    // Sesión por cookie httpOnly (navegador) o por Bearer (clientes API).
    const token = headerToken || getAuthTokenFromCookies(req.headers.cookie);

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Token de autenticación requerido'
      });
    }

    const decoded = verifyToken(token);

    // Refrescar estado desde la BD: usuarios desactivados u organizaciones suspendidas
    // deben perder acceso de inmediato, sin esperar a que expire el token.
    const usuario = await prisma.usuario.findUnique({
      where: { id: decoded.userId },
      include: { rol: true, organizacion: true }
    });

    if (!usuario || !usuario.activo) {
      return res.status(401).json({
        success: false,
        message: 'Usuario inactivo o no encontrado'
      });
    }

    if (usuario.organizacion && usuario.organizacion.estado !== 'ACTIVA') {
      return res.status(403).json({
        success: false,
        code: 'ORGANIZATION_SUSPENDED',
        message: 'La organización se encuentra suspendida. Contacta al administrador de la plataforma.'
      });
    }

    req.user = {
      userId: usuario.id,
      email: usuario.email,
      nombre: usuario.nombre,
      rolId: usuario.rolId,
      rolNombre: usuario.rol.nombre,
      organizacionId: usuario.organizacionId
    };

    next();
  } catch (error: any) {
    return res.status(401).json({
      success: false,
      message: error.message || 'Token inválido o expirado'
    });
  }
};

// Middleware para verificar roles específicos
export const authorize = (...allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Usuario no autenticado'
      });
    }

    const userRole = req.user.rolNombre;

    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: 'No tienes permisos para realizar esta acción'
      });
    }

    next();
  };
};

/**
 * Bloquea el acceso a rutas operativas cuando el usuario no pertenece a una organización
 * (por ejemplo, un SUPERADMIN de plataforma) o cuando no hay organización en el token.
 */
export const requireOrganization = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Usuario no autenticado' });
  }

  if (req.user.rolNombre === 'SUPERADMIN' || !req.user.organizacionId) {
    return res.status(403).json({
      success: false,
      code: 'ORGANIZATION_REQUIRED',
      message: 'Esta operación requiere una organización activa'
    });
  }

  next();
};

/** Devuelve el id de organización del request ya validado por requireOrganization. */
export const getOrganizationId = (req: Request): number => {
  const organizacionId = req.user?.organizacionId;
  if (!organizacionId) {
    throw new Error('Organización no disponible en el request');
  }
  return organizacionId;
};
