import { Request, RequestHandler, Response } from 'express';

interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyGenerator?: (req: Request) => string;
  message?: string;
  /** No cuenta las solicitudes que terminan con estado < 400 (útil para login). */
  skipSuccessfulRequests?: boolean;
}

interface Bucket {
  count: number;
  resetAt: number;
}

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

/**
 * Limitador de tasa en memoria, sin dependencias externas.
 *
 * Nota: al vivir en memoria es por proceso. Si en el futuro se ejecutan varias
 * instancias, sustituir el Map por un store compartido (Redis).
 */
export function rateLimit(options: RateLimitOptions): RequestHandler {
  const { windowMs, max, keyGenerator, message, skipSuccessfulRequests } = options;
  const buckets = new Map<string, Bucket>();

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(windowMs, 60_000));
  // No mantener el proceso vivo solo por el limpiador.
  if (typeof cleanup.unref === 'function') cleanup.unref();

  return (req: Request, res: Response, next) => {
    const key = keyGenerator
      ? keyGenerator(req)
      : clientIp(req);
    const now = Date.now();

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message:
          message || 'Demasiadas solicitudes. Espera un momento e intenta de nuevo.',
      });
      return;
    }

    if (skipSuccessfulRequests) {
      res.on('finish', () => {
        if (res.statusCode < 400) {
          const current = buckets.get(key);
          if (current && current.resetAt > Date.now() && current.count > 0) {
            current.count -= 1;
          }
        }
      });
    }

    next();
  };
}

/** Límite general para la API (por IP). */
export function apiRateLimit(): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    max: 600,
    message: 'Demasiadas solicitudes a la API. Intenta de nuevo en un minuto.',
  });
}

/**
 * Límite de intentos de login por IP + email. Solo cuenta intentos fallidos,
 * de modo que los inicios de sesión exitosos no consumen la cuota.
 */
export function loginRateLimit(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60_000,
    max: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const email =
        typeof req.body?.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : 'sin-email';
      return `login:${clientIp(req)}:${email}`;
    },
    message:
      'Demasiados intentos de inicio de sesión. Espera 15 minutos o contacta al administrador.',
  });
}

/** Límite por IP para evitar password spraying sobre muchas cuentas. */
export function loginIpRateLimit(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60_000,
    max: 40,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `login-ip:${clientIp(req)}`,
    message: 'Demasiados intentos de inicio de sesión desde esta red. Intenta más tarde.',
  });
}

/** Límite para verificación MFA (evita fuerza bruta de códigos de 6 dígitos). */
export function mfaRateLimit(): RequestHandler {
  return rateLimit({
    windowMs: 15 * 60_000,
    max: 10,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `mfa:${clientIp(req)}`,
    message: 'Demasiados intentos de verificación. Espera 15 minutos e inténtalo de nuevo.',
  });
}
