import { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { suscripcionService } from '../services/suscripcion.service';
import { getOrganizationId } from '../middleware/auth.middleware';
import { AppError } from '../middleware/error.middleware';
import { verifyFileToken } from '../utils/fileTokens';
import { fetchBcvRate } from '../utils/bcvRate';

function mimeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp'
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

export class SuscripcionController {
  // ===== Organización =====

  async getOrganizationSubscription(req: Request, res: Response, next: NextFunction) {
    try {
      const organizacionId = getOrganizationId(req);
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const result = await suscripcionService.getOrganizationSubscription(organizacionId, {
        page,
        limit
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async listOrganizationPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const organizacionId = getOrganizationId(req);
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const result = await suscripcionService.listOrganizationPayments(organizacionId, {
        page,
        limit
      });
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }

  async createPayment(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const organizacionId = getOrganizationId(req);

      const files = (req as any).files as Express.Multer.File[] | undefined;
      const fileList = Array.isArray(files) ? files : [];

      const monto = parseFloat(req.body.monto);
      if (!Number.isFinite(monto) || monto <= 0) {
        throw new AppError('El monto del pago es inválido', 400);
      }
      const fechaPago = req.body.fechaPago ? new Date(req.body.fechaPago) : new Date();
      if (isNaN(fechaPago.getTime())) {
        throw new AppError('La fecha de pago es inválida', 400);
      }

      const result = await suscripcionService.createPayment(
        organizacionId,
        req.user.userId,
        {
          monto,
          fechaPago,
          metodo: req.body.metodo || 'TRANSFER',
          metodoPagoId: req.body.metodoPagoId ? parseInt(req.body.metodoPagoId, 10) : undefined,
          referencia: req.body.referencia,
          nota: req.body.nota
        },
        fileList.map((file) => file.filename)
      );

      res.status(201).json({
        success: true,
        message: 'Comprobante subido. Será validado por el administrador de la plataforma.',
        data: result
      });
    } catch (error: any) {
      const files = (req as any).files as Express.Multer.File[] | undefined;
      if (Array.isArray(files)) {
        for (const file of files) {
          try {
            if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
          } catch {
            // ignorar
          }
        }
      }
      next(error);
    }
  }

  /** Público con token firmado: sirve el comprobante sin exponer /uploads. */
  async getProof(req: Request, res: Response, next: NextFunction) {
    try {
      const paymentId = parseInt(req.params.paymentId, 10);
      const filename = req.params.filename;
      if (isNaN(paymentId) || !filename) {
        throw new AppError('Comprobante inválido', 400);
      }

      const token = typeof req.query.token === 'string' ? req.query.token : undefined;
      if (!verifyFileToken(token, 'subscription', paymentId, filename)) {
        throw new AppError('Enlace de comprobante inválido o expirado', 403);
      }

      const filePath = await suscripcionService.getProofFile(paymentId, filename);
      res.setHeader('Content-Type', mimeFor(filePath));
      res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.sendFile(filePath);
    } catch (error) {
      next(error);
    }
  }

  // ===== Superadmin =====

  async listSubscriptions(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const estado = typeof req.query.estado === 'string' ? (req.query.estado as any) : '';
      const result = await suscripcionService.listSuperadminSubscriptions({
        page,
        limit,
        search,
        estado
      });
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }

  async listPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const estado = typeof req.query.estado === 'string' ? req.query.estado : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const result = await suscripcionService.listSuperadminPayments({
        page,
        limit,
        estado,
        search
      });
      res.json({ success: true, ...result });
    } catch (error) {
      next(error);
    }
  }

  async approvePayment(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const paymentId = parseInt(req.params.id, 10);
      if (isNaN(paymentId)) throw new AppError('ID de pago inválido', 400);
      const result = await suscripcionService.approvePayment(paymentId, req.user.userId);
      res.json({
        success: true,
        message: 'Pago aprobado. La suscripción fue extendida.',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  async rejectPayment(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const paymentId = parseInt(req.params.id, 10);
      if (isNaN(paymentId)) throw new AppError('ID de pago inválido', 400);
      const result = await suscripcionService.rejectPayment(
        paymentId,
        req.user.userId,
        req.body.motivo
      );
      res.json({
        success: true,
        message: 'Pago rechazado.',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  async getSuperadminOrganizationSubscription(req: Request, res: Response, next: NextFunction) {
    try {
      const organizacionId = parseInt(req.params.id, 10);
      if (isNaN(organizacionId)) throw new AppError('ID de organización inválido', 400);
      const result = await suscripcionService.getOrganizationSubscription(organizacionId, {
        page: 1,
        limit: 20
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async listPlatformPaymentMethods(_req: Request, res: Response, next: NextFunction) {
    try {
      const methods = await suscripcionService.getPlatformPaymentMethods();
      res.json({ success: true, data: methods });
    } catch (error) {
      next(error);
    }
  }

  async updatePaymentMethods(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const methods = await suscripcionService.replacePlatformPaymentMethods(
        req.body.metodos || [],
        req.user.userId
      );
      res.json({
        success: true,
        message: 'Métodos de pago globales actualizados',
        data: methods
      });
    } catch (error) {
      next(error);
    }
  }

  /** Información pública del plan (usada por la landing, sin autenticación). */
  async getPublicPlan(_req: Request, res: Response, next: NextFunction) {
    try {
      const settings = await suscripcionService.getPlatformSettings();
      res.json({
        success: true,
        data: {
          planMonto: settings.planMonto,
          planMoneda: settings.planMoneda,
          planDiasGracia: settings.planDiasGracia,
          planDiasAviso: settings.planDiasAviso
        }
      });
    } catch (error) {
      next(error);
    }
  }

  async getPlatformSettings(_req: Request, res: Response, next: NextFunction) {
    try {
      const settings = await suscripcionService.getPlatformSettings();
      res.json({ success: true, data: settings });
    } catch (error) {
      next(error);
    }
  }

  async updatePlatformSettings(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const settings = await suscripcionService.updatePlatformSettings(
        {
          tasaCambioBs: req.body.tasaCambioBs,
          planMonto: req.body.planMonto,
          planMoneda: req.body.planMoneda,
          planDiasGracia: req.body.planDiasGracia,
          planDiasAviso: req.body.planDiasAviso
        },
        req.user.userId
      );
      res.json({
        success: true,
        message: 'Configuración global actualizada',
        data: settings
      });
    } catch (error) {
      next(error);
    }
  }

  async syncBcvRate(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const rate = await fetchBcvRate();
      const settings = await suscripcionService.updatePlatformSettings(
        { tasaCambioBs: rate.value },
        req.user.userId
      );
      res.json({
        success: true,
        message: 'Tasa del BCV actualizada',
        data: { ...settings, source: rate.source, fecha: rate.date }
      });
    } catch (error) {
      next(error);
    }
  }

  /** Tasa oficial del BCV en tiempo real (sin persistirla en la configuración). */
  async getBcvRate(_req: Request, res: Response, next: NextFunction) {
    try {
      const rate = await fetchBcvRate();
      res.json({
        success: true,
        message: 'Tasa del BCV obtenida',
        data: rate
      });
    } catch (error) {
      next(error);
    }
  }

  async updateSuperadminOrganizationSubscription(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const organizacionId = parseInt(req.params.id, 10);
      if (isNaN(organizacionId)) throw new AppError('ID de organización inválido', 400);

      const resumen = await suscripcionService.upsertSubscription(
        organizacionId,
        {
          monto: req.body.monto !== undefined ? Number(req.body.monto) : undefined,
          moneda: req.body.moneda,
          fechaProximoPago: req.body.fechaProximoPago,
          diasGracia:
            req.body.diasGracia !== undefined ? Number(req.body.diasGracia) : undefined,
          diasAviso: req.body.diasAviso !== undefined ? Number(req.body.diasAviso) : undefined
        },
        req.user.userId
      );

      res.json({
        success: true,
        message: 'Suscripción actualizada',
        data: resumen
      });
    } catch (error) {
      next(error);
    }
  }
}
