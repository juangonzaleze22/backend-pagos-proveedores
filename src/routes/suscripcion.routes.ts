import { Router } from 'express';
import { SuscripcionController } from '../controllers/suscripcion.controller';
import { authenticate, authorize, requireOrganization } from '../middleware/auth.middleware';
import { uploadSubscriptionMultiple, handleMulterError } from '../config/multer';

const router: Router = Router();
const controller = new SuscripcionController();

// Público con token firmado (para vista de comprobantes)
router.get('/proof/:paymentId/:filename', controller.getProof.bind(controller));

// Público: la landing muestra el precio del plan configurado por el superadmin.
router.get('/plan', controller.getPublicPlan.bind(controller));

router.use(authenticate, requireOrganization);

router.get('/', controller.getOrganizationSubscription.bind(controller));

router.get('/bcv-rate', controller.getBcvRate.bind(controller));

router.get(
  '/payments',
  authorize('ADMINISTRADOR', 'SUPERVISOR'),
  controller.listOrganizationPayments.bind(controller)
);

router.post(
  '/payments',
  authorize('ADMINISTRADOR'),
  uploadSubscriptionMultiple('comprobantes', 3),
  handleMulterError,
  controller.createPayment.bind(controller)
);

export default router;
