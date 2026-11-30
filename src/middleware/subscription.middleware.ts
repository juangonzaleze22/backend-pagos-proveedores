import { Request, Response, NextFunction } from 'express';
import { suscripcionService } from '../services/suscripcion.service';

/**
 * Bloquea operaciones de escritura cuando la organización está vencida.
 * Las lecturas (GET/HEAD/OPTIONS) siguen permitidas.
 */
export const requireActiveSubscription = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return next();
    }

    const organizacionId = req.user?.organizacionId;
    if (!organizacionId || req.user?.rolNombre === 'SUPERADMIN') {
      return next();
    }

    const resumen = await suscripcionService.getAccessForOrganization(organizacionId);
    if (resumen.acceso === 'SOLO_LECTURA') {
      return res.status(403).json({
        success: false,
        code: 'SUBSCRIPTION_READ_ONLY',
        message:
          'La suscripción está vencida. Puedes consultar la información, pero no realizar cambios hasta regularizar el pago.'
      });
    }

    next();
  } catch (error) {
    next(error);
  }
};
