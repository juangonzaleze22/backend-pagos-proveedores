import { logger } from './logger';

export interface BcvRateResult {
  /** Tasa oficial Bs por USD. */
  value: number;
  /** Origen del dato: web oficial del BCV o API espejo. */
  source: 'BCV' | 'DOLARAPI';
  /** Fecha de vigencia informada por la fuente (ISO si está disponible). */
  date: string | null;
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Interpreta números en formato venezolano: "1.234,56" → 1234.56 */
function parseVenezuelanNumber(raw: string): number {
  const value = raw.trim();
  const normalized = value.includes(',') ? value.replace(/\./g, '').replace(',', '.') : value;
  return Number(normalized);
}

/** Lee la tasa desde la portada oficial del BCV. */
async function fetchFromBcvWebsite(): Promise<BcvRateResult | null> {
  const response = await fetchWithTimeout('https://www.bcv.org.ve/', {
    headers: {
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml'
    }
  });

  if (!response.ok) {
    return null;
  }

  const html = await response.text();
  const rateMatch = html.match(
    /<div[^>]*id=["']dolar["'][\s\S]*?<strong[^>]*class=["'][^"']*strong-tb[^"']*["'][^>]*>\s*([0-9.,]+)\s*<\/strong>/i
  );

  if (!rateMatch) {
    return null;
  }

  const value = parseVenezuelanNumber(rateMatch[1]);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  const dateMatch = html.match(/content="(\d{4}-\d{2}-\d{2}T[^"]+)"/);
  return { value, source: 'BCV', date: dateMatch?.[1] ?? null };
}

/** Respaldo: API pública que publica la tasa oficial del BCV. */
async function fetchFromDolarApi(): Promise<BcvRateResult | null> {
  const response = await fetchWithTimeout('https://ve.dolarapi.com/v1/dolares/oficial', {
    headers: { Accept: 'application/json' }
  });

  if (!response.ok) {
    return null;
  }

  const data: any = await response.json();
  const value = Number(data?.promedio ?? data?.venta ?? data?.compra);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }

  return { value, source: 'DOLARAPI', date: data?.fechaActualizacion ?? null };
}

/**
 * Obtiene la tasa oficial del BCV. Primero intenta leer la web del BCV y,
 * si no está disponible, usa una API espejo de respaldo.
 */
export async function fetchBcvRate(): Promise<BcvRateResult> {
  const sources: Array<() => Promise<BcvRateResult | null>> = [
    fetchFromBcvWebsite,
    fetchFromDolarApi
  ];

  for (const source of sources) {
    try {
      const result = await source();
      if (result) {
        return result;
      }
    } catch (error) {
      logger.warn('No se pudo consultar la tasa del BCV', error);
    }
  }

  throw new Error('No se pudo obtener la tasa oficial del BCV');
}
