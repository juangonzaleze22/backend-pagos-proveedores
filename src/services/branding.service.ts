import prisma from '../config/database';
import { AppError } from '../middleware/error.middleware';

export interface BrandingConfigData {
  id: number;
  organizacionId?: number | null;
  appName: string;
  companyName: string;
  loginTitle: string;
  loginSubtitle: string;
  footerText: string | null;
  reportTitle: string;
  logoPath: string | null;
  faviconPath: string | null;
  primaryColor: string;
  accentColor: string;
  updatedBy: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UpdateBrandingInput {
  appName?: string;
  companyName?: string;
  loginTitle?: string;
  loginSubtitle?: string;
  footerText?: string | null;
  reportTitle?: string;
  logoPath?: string | null;
  faviconPath?: string | null;
  primaryColor?: string;
  accentColor?: string;
  updatedBy?: number | null;
}

const ORG_DEFAULTS = {
  appName: 'Gestión de Pagos',
  companyName: 'Mi Empresa',
  loginTitle: 'Gestión de Pagos',
  loginSubtitle: 'Bienvenido al portal corporativo',
  footerText: '© 2026 Sistema de Gestión de pagos de proveedores.',
  reportTitle: 'Reporte de Pagos a Proveedor',
  primaryColor: '#3b82f6',
  accentColor: '#2563eb'
};

const PLATFORM_DEFAULTS = {
  appName: 'Plataforma de Pagos',
  companyName: 'Plataforma',
  loginTitle: 'Gestión de Pagos',
  loginSubtitle: 'Accede a tu organización',
  footerText: '© 2026 Plataforma de gestión de pagos a proveedores.',
  reportTitle: 'Reporte de Pagos a Proveedor',
  primaryColor: '#2563eb',
  accentColor: '#1d4ed8'
};

/**
 * Servicio de configuración de marca.
 * - Branding por organización: fila única por organizacionId.
 * - Branding de plataforma: fila singleton usada en login y panel de superadmin.
 */
export class BrandingService {
  async getOrgConfig(organizacionId: number): Promise<BrandingConfigData> {
    if (!organizacionId) {
      throw new AppError('Organización requerida', 400);
    }

    let config = await prisma.brandingConfig.findUnique({
      where: { organizacionId }
    });

    if (!config) {
      config = await prisma.brandingConfig.create({
        data: { organizacionId, ...ORG_DEFAULTS }
      });
    }

    return config as BrandingConfigData;
  }

  async updateOrgConfig(
    organizacionId: number,
    data: UpdateBrandingInput
  ): Promise<BrandingConfigData> {
    const current = await this.getOrgConfig(organizacionId);
    const updated = await prisma.brandingConfig.update({
      where: { id: current.id },
      data
    });
    return updated as BrandingConfigData;
  }

  async getPlatformConfig(): Promise<BrandingConfigData> {
    let config = await prisma.platformBrandingConfig.findFirst({ orderBy: { id: 'asc' } });

    if (!config) {
      config = await prisma.platformBrandingConfig.create({ data: PLATFORM_DEFAULTS });
    }

    return { ...config, organizacionId: null } as BrandingConfigData;
  }

  async updatePlatformConfig(data: UpdateBrandingInput): Promise<BrandingConfigData> {
    const current = await this.getPlatformConfig();
    const updated = await prisma.platformBrandingConfig.update({
      where: { id: current.id },
      data
    });
    return { ...updated, organizacionId: null } as BrandingConfigData;
  }

  /** Compatibilidad: branding de plataforma. */
  async getConfig(): Promise<BrandingConfigData> {
    return this.getPlatformConfig();
  }
}

export const brandingService = new BrandingService();
