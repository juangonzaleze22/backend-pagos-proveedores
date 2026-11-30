import path from 'path';
import fs from 'fs';
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { Writable } from 'stream';
import { env } from '../config/env';

export interface OnboardingPdfBranding {
  companyName?: string;
  logoPath?: string | null;
  primaryColor?: string;
  accentColor?: string;
}

export interface OnboardingPdfUser {
  nombre: string;
  email: string;
  rolNombre: string;
  temporaryPassword: string;
}

export interface OnboardingPdfData {
  organizacionNombre: string;
  adminNombre: string;
  adminEmail: string;
  temporaryPassword: string;
  loginUrl: string;
  createdAt: Date;
  usuarios?: OnboardingPdfUser[];
  branding?: OnboardingPdfBranding;
}

function isFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveUploadedLogo(logoPath?: string | null): string | null {
  if (!logoPath) return null;
  let value = logoPath.trim();
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname;
    } catch {
      // continuar con el valor original
    }
  }

  const candidates: string[] = [];
  if (path.isAbsolute(value)) candidates.push(value);

  const relative = value.replace(/^\/?uploads\//i, '').replace(/^\/+/, '');
  candidates.push(
    path.join(env.UPLOAD_PATH, relative),
    path.resolve(env.UPLOAD_PATH, relative),
    path.join(process.cwd(), 'uploads', relative),
    path.join(__dirname, '..', '..', 'uploads', relative)
  );

  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

function defaultLogoPath(): string | null {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'logo.png'),
    path.join(process.cwd(), 'dist', 'assets', 'logo.png'),
    path.join(process.cwd(), 'src', 'assets', 'logo.png'),
    path.join(process.cwd(), 'assets', 'image', 'logo.png'),
    path.join(process.cwd(), 'assets', 'logo.png')
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

async function loadLogo(branding?: OnboardingPdfBranding): Promise<Buffer | null> {
  const candidates = [resolveUploadedLogo(branding?.logoPath), defaultLogoPath()].filter(
    (value): value is string => !!value
  );

  for (const candidate of candidates) {
    try {
      return await sharp(candidate).png().toBuffer();
    } catch {
      // intentar con el siguiente
    }
  }
  return null;
}

function readableText(backgroundHex: string): string {
  const value = backgroundHex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.55 ? '#111827' : '#ffffff';
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('es-VE', {
    timeZone: 'America/Caracas',
    day: '2-digit',
    month: 'long',
    year: 'numeric'
  });
}

/**
 * Genera el PDF de bienvenida con las credenciales del administrador principal.
 * El documento es re-descargable por el superadmin mientras la contraseña temporal siga vigente.
 */
export async function generateOnboardingPdf(
  data: OnboardingPdfData,
  stream: Writable
): Promise<void> {
  const primary = data.branding?.primaryColor || '#1e3a5f';
  const accent = data.branding?.accentColor || '#2b6cb0';
  const onPrimary = readableText(primary);

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 48, bottom: 48, left: 52, right: 52 },
    info: {
      Title: `Acceso a ${data.organizacionNombre}`,
      Author: data.branding?.companyName || 'Plataforma de Pagos',
      Subject: 'Credenciales de acceso'
    }
  });

  doc.pipe(stream);

  const pageWidth = doc.page.width;
  const marginLeft = 52;
  const contentWidth = pageWidth - marginLeft * 2;

  // Banda superior
  doc.rect(0, 0, pageWidth, 132).fill(primary);

  const logo = await loadLogo(data.branding);
  if (logo) {
    doc.image(logo, marginLeft, 30, { fit: [150, 52], valign: 'center' });
  } else {
    doc
      .fillColor(onPrimary)
      .font('Helvetica-Bold')
      .fontSize(18)
      .text(data.branding?.companyName || 'Plataforma de Pagos', marginLeft, 46, {
        width: contentWidth
      });
  }

  doc
    .fillColor(onPrimary)
    .font('Helvetica')
    .fontSize(10)
    .text('CREDENCIALES DE ACCESO', marginLeft, 96, { characterSpacing: 1.2 });

  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(22)
    .text('Bienvenido a la plataforma', marginLeft, 168, { width: contentWidth });

  doc
    .fillColor('#4b5563')
    .font('Helvetica')
    .fontSize(11)
    .text(
      `Se ha creado la organización "${data.organizacionNombre}". Usa las siguientes credenciales para ingresar y comenzar a registrar proveedores, deudas y pagos.`,
      marginLeft,
      202,
      { width: contentWidth, lineGap: 3 }
    );

  const usuarios: OnboardingPdfUser[] =
    data.usuarios && data.usuarios.length > 0
      ? data.usuarios
      : [
          {
            nombre: data.adminNombre,
            email: data.adminEmail,
            rolNombre: 'ADMINISTRADOR',
            temporaryPassword: data.temporaryPassword
          }
        ];

  // Caja de datos de la organización
  let y = 262;
  doc.roundedRect(marginLeft, y, contentWidth, 78, 8).fillAndStroke('#f9fafb', '#e5e7eb');
  doc
    .fillColor('#6b7280')
    .font('Helvetica')
    .fontSize(9)
    .text('ORGANIZACIÓN', marginLeft + 16, y + 14, { characterSpacing: 0.8 });
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(14)
    .text(data.organizacionNombre, marginLeft + 16, y + 30, { width: contentWidth - 32 });
  doc
    .fillColor('#6b7280')
    .font('Helvetica')
    .fontSize(9)
    .text(
      `Emitido el ${formatDate(data.createdAt)} · ${usuarios.length} usuario(s) generado(s)`,
      marginLeft + 16,
      y + 54
    );

  // Tabla de credenciales iniciales
  y = 360;
  const tableHeight = 58 + usuarios.length * 34;
  doc.roundedRect(marginLeft, y, contentWidth, tableHeight, 8).fill('#ffffff').stroke('#d1d5db');

  doc
    .fillColor(accent)
    .font('Helvetica-Bold')
    .fontSize(12)
    .text('Credenciales iniciales de acceso', marginLeft + 16, y + 16);

  const colRol = marginLeft + 16;
  const colNombre = colRol + 68;
  const colEmail = colNombre + 82;
  const colPass = colEmail + 190;

  let rowY = y + 42;
  doc.fillColor('#6b7280').font('Helvetica-Bold').fontSize(7.5);
  doc.text('ROL', colRol, rowY, { characterSpacing: 0.5 });
  doc.text('NOMBRE', colNombre, rowY, { characterSpacing: 0.5 });
  doc.text('EMAIL', colEmail, rowY, { characterSpacing: 0.5 });
  doc.text('CONTRASEÑA', colPass, rowY, { characterSpacing: 0.5 });
  rowY += 14;

  usuarios.forEach((usuario, index) => {
    if (index % 2 === 0) {
      doc.rect(marginLeft + 8, rowY - 3, contentWidth - 16, 30).fill('#f9fafb');
    }
    doc
      .fillColor('#374151')
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .text(usuario.rolNombre, colRol, rowY + 5, { width: 64 });
    doc
      .fillColor('#111827')
      .font('Helvetica')
      .fontSize(8)
      .text(usuario.nombre, colNombre, rowY + 5, { width: 78 });
    doc
      .fillColor('#374151')
      .font('Helvetica')
      .fontSize(7.5)
      .text(usuario.email, colEmail, rowY + 5, { width: 186 });
    doc
      .fillColor('#111827')
      .font('Courier-Bold')
      .fontSize(8)
      .text(usuario.temporaryPassword, colPass, rowY + 5, { width: 150 });
    rowY += 34;
  });

  // URL de acceso
  y = 360 + tableHeight + 20;
  doc.roundedRect(marginLeft, y, contentWidth, 54, 8).fill('#eff6ff').stroke('#dbeafe');
  doc.fillColor('#1e40af').font('Helvetica-Bold').fontSize(9).text('URL DE ACCESO', marginLeft + 16, y + 12);
  doc
    .fillColor('#1d4ed8')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text(data.loginUrl, marginLeft + 16, y + 28, {
      width: contentWidth - 32,
      link: data.loginUrl,
      underline: true
    });

  // Nota de confidencialidad
  const footerY = doc.page.height - 88;
  doc.roundedRect(marginLeft, footerY, contentWidth, 44, 6).fill('#fef3c7');
  doc
    .fillColor('#92400e')
    .font('Helvetica-Bold')
    .fontSize(9)
    .text('Documento confidencial', marginLeft + 14, footerY + 10);
  doc
    .fillColor('#92400e')
    .font('Helvetica')
    .fontSize(8)
    .text(
      'Las contraseñas son temporales. Al iniciar sesión por primera vez deberás cambiarla. No compartas este documento. Si se pierde, solicita un restablecimiento al administrador de la plataforma.',
      marginLeft + 14,
      footerY + 23,
      { width: contentWidth - 28 }
    );

  // Segunda página: pasos de uso
  doc.addPage();

  doc.rect(0, 0, pageWidth, 84).fill(primary);
  doc
    .fillColor(onPrimary)
    .font('Helvetica-Bold')
    .fontSize(16)
    .text('Primeros pasos', marginLeft, 32, { width: contentWidth });

  let stepY = 130;
  doc
    .fillColor('#4b5563')
    .font('Helvetica')
    .fontSize(10)
    .text(
      'Sigue estas recomendaciones para comenzar a operar con tu organización en la plataforma.',
      marginLeft,
      stepY,
      { width: contentWidth, lineGap: 3 }
    );

  stepY += 38;

  const steps = [
    'Ingresa a la URL de acceso con el correo y la contraseña temporal de tu usuario.',
    'La primera vez que inicies sesión, el sistema te pedirá cambiar la contraseña temporal. Define una nueva contraseña personal.',
    'Registra tus proveedores y sus cuentas de pago.',
    'Comienza a cargar deudas, pedidos y pagos. Cada organización mantiene sus datos aislados.',
    'El administrador puede crear, editar y desactivar usuarios desde la sección Usuarios.',
    'Si olvidas tu contraseña, contacta al administrador de la plataforma para restablecerla.'
  ];

  steps.forEach((step, index) => {
    doc.circle(marginLeft + 7, stepY + 5, 8).fill(primary);
    doc
      .fillColor(onPrimary)
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(String(index + 1), marginLeft + 4.5, stepY + 2.5, { width: 12, align: 'center' });

    doc
      .fillColor('#374151')
      .font('Helvetica')
      .fontSize(10)
      .text(step, marginLeft + 24, stepY, { width: contentWidth - 24, lineGap: 2 });

    stepY += 38;
  });

  // Roles generados
  stepY += 10;
  doc.roundedRect(marginLeft, stepY, contentWidth, 124, 8).fill('#f9fafb').stroke('#e5e7eb');
  doc
    .fillColor('#111827')
    .font('Helvetica-Bold')
    .fontSize(11)
    .text('Equipo inicial', marginLeft + 16, stepY + 14);
  doc
    .fillColor('#6b7280')
    .font('Helvetica')
    .fontSize(9)
    .text(
      'Administrador: acceso total a la organización y gestión de usuarios.\nSupervisor: operación de proveedores, deudas, pagos y reportes.\nCajeros: registro y consulta de pagos según los permisos del sistema.',
      marginLeft + 16,
      stepY + 34,
      { width: contentWidth - 32, lineGap: 4 }
    );

  doc
    .fillColor('#9ca3af')
    .font('Helvetica')
    .fontSize(8)
    .text(
      `${data.branding?.companyName || 'Plataforma de Pagos'} · ${formatDate(new Date())}`,
      marginLeft,
      doc.page.height - 38,
      { width: contentWidth, align: 'center' }
    );

  doc.end();
}
