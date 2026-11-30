import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { RequestHandler } from 'express';
import { env } from './env';

// Crear directorio base si no existe
if (!fs.existsSync(env.UPLOAD_PATH)) {
  fs.mkdirSync(env.UPLOAD_PATH, { recursive: true });
}

function ensureDir(dir: string): string {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/** Carpeta privada por organización: uploads/org-<id>/<sub> */
export function organizationUploadDir(
  organizacionId: number | null | undefined,
  subfolder: 'receipt' | 'invoice' | 'branding' | 'subscription'
): string {
  const scope = organizacionId ? `org-${organizacionId}` : 'unscoped';
  return ensureDir(path.join(env.UPLOAD_PATH, scope, subfolder));
}

/** Branding de plataforma (sin organización). */
export function platformBrandingDir(): string {
  return ensureDir(path.join(env.UPLOAD_PATH, 'platform', 'branding'));
}

/** Carpeta de branding según el usuario autenticado. */
export function brandingUploadDirForRequest(req: any): string {
  const organizacionId = req?.user?.organizacionId as number | null | undefined;
  if (organizacionId) {
    return organizationUploadDir(organizacionId, 'branding');
  }
  return platformBrandingDir();
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Guardar comprobantes en la carpeta privada de la organización
    const organizacionId = (req as any)?.user?.organizacionId as number | null | undefined;
    cb(null, organizationUploadDir(organizacionId, 'receipt'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

// Extensiones aceptadas por cada MIME. Evita que un archivo con MIME de imagen
// pero extensión .html/.svg (posible stored XSS) se guarde y se sirva público.
const MIME_EXTENSIONS: Record<string, string[]> = {
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'application/pdf': ['.pdf'],
  'application/msword': ['.doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
};

function extensionMatchesMime(file: Express.Multer.File): boolean {
  const allowed = MIME_EXTENSIONS[file.mimetype];
  if (!allowed) return false;
  const ext = path.extname(file.originalname).toLowerCase();
  return allowed.includes(ext);
}

const fileFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  // Tipos de archivo permitidos (ajusta según tus necesidades)
  const allowedMimes = Object.keys(MIME_EXTENSIONS);

  if (allowedMimes.includes(file.mimetype) && extensionMatchesMime(file)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        `Tipo de archivo no permitido. Tipos permitidos: ${allowedMimes.join(', ')} ` +
          `con su extensión correspondiente.`
      )
    );
  }
};

export const upload = multer({
  storage: storage,
  limits: {
    fileSize: env.MAX_FILE_SIZE, // Tamaño máximo en bytes
  },
  fileFilter: fileFilter,
});

// ===== Facturas de pedidos/deudas =====
const invoiceStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const organizacionId = (req as any)?.user?.organizacionId as number | null | undefined;
    cb(null, organizationUploadDir(organizacionId, 'invoice'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'invoice-' + uniqueSuffix + path.extname(file.originalname));
  }
});

export const uploadInvoice = multer({
  storage: invoiceStorage,
  limits: {
    fileSize: env.MAX_FILE_SIZE,
  },
  fileFilter: fileFilter,
});

// ===== Imágenes de marca (logo / favicon) =====
// ===== Comprobantes de pago de suscripción =====
const subscriptionStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const organizacionId = (req as any)?.user?.organizacionId as number | null | undefined;
    cb(null, organizationUploadDir(organizacionId, 'subscription'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'subscription-' + uniqueSuffix + path.extname(file.originalname));
  }
});

export const uploadSubscription = multer({
  storage: subscriptionStorage,
  limits: {
    fileSize: env.MAX_FILE_SIZE
  },
  fileFilter: fileFilter
});

export const uploadSubscriptionMultiple = (fieldName: string, maxCount = 3): RequestHandler =>
  uploadSubscription.array(fieldName, maxCount) as unknown as RequestHandler;

const brandingStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, brandingUploadDirForRequest(req));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const imageOnlyFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedMimes = ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'];

  // .ico: algunos navegadores lo envían como application/octet-stream.
  if (ext === '.ico') {
    if (file.mimetype === 'application/octet-stream' || allowedMimes.includes(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error('Tipo de archivo no permitido. Usa PNG, JPG, WEBP o ICO.'));
    return;
  }

  if (allowedMimes.includes(file.mimetype) && extensionMatchesMime(file)) {
    cb(null, true);
  } else {
    cb(new Error('Tipo de archivo no permitido. Usa PNG, JPG, WEBP o ICO.'));
  }
};

export const uploadBranding = multer({
  storage: brandingStorage,
  limits: {
    fileSize: env.MAX_FILE_SIZE,
  },
  fileFilter: imageOnlyFilter,
});

export const uploadBrandingFields = (fields: multer.Field[]): RequestHandler =>
  uploadBranding.fields(fields) as unknown as RequestHandler;

// Middleware para manejar errores de Multer
export const handleMulterError = (err: any, req: any, res: any, next: any) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        message: `El archivo excede el tamaño máximo permitido (${env.MAX_FILE_SIZE / 1024 / 1024}MB)`
      });
    }
    return res.status(400).json({
      success: false,
      message: `Error al subir archivo: ${err.message}`
    });
  }
  if (err) {
    return res.status(400).json({
      success: false,
      message: err.message || 'Error al procesar el archivo'
    });
  }
  next();
};

// Configuraciones específicas (as unknown as RequestHandler evita conflicto entre @types/express y @types/multer)
export const uploadSingle = (fieldName: string): RequestHandler => upload.single(fieldName) as unknown as RequestHandler;
export const uploadMultiple = (fieldName: string, maxCount?: number): RequestHandler => upload.array(fieldName, maxCount) as unknown as RequestHandler;
export const uploadFields = (fields: multer.Field[]): RequestHandler => upload.fields(fields) as unknown as RequestHandler;
export const uploadInvoiceMultiple = (fieldName: string, maxCount?: number): RequestHandler => uploadInvoice.array(fieldName, maxCount) as unknown as RequestHandler;

