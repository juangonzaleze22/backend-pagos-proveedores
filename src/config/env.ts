import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';

// Dos orígenes posibles de variables:
// 1) Archivo .env en disco → dotenv lo carga en process.env.
// 2) Panel del hosting (Hostinger, etc.) → el proceso ya recibe process.env al iniciar.
// Si no hay archivo .env pero el panel tiene las variables, la app las usa igual ("variables del sistema").

// Cargar .env: primero desde la raíz del proyecto (carpeta que contiene /dist), luego desde process.cwd()
const projectRoot = path.resolve(__dirname, '..', '..');
const envPaths = [
  path.join(projectRoot, '.env'),
  path.join(process.cwd(), '.env'),
];
let loaded = false;
for (const envPath of envPaths) {
  if (fs.existsSync(envPath)) {
    const result = dotenv.config({ path: envPath });
    if (!result.error) {
      loaded = true;
      if (process.env.NODE_ENV === 'development') {
        console.log(`✅ .env cargado desde ${envPath}`);
      }
      break;
    }
  }
}
if (!loaded && process.env.NODE_ENV !== 'test') {
  const hasDb = !!process.env.DATABASE_URL;
  const hasJwt = !!process.env.JWT_SECRET;
  if (hasDb && hasJwt) {
    console.log('ℹ️ Sin archivo .env; usando variables del panel/sistema (correcto en Hostinger).');
  } else {
    console.warn(
      `⚠️ No hay archivo .env y el proceso no recibe todas las variables: DATABASE_URL=${hasDb ? 'sí' : 'NO'}, JWT_SECRET=${hasJwt ? 'sí' : 'NO'}. ` +
        'En Hostinger revisa que las variables estén guardadas y que la app se inicie después de configurarlas.'
    );
  }
}

interface EnvConfig {
  PORT: number;
  NODE_ENV: string;
  DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  FILE_TOKEN_SECRET?: string; // secreto independiente para enlaces firmados de archivos
  CORS_ORIGINS: string[]; // lista blanca de orígenes permitidos
  TRUST_PROXY: string; // configuración de proxy para obtener la IP real
  SUPERADMIN_IP_ALLOWLIST: string[]; // IPs autorizadas para /superadmin (vacío = sin restricción)
  COOKIE_SECURE: boolean;
  COOKIE_SAMESITE: 'lax' | 'strict' | 'none';
  COOKIE_DOMAIN?: string;
  AUTH_COOKIE_MAX_AGE_MS: number;
  MFA_ISSUER?: string;
  MAX_FILE_SIZE: number;
  UPLOAD_PATH: string;
  API_BASE_URL?: string; // URL base de la API (ej: http://localhost:3000)
  APP_LOGIN_URL?: string; // URL pública de acceso usada en el PDF de onboarding
  CREDENTIALS_ENCRYPTION_KEY?: string; // clave base64 de 32 bytes para cifrar credenciales temporales
}

const WEAK_SECRET_PATTERNS: RegExp[] = [
  /default-secret/i,
  /changeme/i,
  /change-me/i,
  /secret/i,
  /test123/i,
  /password/i,
  /example/i,
  /puengar/i,
];

/**
 * Valida que un secreto tenga suficiente entropía. Evita que la aplicación
 * arranque en producción con valores por defecto o de ejemplo.
 */
function assertStrongSecret(name: string, raw: string | undefined, nodeEnv: string): string {
  const value = (raw || '').trim();

  if (!value) {
    if (nodeEnv === 'test') {
      return crypto.randomBytes(48).toString('base64url');
    }
    throw new Error(
      `${name} no está definida. Genera un valor aleatorio de al menos 32 bytes ` +
        `(ej: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))").`
    );
  }

  if (value.length < 32) {
    if (nodeEnv === 'test') {
      return crypto.randomBytes(48).toString('base64url');
    }
    throw new Error(`${name} es demasiado corto: debe tener al menos 32 caracteres.`);
  }

  if (WEAK_SECRET_PATTERNS.some((pattern) => pattern.test(value))) {
    if (nodeEnv === 'test') {
      return crypto.randomBytes(48).toString('base64url');
    }
    throw new Error(
      `${name} parece un valor de ejemplo/débil. Usa un secreto aleatorio y único.`
    );
  }

  return value;
}

function parseCorsOrigins(raw: string | undefined): string[] {
  const value = (raw || '').trim();
  if (!value) return [];

  return value
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

function parseList(raw: string | undefined): string[] {
  return (raw || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function parseSameSite(raw: string | undefined): 'lax' | 'strict' | 'none' {
  const value = (raw || '').trim().toLowerCase();
  if (value === 'strict' || value === 'none') return value;
  return 'lax';
}

/** Convierte '8h', '30m', '7d', '900s' a milisegundos. */
function parseDurationMs(raw: string | undefined, fallbackMs: number): number {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec((raw || '').trim());
  if (!match) return fallbackMs;

  const value = parseInt(match[1], 10);
  // jsonwebtoken interpreta un número sin unidad como segundos.
  const unit = (match[2] || 's').toLowerCase();
  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * (multipliers[unit] ?? 1);
}

function validateEnv(): EnvConfig {
  const config = {
    PORT: parseInt(process.env.PORT || '3000', 10),
    NODE_ENV: process.env.NODE_ENV || 'development',
    DATABASE_URL: process.env.DATABASE_URL || '',
    JWT_SECRET: '',
    JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '24h',
    FILE_TOKEN_SECRET: process.env.FILE_TOKEN_SECRET,
    CORS_ORIGINS: parseCorsOrigins(process.env.CORS_ORIGIN),
    TRUST_PROXY: (process.env.TRUST_PROXY || '').trim(),
    SUPERADMIN_IP_ALLOWLIST: parseList(process.env.SUPERADMIN_IP_ALLOWLIST),
    COOKIE_SECURE: parseBoolean(
      process.env.COOKIE_SECURE,
      (process.env.NODE_ENV || 'development') === 'production'
    ),
    COOKIE_SAMESITE: parseSameSite(process.env.COOKIE_SAMESITE),
    COOKIE_DOMAIN: (process.env.COOKIE_DOMAIN || '').trim() || undefined,
    AUTH_COOKIE_MAX_AGE_MS: parseDurationMs(
      process.env.JWT_EXPIRES_IN,
      8 * 60 * 60 * 1000
    ),
    MFA_ISSUER: (process.env.MFA_ISSUER || '').trim() || 'Pagos a Proveedores',
    MAX_FILE_SIZE: parseInt(process.env.MAX_FILE_SIZE || '5242880', 10), // 5MB por defecto
    UPLOAD_PATH: process.env.UPLOAD_PATH || './uploads',
    API_BASE_URL: process.env.API_BASE_URL,
    APP_LOGIN_URL: process.env.APP_LOGIN_URL,
    CREDENTIALS_ENCRYPTION_KEY: process.env.CREDENTIALS_ENCRYPTION_KEY,
  };

  config.JWT_SECRET = assertStrongSecret('JWT_SECRET', process.env.JWT_SECRET, config.NODE_ENV);

  if (config.FILE_TOKEN_SECRET !== undefined) {
    config.FILE_TOKEN_SECRET = assertStrongSecret(
      'FILE_TOKEN_SECRET',
      config.FILE_TOKEN_SECRET,
      config.NODE_ENV
    );
  }

  if (!config.TRUST_PROXY) {
    // Detrás de proxies (Hostinger, Render, etc.) la IP real llega en X-Forwarded-For.
    config.TRUST_PROXY = config.NODE_ENV === 'production' ? '1' : 'false';
  }

  // SameSite=None exige Secure por especificación de los navegadores.
  if (config.COOKIE_SAMESITE === 'none' && !config.COOKIE_SECURE) {
    config.COOKIE_SECURE = true;
  }

  if (config.NODE_ENV === 'production' && config.CORS_ORIGINS.length === 0) {
    console.warn(
      '⚠️ CORS_ORIGIN no está definido en producción. Las peticiones cross-origin ' +
        'serán rechazadas. Define CORS_ORIGIN con los dominios del frontend separados por coma.'
    );
  }

  if (config.NODE_ENV === 'production' && config.SUPERADMIN_IP_ALLOWLIST.length === 0) {
    console.warn(
      '⚠️ SUPERADMIN_IP_ALLOWLIST no está definido. Se recomienda restringir /superadmin ' +
        'a las IPs del equipo (separadas por coma).'
    );
  }

  let dbUrl = (config.DATABASE_URL || '').trim();
  if ((dbUrl.startsWith('"') && dbUrl.endsWith('"')) || (dbUrl.startsWith("'") && dbUrl.endsWith("'"))) {
    dbUrl = dbUrl.slice(1, -1).trim();
  }

  if (!dbUrl) {
    const msg =
      'DATABASE_URL no está definida. En Hostinger usa mysql://usuario:contraseña@127.0.0.1:3306/nombre_bd';
    console.error('❌ ' + msg);
    throw new Error(msg);
  }

  const validProtocol = /^mysql:\/\//i.test(dbUrl);
  if (!validProtocol) {
    const protocol = dbUrl.match(/^[a-z]+/)?.[0] || 'vacío o inválido';
    const msg =
      `DATABASE_URL debe empezar por mysql:// (Hostinger usa MySQL). Valor recibido empieza con: "${protocol}".`;
    console.error('❌ ' + msg);
    throw new Error(msg);
  }

  config.DATABASE_URL = dbUrl;
  process.env.DATABASE_URL = config.DATABASE_URL;
  process.env.JWT_SECRET = config.JWT_SECRET;
  if (config.FILE_TOKEN_SECRET) process.env.FILE_TOKEN_SECRET = config.FILE_TOKEN_SECRET;

  return config;
}

export const env = validateEnv();

