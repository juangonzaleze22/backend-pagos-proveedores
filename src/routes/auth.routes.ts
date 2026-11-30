import { Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { authenticate, authorize } from '../middleware/auth.middleware';
import {
  loginIpRateLimit,
  loginRateLimit,
  mfaRateLimit
} from '../middleware/rate-limit.middleware';
import { body } from 'express-validator';
import { validate } from '../middleware/validation.middleware';

const router: Router = Router();
const authController = new AuthController();

router.post(
  '/login',
  loginIpRateLimit(),
  loginRateLimit(),
  validate([
    body('email').isEmail().withMessage('Email inválido'),
    body('password').notEmpty().withMessage('Contraseña requerida')
  ]),
  authController.login.bind(authController)
);

// Segundo paso del login (SUPERADMIN con MFA). Público: se autentica con el reto firmado.
router.post(
  '/login/mfa',
  loginIpRateLimit(),
  mfaRateLimit(),
  validate([
    body('challengeToken').isString().notEmpty().withMessage('Reto MFA requerido'),
    body('code').isString().trim().isLength({ min: 6, max: 20 }).withMessage('Código inválido')
  ]),
  authController.loginMfa.bind(authController)
);

router.get(
  '/me',
  authenticate,
  authController.getMe.bind(authController)
);

router.get(
  '/csrf',
  authenticate,
  authController.getCsrf.bind(authController)
);

router.post(
  '/logout',
  authController.logout.bind(authController)
);

router.get(
  '/mfa/status',
  authenticate,
  authorize('SUPERADMIN'),
  authController.getMfaStatus.bind(authController)
);

router.post(
  '/mfa/setup',
  authenticate,
  authorize('SUPERADMIN'),
  mfaRateLimit(),
  authController.setupMfa.bind(authController)
);

router.post(
  '/mfa/enable',
  authenticate,
  authorize('SUPERADMIN'),
  mfaRateLimit(),
  validate([
    body('code').isString().trim().isLength({ min: 6, max: 20 }).withMessage('Código inválido')
  ]),
  authController.enableMfa.bind(authController)
);

router.post(
  '/mfa/disable',
  authenticate,
  authorize('SUPERADMIN'),
  mfaRateLimit(),
  validate([
    body('password').isString().notEmpty().withMessage('Contraseña requerida'),
    body('code').isString().trim().isLength({ min: 6, max: 20 }).withMessage('Código inválido')
  ]),
  authController.disableMfa.bind(authController)
);

router.post(
  '/change-password',
  authenticate,
  validate([
    body('currentPassword').notEmpty().withMessage('La contraseña actual es requerida'),
    body('newPassword')
      .isLength({ min: 6 })
      .withMessage('La nueva contraseña debe tener al menos 6 caracteres')
  ]),
  authController.changePassword.bind(authController)
);

export default router;
