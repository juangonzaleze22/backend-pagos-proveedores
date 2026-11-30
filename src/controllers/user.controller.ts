import { Request, Response, NextFunction } from 'express';
import { UserService } from '../services/user.service';
import { getOrganizationId } from '../middleware/auth.middleware';
import { AppError } from '../middleware/error.middleware';

const userService = new UserService();

export class UserController {
  async getUsers(req: Request, res: Response, next: NextFunction) {
    try {
      const role = typeof req.query.role === 'string' ? req.query.role : undefined;
      const organizacionId = getOrganizationId(req);
      const users = await userService.getUsers(organizacionId, role);
      res.json({
        success: true,
        data: users
      });
    } catch (error: any) {
      next(error);
    }
  }

  async createUser(req: Request, res: Response, next: NextFunction) {
    try {
      const organizacionId = getOrganizationId(req);
      const result = await userService.createUser(organizacionId, {
        nombre: req.body.nombre,
        email: req.body.email,
        rolNombre: req.body.rolNombre,
        password: req.body.password
      });

      res.status(201).json({
        success: true,
        message: 'Usuario creado exitosamente',
        data: result
      });
    } catch (error: any) {
      next(error);
    }
  }

  async updateUser(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const organizacionId = getOrganizationId(req);
      const userId = parseInt(req.params.id, 10);
      if (isNaN(userId)) throw new AppError('ID de usuario inválido', 400);

      const user = await userService.updateUser(
        organizacionId,
        userId,
        {
          nombre: req.body.nombre,
          rolNombre: req.body.rolNombre,
          activo: req.body.activo
        },
        req.user.userId
      );

      res.json({
        success: true,
        message: 'Usuario actualizado',
        data: user
      });
    } catch (error: any) {
      next(error);
    }
  }

  async resetPassword(req: Request, res: Response, next: NextFunction) {
    try {
      const organizacionId = getOrganizationId(req);
      const userId = parseInt(req.params.id, 10);
      if (isNaN(userId)) throw new AppError('ID de usuario inválido', 400);

      const result = await userService.resetPassword(organizacionId, userId);
      res.json({
        success: true,
        message: 'Contraseña restablecida',
        data: result
      });
    } catch (error: any) {
      next(error);
    }
  }
}
