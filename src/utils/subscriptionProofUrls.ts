import { env } from '../config/env';
import { createFileToken } from './fileTokens';

/** Lista de nombres de archivo de comprobantes de suscripción. */
export function getSubscriptionProofFileNames(payment: { comprobantes?: unknown }): string[] {
  if (payment?.comprobantes != null && Array.isArray(payment.comprobantes)) {
    return payment.comprobantes as string[];
  }
  return [];
}

/** URL firmada de un comprobante de suscripción. */
export function buildSubscriptionProofUrl(paymentId: number, filename: string): string {
  const basePath = `/api/subscription/proof/${paymentId}/${encodeURIComponent(filename)}`;
  const token = createFileToken('subscription', paymentId, filename);
  const url = `${basePath}?token=${encodeURIComponent(token)}`;
  if (env.API_BASE_URL) {
    return `${env.API_BASE_URL.replace(/\/$/, '')}${url}`;
  }
  return url;
}

export function buildSubscriptionProofUrls(paymentId: number, filenames: string[]): string[] {
  return filenames.map((name) => buildSubscriptionProofUrl(paymentId, name));
}
