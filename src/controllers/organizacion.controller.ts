import { Request, Response, NextFunction } from 'express';
import { organizacionService } from '../services/organizacion.service';
import { AppError } from '../middleware/error.middleware';

export class OrganizacionController {
  async list(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const estado = req.query.estado === 'SUSPENDIDA' ? 'SUSPENDIDA' : req.query.estado === 'ACTIVA' ? 'ACTIVA' : undefined;

      const result = await organizacionService.listOrganizations({ page, limit, search, estado });

      res.json({
        success: true,
        data: result.data,
        summary: result.summary,
        pagination: result.pagination
      });
    } catch (error: any) {
      next(error);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const organization = await organizacionService.getOrganizationById(id);
      res.json({ success: true, data: organization });
    } catch (error: any) {
      next(error);
    }
  }

  async create(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);

      const result = await organizacionService.createOrganization(
        {
          nombre: req.body.nombre,
          rif: req.body.rif,
          emailContacto: req.body.emailContacto,
          telefono: req.body.telefono,
          adminNombre: req.body.adminNombre,
          adminEmail: req.body.adminEmail,
          adminPassword: req.body.adminPassword,
          suscripcion: req.body.suscripcion
        },
        req.user.userId,
        req.ip
      );

      res.status(201).json({
        success: true,
        message: 'Organización creada exitosamente',
        data: result
      });
    } catch (error: any) {
      next(error);
    }
  }

  async update(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const organization = await organizacionService.updateOrganization(
        id,
        {
          nombre: req.body.nombre,
          rif: req.body.rif,
          emailContacto: req.body.emailContacto,
          telefono: req.body.telefono,
          estado: req.body.estado
        },
        req.user.userId,
        req.ip
      );

      res.json({
        success: true,
        message: 'Organización actualizada',
        data: organization
      });
    } catch (error: any) {
      next(error);
    }
  }

  async updateStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const estado = req.body.estado;
      if (estado !== 'ACTIVA' && estado !== 'SUSPENDIDA') {
        throw new AppError('Estado inválido. Usa ACTIVA o SUSPENDIDA', 400);
      }

      const organization = await organizacionService.updateOrganizationStatus(
        id,
        estado,
        req.user.userId,
        req.ip
      );

      res.json({
        success: true,
        message: estado === 'SUSPENDIDA' ? 'Organización suspendida' : 'Organización activada',
        data: organization
      });
    } catch (error: any) {
      next(error);
    }
  }

  async credentials(req: Request, res: Response, next: NextFunction) {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const credentials = await organizacionService.getOnboardingCredentials(id);
      res.json({ success: true, data: credentials });
    } catch (error: any) {
      next(error);
    }
  }

  async credentialsPdf(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const credentials = await organizacionService.getOnboardingCredentials(id);
      const safeName = credentials.organizacionNombre
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase() || `organizacion-${id}`;

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="credenciales-${safeName}.pdf"`
      );
      res.setHeader('Cache-Control', 'no-store');

      await organizacionService.streamOnboardingPdf(id, res, req.user.userId, req.ip);
    } catch (error: any) {
      if (!res.headersSent) {
        next(error);
      } else {
        res.end();
      }
    }
  }

  async resetUserPassword(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const organizacionId = parseInt(req.params.id, 10);
      const userId = parseInt(req.params.userId, 10);
      if (isNaN(organizacionId) || isNaN(userId)) {
        throw new AppError('ID inválido', 400);
      }

      const result = await organizacionService.resetOrganizationUserPassword(
        organizacionId,
        userId,
        req.user.userId,
        req.ip
      );

      res.json({
        success: true,
        message: 'Contraseña restablecida',
        data: result
      });
    } catch (error) {
      next(error);
    }
  }

  async resetAdminCredentials(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) throw new AppError('ID de organización inválido', 400);

      const credentials = await organizacionService.resetAdminCredentials(
        id,
        req.user.userId,
        req.ip
      );

      res.json({
        success: true,
        message: 'Credenciales del administrador restablecidas',
        data: credentials
      });
    } catch (error: any) {
      next(error);
    }
  }
}
