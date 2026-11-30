import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const TOTP_DIGITS = 6;
const TOTP_PERIOD = 30;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(value: string): Buffer {
  const clean = value
    .toUpperCase()
    .replace(/=+$/, '')
    .replace(/[^A-Z2-7]/g, '');

  let bits = 0;
  let accumulator = 0;
  const bytes: number[] = [];

  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) continue;

    accumulator = (accumulator << 5) | index;
    bits += 5;

    if (bits >= 8) {
      bytes.push((accumulator >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** Genera un secreto TOTP de 160 bits en base32 (compatible con autenticadores). */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

function hotp(secret: Buffer, counter: number): string {
  const counterBuffer = Buffer.alloc(8);
  counterBuffer.writeBigUInt64BE(BigInt(counter));

  const hash = crypto.createHmac('sha1', secret).update(counterBuffer).digest();
  const offset = hash[hash.length - 1] & 0x0f;
  const binary =
    ((hash[offset] & 0x7f) << 24) |
    ((hash[offset + 1] & 0xff) << 16) |
    ((hash[offset + 2] & 0xff) << 8) |
    (hash[offset + 3] & 0xff);

  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

/** Verifica un código TOTP con tolerancia de ±window periodos (30s cada uno). */
export function verifyTotp(secret: string, code: string, window = 1): boolean {
  const normalized = String(code ?? '').replace(/\D/g, '');
  if (normalized.length !== TOTP_DIGITS) return false;

  const secretBuffer = base32Decode(secret);
  if (secretBuffer.length === 0) return false;

  const counter = Math.floor(Date.now() / 1000 / TOTP_PERIOD);
  for (let offset = -window; offset <= window; offset += 1) {
    if (hotp(secretBuffer, counter + offset) === normalized) {
      return true;
    }
  }

  return false;
}

export function buildOtpAuthUri(secret: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function normalizeRecoveryCode(code: string): string {
  return String(code ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(code: string): string {
  return crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function formatRecoveryCode(): string {
  const raw = Array.from({ length: 12 }, () =>
    RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)]
  ).join('');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function generateRecoveryCodes(count = 10): {
  plain: string[];
  hashedJson: string;
} {
  const plain = Array.from({ length: count }, () => formatRecoveryCode());
  const hashed = plain.map((code) => hashRecoveryCode(code));
  return { plain, hashedJson: JSON.stringify(hashed) };
}

/**
 * Consume un código de recuperación (un solo uso). Devuelve el JSON restante
 * si era válido, o null si no coincide con ninguno.
 */
export function consumeRecoveryCode(input: string, hashedJson: string | null): string | null {
  if (!hashedJson || !input) return null;

  let hashes: string[];
  try {
    const parsed = JSON.parse(hashedJson);
    if (!Array.isArray(parsed)) return null;
    hashes = parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return null;
  }

  const target = hashRecoveryCode(input);
  const index = hashes.findIndex((hash) => safeEqualHex(hash, target));
  if (index === -1) return null;

  const remaining = hashes.filter((_, i) => i !== index);
  return JSON.stringify(remaining);
}
