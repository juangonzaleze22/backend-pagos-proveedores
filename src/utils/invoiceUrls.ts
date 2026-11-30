import { env } from '../config/env';
import { createFileToken } from './fileTokens';

/** Lista de nombres de archivo de facturas de un pedido. */
export function getInvoiceFileNames(order: { invoiceFiles?: unknown } | null | undefined): string[] {
  if (order?.invoiceFiles != null && Array.isArray(order.invoiceFiles)) {
    return order.invoiceFiles as string[];
  }
  return [];
}

/** URL firmada de una factura: /api/orders/:id/invoice/:filename?token=... */
export function buildInvoiceUrl(orderId: number, fileName: string): string {
  const basePath = `/api/orders/${orderId}/invoice/${encodeURIComponent(fileName)}`;
  const token = createFileToken('invoice', orderId, fileName);
  const timestampMatch = fileName.match(/invoice-(\d+)-/);
  const cacheParam = timestampMatch ? `&v=${timestampMatch[1]}` : '';
  const urlWithParams = `${basePath}?token=${encodeURIComponent(token)}${cacheParam}`;
  if (env.API_BASE_URL) {
    const baseUrl = env.API_BASE_URL.replace(/\/$/, '');
    return `${baseUrl}${urlWithParams}`;
  }
  return urlWithParams;
}

export function buildInvoiceUrls(orderId: number, fileNames: string[]): string[] {
  return fileNames.map((name) => buildInvoiceUrl(orderId, name));
}

/**
 * Extrae el nombre del archivo de una URL de factura.
 * Ej: "http://localhost:3000/api/orders/5/invoice/invoice-123-456.JPG?v=123"
 *     -> "invoice-123-456.JPG"
 */
export function parseInvoiceFilenameFromUrl(url: string): string | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const pathPart = url.split('?')[0];
    const match = pathPart.match(/\/invoice\/([^/]+)$/);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}
