import { Router } from 'express';
import { BrandingController } from '../controllers/branding.controller';
import { authenticate, authorize, requireOrganization } from '../middleware/auth.middleware';
import { requireActiveSubscription } from '../middleware/subscription.middleware';
import { uploadBrandingFields, handleMulterError } from '../config/multer';
import { optimizeUploadedImages } from '../middleware/image-optimizer.middleware';

const router: Router = Router();
const brandingController = new BrandingController();

const brandingUpload = uploadBrandingFields([
  { name: 'logo', maxCount: 1 },
  { name: 'favicon', maxCount: 1 }
]);

// Público: el login necesita logo/colores de la plataforma antes de autenticarse.
router.get('/platform', brandingController.getPlatform.bind(brandingController));

// Solo SUPERADMIN puede personalizar la marca de la plataforma.
router.put(
  '/platform',
  authenticate,
  authorize('SUPERADMIN'),
  brandingUpload,
  handleMulterError,
  optimizeUploadedImages({ maxWidth: 1024, maxHeight: 1024, quality: 85, skipFields: ['favicon'] }),
  brandingController.updatePlatform.bind(brandingController)
);

// Branding de la organización autenticada.
router.get(
  '/',
  authenticate,
  requireOrganization,
  brandingController.getForOrganization.bind(brandingController)
);

router.put(
  '/',
  authenticate,
  requireOrganization,
  authorize('ADMINISTRADOR'),
  requireActiveSubscription,
  brandingUpload,
  handleMulterError,
  optimizeUploadedImages({ maxWidth: 1024, maxHeight: 1024, quality: 85, skipFields: ['favicon'] }),
  brandingController.updateForOrganization.bind(brandingController)
);

export default router;
