import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import { logger } from './utils/logger';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { apiRateLimit } from './middleware/rate-limit.middleware';
import { csrfProtection } from './middleware/csrf.middleware';
import { env } from './config/env';
import routes from './routes';

const app: Application = express();

// Necesario para obtener la IP real (rate limiting) detrás de proxies/hosting.
function resolveTrustProxy(value: string): boolean | number | string {
  const raw = (value || '').trim();
  if (raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  return raw; // lista de IPs/subredes de confianza
}
app.set('trust proxy', resolveTrustProxy(env.TRUST_PROXY));

// CORS - Lista blanca explícita. Sin orígenes configurados en producción no se
// permite cross-origin (las peticiones sin Origin, como curl o mismo origen, sí).
const allowedOrigins = env.CORS_ORIGINS;
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    if (allowedOrigins.includes('*') && env.NODE_ENV !== 'production') {
      return callback(null, true);
    }
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-CSRF-Token'],
  exposedHeaders: ['Content-Range', 'X-Content-Range']
}));

// Middleware de seguridad (configurado para no bloquear CORS)
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginEmbedderPolicy: false
}));

// Body parser (solo para JSON, FormData lo maneja Multer)
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Archivos públicos: solo imágenes de marca. Comprobantes y facturas se sirven
// mediante endpoints con token firmado para evitar acceso cruzado entre organizaciones.
app.use('/uploads', (req, res, next) => {
  const cleanPath = decodeURIComponent(req.path).replace(/\\/g, '/');
  const isPublicBranding =
    /^\/(platform|org-\d+)\/branding\/[^/]+$/.test(cleanPath) ||
    /^\/branding\/[^/]+$/.test(cleanPath);

  if (!isPublicBranding) {
    return res.status(404).json({ success: false, message: 'Archivo no disponible' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  next();
});
app.use('/uploads', express.static(path.resolve(env.UPLOAD_PATH), { maxAge: '1d' }));

// Logging de requests (sin bodies ni cabeceras sensibles).
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.path}`);
  next();
});

// Ruta raíz (evita 404 cuando alguien visita /)
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'API de pagos a proveedores exampleee',
    health: '/health',
    api: '/api'
  });
});

// Favicon: responde 204 para no llenar logs de 404
app.get('/favicon.ico', (req, res) => res.status(204).end());

// Ruta de salud (sin autenticación)
app.get('/health', (req, res) => {
  res.json({
    success: true,
    message: 'API funcionando correctamente',
    timestamp: new Date().toISOString()
  });
});

// Límite general de peticiones por IP para toda la API.
app.use('/api', apiRateLimit());

// Protección CSRF para sesiones basadas en cookie (double-submit).
app.use('/api', csrfProtection());

// Rutas de la API
app.use('/api', routes);

// Manejo de errores (debe ir al final)
app.use(notFoundHandler);
app.use(errorHandler);

export default app;

