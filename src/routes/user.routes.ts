import { Router } from 'express';
import { UserController } from '../controllers/user.controller';
import { requireActiveSubscription } from '../middleware/subscription.middleware';
import { authenticate, authorize, requireOrganization } from '../middleware/auth.middleware';

const router: Router = Router();
const userController = new UserController();

router.use(authenticate, requireOrganization, requireActiveSubscription);

// GET /api/users?role=CAJERO - Lista usuarios de la organización (opcionalmente por rol).
router.get(
  '/',
  authorize('ADMINISTRADOR', 'SUPERVISOR', 'CAJERO'),
  userController.getUsers.bind(userController)
);

router.post(
  '/',
  authorize('ADMINISTRADOR'),
  userController.createUser.bind(userController)
);

router.patch(
  '/:id',
  authorize('ADMINISTRADOR'),
  userController.updateUser.bind(userController)
);

router.post(
  '/:id/reset-password',
  authorize('ADMINISTRADOR'),
  userController.resetPassword.bind(userController)
);

export default router;
