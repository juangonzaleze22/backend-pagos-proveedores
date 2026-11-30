import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/auth.service';
import { LoginDTO } from '../types';
import { AppError } from '../middleware/error.middleware';
import { generateMfaChallengeToken } from '../utils/jwt';
import {
  clearAuthCookies,
  generateCsrfToken,
  setAuthCookies,
  setCsrfCookie,
} from '../utils/authCookies';

const authService = new AuthService();

export class AuthController {
  async login(req: Request, res: Response, next: NextFunction) {
    try {
      const data: LoginDTO = req.body;

      if (!data.email || !data.password) {
        throw new AppError('Email y contraseña son requeridos', 400);
      }

      const result = await authService.login(data, { ip: req.ip });

      // SUPERADMIN con MFA: no se emite sesión todavía, solo un reto temporal.
      if (result.mfaRequired) {
        const challengeToken = generateMfaChallengeToken(result.user.id);
        return res.json({
          success: true,
          message: 'Se requiere verificación en dos pasos',
          data: {
            mfaRequired: true,
            challengeToken
          }
        });
      }

      const csrfToken = generateCsrfToken();

      // El JWT viaja solo en cookie httpOnly; nunca se expone al JavaScript.
      setAuthCookies(res, result.token, csrfToken);

      res.json({
        success: true,
        message: 'Inicio de sesión exitoso',
        data: {
          user: result.user,
          csrfToken
        }
      });
    } catch (error: any) {
      next(error);
    }
  }

  /** Segundo paso del login: valida el código TOTP / recuperación del SUPERADMIN. */
  async loginMfa(req: Request, res: Response, next: NextFunction) {
    try {
      const challengeToken = String(req.body?.challengeToken ?? '');
      const code = String(req.body?.code ?? '');

      if (!challengeToken || !code) {
        throw new AppError('El reto y el código son requeridos', 400);
      }

      const result = await authService.verifySuperadminMfa(challengeToken, code, {
        ip: req.ip
      });

      const csrfToken = generateCsrfToken();
      setAuthCookies(res, result.token, csrfToken);

      res.json({
        success: true,
        message: 'Inicio de sesión exitoso',
        data: {
          user: result.user,
          csrfToken
        }
      });
    } catch (error: any) {
      next(error);
    }
  }

  async getMfaStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const status = await authService.getMfaStatus(req.user.userId);
      res.json({ success: true, data: status });
    } catch (error: any) {
      next(error);
    }
  }

  async setupMfa(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const data = await authService.startMfaSetup(req.user.userId);
      res.json({ success: true, data });
    } catch (error: any) {
      next(error);
    }
  }

  async enableMfa(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const code = String(req.body?.code ?? '');
      if (!code) throw new AppError('El código es requerido', 400);
      const data = await authService.enableMfa(req.user.userId, code);
      res.json({
        success: true,
        message: 'Verificación en dos pasos activada',
        data
      });
    } catch (error: any) {
      next(error);
    }
  }

  async disableMfa(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) throw new AppError('Usuario no autenticado', 401);
      const password = String(req.body?.password ?? '');
      const code = String(req.body?.code ?? '');
      if (!password || !code) {
        throw new AppError('La contraseña y el código son requeridos', 400);
      }
      await authService.disableMfa(req.user.userId, password, code);
      res.json({
        success: true,
        message: 'Verificación en dos pasos desactivada'
      });
    } catch (error: any) {
      next(error);
    }
  }

  /** Emite/rota el token CSRF para la sesión actual (usado al recargar la SPA). */
  async getCsrf(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        throw new AppError('Usuario no autenticado', 401);
      }

      const csrfToken = generateCsrfToken();
      setCsrfCookie(res, csrfToken);

      res.json({
        success: true,
        data: { csrfToken }
      });
    } catch (error: any) {
      next(error);
    }
  }

  async logout(req: Request, res: Response) {
    clearAuthCookies(res);
    res.json({
      success: true,
      message: 'Sesión cerrada correctamente'
    });
  }

  async getMe(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        throw new AppError('Usuario no autenticado', 401);
      }

      const user = await authService.getCurrentUser(req.user.userId);

      res.json({
        success: true,
        data: user
      });
    } catch (error: any) {
      next(error);
    }
  }

  async changePassword(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        throw new AppError('Usuario no autenticado', 401);
      }

      await authService.changePassword(
        req.user.userId,
        req.body.currentPassword,
        req.body.newPassword
      );

      res.json({
        success: true,
        message: 'Contraseña actualizada correctamente'
      });
    } catch (error: any) {
      next(error);
    }
  }
}

