import { Request, RequestHandler, Response } from 'express';
import { env } from '../config/env';

function normalizeIp(ip: string | undefined): string {
  const value = (ip || '').trim();
  return value.startsWith('::ffff:') ? value.slice(7) : value;
}

/**
 * Restringe /superadmin a una lista de IPs (SUPERADMIN_IP_ALLOWLIST).
 * Si la lista está vacía (o contiene "*") no se aplica restricción.
 */
export function superadminIpAllowlist(): RequestHandler {
  const allowlist = env.SUPERADMIN_IP_ALLOWLIST.map(normalizeIp).filter(Boolean);

  return (req: Request, res: Response, next) => {
    if (allowlist.length === 0 || allowlist.includes('*')) {
      return next();
    }

    const ip = normalizeIp(req.ip || req.socket.remoteAddress);
    if (allowlist.includes(ip)) {
      return next();
    }

    console.warn(`⛔ Acceso a /superadmin bloqueado para IP ${ip}`);
    res.status(403).json({
      success: false,
      code: 'IP_NOT_ALLOWED',
      message: 'Acceso restringido.'
    });
  };
}
