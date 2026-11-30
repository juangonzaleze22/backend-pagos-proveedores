import crypto from 'crypto';
import { env } from '../config/env';

export type PrivateFileKind = 'receipt' | 'invoice' | 'subscription';

interface FileTokenPayload {
  k: PrivateFileKind;
  id: number;
  f: string;
  e: number;
}

const DEFAULT_TTL_SECONDS = 60 * 60 * 12; // 12 horas

/**
 * Los enlaces de archivos usan una clave derivada por separado del secreto de
 * sesión (o FILE_TOKEN_SECRET si se define). Así, un token de archivo nunca
 * comparte clave con los JWT y rotar uno no obliga a rotar el otro.
 */
function secret(): Buffer {
  const explicit = env.FILE_TOKEN_SECRET?.trim();
  if (explicit) return Buffer.from(explicit, 'utf8');

  return crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update('private-files-v1')
    .digest();
}

function sign(value: string): string {
  return crypto.createHmac('sha256', secret()).update(value).digest('base64url');
}

/** Crea un token firmado de corta duración para servir un comprobante/factura. */
export function createFileToken(
  kind: PrivateFileKind,
  id: number,
  filename: string,
  ttlSeconds = DEFAULT_TTL_SECONDS
): string {
  const payload: FileTokenPayload = {
    k: kind,
    id,
    f: filename,
    e: Math.floor(Date.now() / 1000) + ttlSeconds
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${encoded}.${sign(encoded)}`;
}

/** Verifica que el token corresponda al archivo solicitado y no haya expirado. */
export function verifyFileToken(
  token: string | undefined,
  kind: PrivateFileKind,
  id: number,
  filename: string
): boolean {
  if (!token || typeof token !== 'string') return false;

  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) return false;

  const expected = sign(encoded);
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);

  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    return false;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as FileTokenPayload;
    return (
      payload.k === kind &&
      payload.id === id &&
      payload.f === filename &&
      typeof payload.e === 'number' &&
      payload.e > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}
