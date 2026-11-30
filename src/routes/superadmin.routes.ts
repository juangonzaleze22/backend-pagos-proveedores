import { Router } from 'express';
import { OrganizacionController } from '../controllers/organizacion.controller';
import { SuscripcionController } from '../controllers/suscripcion.controller';
import { authenticate, authorize } from '../middleware/auth.middleware';
import { superadminIpAllowlist } from '../middleware/ip-allowlist.middleware';

const router: Router = Router();
const controller = new OrganizacionController();
const suscripcionController = new SuscripcionController();

router.use(superadminIpAllowlist(), authenticate, authorize('SUPERADMIN'));

router.get('/organizations', controller.list.bind(controller));
router.post('/organizations', controller.create.bind(controller));

router.get('/subscriptions', suscripcionController.listSubscriptions.bind(suscripcionController));
router.get('/subscriptions/payments', suscripcionController.listPayments.bind(suscripcionController));
router.post(
  '/subscriptions/payments/:id/approve',
  suscripcionController.approvePayment.bind(suscripcionController)
);
router.post(
  '/subscriptions/payments/:id/reject',
  suscripcionController.rejectPayment.bind(suscripcionController)
);

router.get('/organizations/:id', controller.getById.bind(controller));
router.get(
  '/organizations/:id/subscription',
  suscripcionController.getSuperadminOrganizationSubscription.bind(suscripcionController)
);
router.put(
  '/organizations/:id/subscription',
  suscripcionController.updateSuperadminOrganizationSubscription.bind(suscripcionController)
);
router.get(
  '/payment-methods',
  suscripcionController.listPlatformPaymentMethods.bind(suscripcionController)
);
router.put(
  '/payment-methods',
  suscripcionController.updatePaymentMethods.bind(suscripcionController)
);
router.get(
  '/platform-settings',
  suscripcionController.getPlatformSettings.bind(suscripcionController)
);
router.put(
  '/platform-settings',
  suscripcionController.updatePlatformSettings.bind(suscripcionController)
);
router.post(
  '/platform-settings/sync-rate',
  suscripcionController.syncBcvRate.bind(suscripcionController)
);
router.post(
  '/organizations/:id/users/:userId/reset-password',
  controller.resetUserPassword.bind(controller)
);
router.patch('/organizations/:id', controller.update.bind(controller));
router.patch('/organizations/:id/status', controller.updateStatus.bind(controller));

router.get('/organizations/:id/credentials', controller.credentials.bind(controller));
router.get('/organizations/:id/credentials.pdf', controller.credentialsPdf.bind(controller));
router.post(
  '/organizations/:id/admin/reset-credentials',
  controller.resetAdminCredentials.bind(controller)
);

export default router;
