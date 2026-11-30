import crypto from 'crypto';
import { Response } from 'express';
import { env } from '../config/env';

export const AUTH_COOKIE = 'auth_token';
export const CSRF_COOKIE = 'csrf_token';
export const CSRF_HEADER = 'x-csrf-token';

/** Parser de cookies mínimo (evita depender de cookie-parser). */
export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator === -1) continue;

    const name = part.slice(0, separator).trim();
    const rawValue = part.slice(separator + 1).trim();
    if (!name) continue;

    try {
      cookies[name] = decodeURIComponent(rawValue);
    } catch {
      cookies[name] = rawValue;
    }
  }

  return cookies;
}

export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function safeEqualStrings(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  if (bufferA.length !== bufferB.length) return false;
  return crypto.timingSafeEqual(bufferA, bufferB);
}

function baseCookieOptions() {
  return {
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAMESITE,
    domain: env.COOKIE_DOMAIN,
    path: '/',
    maxAge: env.AUTH_COOKIE_MAX_AGE_MS,
  };
}

export function setAuthCookies(res: Response, token: string, csrfToken: string): void {
  res.cookie(AUTH_COOKIE, token, { ...baseCookieOptions(), httpOnly: true });
  // El token CSRF no es httpOnly para permitir lectura en SPAs del mismo sitio.
  res.cookie(CSRF_COOKIE, csrfToken, { ...baseCookieOptions(), httpOnly: false });
}

export function setCsrfCookie(res: Response, csrfToken: string): void {
  res.cookie(CSRF_COOKIE, csrfToken, { ...baseCookieOptions(), httpOnly: false });
}

export function clearAuthCookies(res: Response): void {
  const base = {
    secure: env.COOKIE_SECURE,
    sameSite: env.COOKIE_SAMESITE,
    domain: env.COOKIE_DOMAIN,
    path: '/',
  };
  res.clearCookie(AUTH_COOKIE, { ...base, httpOnly: true });
  res.clearCookie(CSRF_COOKIE, { ...base, httpOnly: false });
}

export function getAuthTokenFromCookies(cookieHeader: string | undefined): string | undefined {
  return parseCookies(cookieHeader)[AUTH_COOKIE];
}
