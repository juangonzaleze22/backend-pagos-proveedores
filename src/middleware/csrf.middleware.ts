import { Request, RequestHandler, Response } from 'express';
import {
  AUTH_COOKIE,
  CSRF_COOKIE,
  CSRF_HEADER,
  parseCookies,
  safeEqualStrings,
} from '../utils/authCookies';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Protección CSRF por patrón double-submit cookie.
 *
 * Solo actúa cuando la sesión viaja por cookie (los clientes con Bearer están
 * exentos, ya que no son vulnerables a CSRF). El frontend envía el valor en
 * `X-CSRF-Token`; el servidor lo compara con la cookie `csrf_token`.
 */
export function csrfProtection(): RequestHandler {
  return (req: Request, res: Response, next) => {
    const method = req.method.toUpperCase();
    if (SAFE_METHODS.has(method)) return next();

    // Clientes con Authorization explícita no usan cookie de sesión.
    if (req.headers.authorization) return next();

    const path = req.originalUrl.split('?')[0];
    // El flujo de login (incluido el segundo paso MFA) aún no tiene sesión;
    // logout debe poder limpiar la cookie siempre.
    if (path.startsWith('/api/auth/login') || path === '/api/auth/logout') return next();

    const cookies = parseCookies(req.headers.cookie);

    // Sin cookie de sesión no hay nada que proteger aquí (la ruta exigirá auth).
    if (!cookies[AUTH_COOKIE]) return next();

    const headerToken = req.headers[CSRF_HEADER];
    const headerValue = Array.isArray(headerToken) ? headerToken[0] : headerToken;

    if (!safeEqualStrings(headerValue, cookies[CSRF_COOKIE])) {
      return res.status(403).json({
        success: false,
        code: 'CSRF_INVALID',
        message: 'Solicitud no válida. Recarga la página e inténtalo de nuevo.',
      });
    }

    next();
  };
}
