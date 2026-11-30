/**
 * Backfill local: garantiza que cada organización existente tenga
 * 1 ADMINISTRADOR, 1 SUPERVISOR y 2 CAJEROS, y guarda sus credenciales
 * iniciales cifradas para que el PDF de onboarding siga siendo descargable.
 *
 * Uso: npx ts-node src/scripts/backfill-org-teams.ts
 */
import '../config/env';
import prisma from '../config/database';
import * as bcrypt from 'bcryptjs';
import { generateTemporaryPassword, encryptSecret, decryptSecret } from '../utils/credentialsCrypto';

async function uniqueEmail(localBase: string, domain: string, orgId: number): Promise<string> {
  let candidate = `${localBase}@${domain}`;
  if (await prisma.usuario.findUnique({ where: { email: candidate } })) {
    candidate = `${localBase}.org${orgId}@${domain}`;
  }
  if (await prisma.usuario.findUnique({ where: { email: candidate } })) {
    candidate = `${localBase}.${Date.now()}@${domain}`;
  }
  return candidate;
}

function slugify(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 24) || 'org'
  );
}

async function main() {
  const roles = await prisma.rol.findMany({
    where: { nombre: { in: ['ADMINISTRADOR', 'SUPERVISOR', 'CAJERO'] } }
  });
  const roleMap = new Map<string, any>(roles.map((rol: any) => [rol.nombre, rol] as [string, any]));
  const adminRole = roleMap.get('ADMINISTRADOR');
  const supervisorRole = roleMap.get('SUPERVISOR');
  const cajeroRole = roleMap.get('CAJERO');

  if (!adminRole || !supervisorRole || !cajeroRole) {
    throw new Error('Faltan roles base. Ejecuta el seed primero.');
  }

  const organizations = await prisma.organizacion.findMany({
    include: {
      adminUsuario: true,
      usuarios: { include: { rol: true } }
    }
  });

  for (const org of organizations) {
    if (org.onboardingCredencialesEnc) {
      console.log(`ℹ️  ${org.nombre}: ya tiene credenciales de equipo, se omite.`);
      continue;
    }

    const admin =
      org.adminUsuario ||
      org.usuarios.find((user: any) => user.rol.nombre === 'ADMINISTRADOR');

    if (!admin) {
      console.log(`⚠️  ${org.nombre}: no tiene administrador, se omite.`);
      continue;
    }

    const adminPassword = org.adminCredencialesEnc
      ? decryptSecret(org.adminCredencialesEnc)
      : generateTemporaryPassword();

    if (!org.adminCredencialesEnc) {
      await prisma.usuario.update({
        where: { id: admin.id },
        data: { password: await bcrypt.hash(adminPassword, 10) }
      });
    }

    const domain = admin.email.split('@')[1] || 'example.com';
    const slug = slugify(org.nombre);

    const existingNonAdmin = org.usuarios.filter((user: any) => user.id !== admin.id);
    const hasSupervisor = existingNonAdmin.some((user: any) => user.rol.nombre === 'SUPERVISOR');
    const cashierCount = existingNonAdmin.filter((user: any) => user.rol.nombre === 'CAJERO').length;

    const createdCredentials: {
      nombre: string;
      email: string;
      rolNombre: 'ADMINISTRADOR' | 'SUPERVISOR' | 'CAJERO';
      temporaryPassword: string;
    }[] = [];

    if (!hasSupervisor) {
      const email = await uniqueEmail(`supervisor.${slug}`, domain, org.id);
      const password = generateTemporaryPassword();
      await prisma.usuario.create({
        data: {
          email,
          nombre: 'Supervisor',
          password: await bcrypt.hash(password, 10),
          rolId: supervisorRole.id,
          organizacionId: org.id,
          activo: true
        }
      });
      createdCredentials.push({
        nombre: 'Supervisor',
        email,
        rolNombre: 'SUPERVISOR',
        temporaryPassword: password
      });
    }

    for (let i = cashierCount; i < 2; i += 1) {
      const email = await uniqueEmail(`cajero${i + 1}.${slug}`, domain, org.id);
      const password = generateTemporaryPassword();
      await prisma.usuario.create({
        data: {
          email,
          nombre: `Cajero ${i + 1}`,
          password: await bcrypt.hash(password, 10),
          rolId: cajeroRole.id,
          organizacionId: org.id,
          activo: true
        }
      });
      createdCredentials.push({
        nombre: `Cajero ${i + 1}`,
        email,
        rolNombre: 'CAJERO',
        temporaryPassword: password
      });
    }

    // Credenciales finales: admin + todos los usuarios no admin.
    // Para los no admin existentes se genera una nueva temporal para poder incluirla en el PDF.
    const finalUsers = await prisma.usuario.findMany({
      where: { organizacionId: org.id },
      include: { rol: true },
      orderBy: { id: 'asc' }
    });

    const credentialsToStore: typeof createdCredentials = [];

    for (const user of finalUsers) {
      if (user.id === admin.id) {
        credentialsToStore.push({
          nombre: admin.nombre,
          email: admin.email,
          rolNombre: 'ADMINISTRADOR',
          temporaryPassword: adminPassword
        });
        continue;
      }

      const created = createdCredentials.find((cred) => cred.email === user.email);
      if (created) {
        credentialsToStore.push(created);
        continue;
      }

      const password = generateTemporaryPassword();
      await prisma.usuario.update({
        where: { id: user.id },
        data: { password: await bcrypt.hash(password, 10) }
      });
      credentialsToStore.push({
        nombre: user.nombre,
        email: user.email,
        rolNombre: user.rol.nombre as 'ADMINISTRADOR' | 'SUPERVISOR' | 'CAJERO',
        temporaryPassword: password
      });
    }

    await prisma.organizacion.update({
      where: { id: org.id },
      data: {
        adminCredencialesEnc: encryptSecret(adminPassword),
        onboardingCredencialesEnc: encryptSecret(JSON.stringify(credentialsToStore))
      }
    });

    console.log(`✅ ${org.nombre}: equipo completo (${credentialsToStore.length} usuarios).`);
  }
}

main()
  .catch((error) => {
    console.error('❌ Error en backfill:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
