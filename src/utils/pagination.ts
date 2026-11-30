export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 20;

/**
 * Normaliza el `limit` recibido por query string para evitar consultas
 * gigantes (DoS / volcados masivos). Los valores internos del backend no pasan
 * por aquí; esto se aplica en la capa de entrada (controllers/routes).
 */
export function clampLimit(value: unknown, fallback = DEFAULT_PAGE_SIZE, max = MAX_PAGE_SIZE): number {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? parseInt(value, 10) : NaN;

  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(parsed)));
}

/** Normaliza el número de página (mínimo 1). */
export function clampPage(value: unknown): number {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? parseInt(value, 10) : NaN;

  if (!Number.isFinite(parsed)) return 1;
  return Math.max(1, Math.trunc(parsed));
}
