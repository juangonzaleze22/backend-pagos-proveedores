import type { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

async function ensureRole(prisma: PrismaClient, nombre: string) {
  const existing = await prisma.rol.findUnique({ where: { nombre } });
  if (existing) {
    console.log(`ℹ️  Rol ya existe: ${nombre}`);
    return existing;
  }
  const created = await prisma.rol.create({ data: { nombre } });
  console.log(`✅ Rol creado: ${nombre}`);
  return created;
}

/**
 * Seed de roles, superadmin de plataforma y organización demo opcional.
 * Se ejecuta desde el arranque del server (RUN_SEED_ON_START=true) o desde prisma/seed.ts.
 */
export async function runSeed(prisma: PrismaClient): Promise<void> {
  console.log('🚀 Iniciando seed multi-organización...');

  const roles = await Promise.all([
    ensureRole(prisma, 'SUPERADMIN'),
    ensureRole(prisma, 'ADMINISTRADOR'),
    ensureRole(prisma, 'SUPERVISOR'),
    ensureRole(prisma, 'CAJERO')
  ]);

  const roleByName = new Map(roles.map((rol) => [rol.nombre, rol]));

  const defaultPassword = process.env.SEED_PASSWORD;
  if (!defaultPassword) {
    throw new Error('SEED_PASSWORD no está definida. Exporta SEED_PASSWORD antes de correr el seed.');
  }

  const weakSeedPassword =
    defaultPassword.length < 12 ||
    /^(test|admin|password|1234|qwerty|demo)/i.test(defaultPassword);
  if (process.env.NODE_ENV === 'production' && weakSeedPassword) {
    throw new Error(
      'SEED_PASSWORD es demasiado débil para producción (mínimo 12 caracteres y sin prefijos como test/admin).'
    );
  }
  if (weakSeedPassword) {
    console.warn('⚠️ SEED_PASSWORD es débil. No la uses en producción.');
  }

  const hashedPassword = await bcrypt.hash(defaultPassword, 12);

  const emailDomain = (process.env.SEED_EMAIL_DOMAIN || '')
    .trim()
    .replace(/^@/, '');

  const superadminEmail = `superadmin@${emailDomain}`;
  const existingSuperadmin = await prisma.usuario.findUnique({ where: { email: superadminEmail } });

  if (!existingSuperadmin) {
    await prisma.usuario.create({
      data: {
        email: superadminEmail,
        nombre: 'Superadmin',
        password: hashedPassword,
        rolId: roleByName.get('SUPERADMIN')!.id,
        organizacionId: null,
        activo: true
      }
    });
    console.log(`✅ Superadmin creado: ${superadminEmail}`);
  } else {
    console.log(`ℹ️  Superadmin ya existe: ${superadminEmail}`);
    if (process.env.SEED_UPDATE_PASSWORDS === 'true') {
      await prisma.usuario.update({
        where: { id: existingSuperadmin.id },
        data: {
          password: hashedPassword,
          rolId: roleByName.get('SUPERADMIN')!.id,
          organizacionId: null,
          activo: true
        }
      });
      console.log('🔄 Contraseña de superadmin actualizada');
    }
  }

  const platformBranding = await prisma.platformBrandingConfig.findFirst();
  if (!platformBranding) {
    await prisma.platformBrandingConfig.create({ data: {} });
    console.log('✅ Branding de plataforma creado');
  } else {
    console.log('ℹ️  Branding de plataforma ya existe');
  }

  if (process.env.SEED_DEMO_ORGANIZATION === 'true') {
    let demoOrg = await prisma.organizacion.findFirst({
      where: { nombre: 'Organización Demo' }
    });

    if (!demoOrg) {
      demoOrg = await prisma.organizacion.create({
        data: { nombre: 'Organización Demo', emailContacto: `demo@${emailDomain}` }
      });
      console.log('✅ Organización demo creada');
    } else {
      console.log('ℹ️  Organización demo ya existe');
    }

    const existingBranding = await prisma.brandingConfig.findUnique({
      where: { organizacionId: demoOrg.id }
    });
    if (!existingBranding) {
      await prisma.brandingConfig.create({
        data: {
          organizacionId: demoOrg.id,
          appName: 'Organización Demo',
          companyName: 'Organización Demo',
          footerText: `© ${new Date().getFullYear()} Organización Demo.`
        }
      });
      console.log('✅ Branding de organización demo creado');
    }

    const demoUsers = [
      { email: `admin@${emailDomain}`, nombre: 'Administrador Demo', rol: 'ADMINISTRADOR' },
      { email: `supervisor@${emailDomain}`, nombre: 'Supervisor Demo', rol: 'SUPERVISOR' },
      { email: `cajero1@${emailDomain}`, nombre: 'Cajero Demo 1', rol: 'CAJERO' }
    ];

    for (const demoUser of demoUsers) {
      const existing = await prisma.usuario.findUnique({ where: { email: demoUser.email } });
      if (!existing) {
        const created = await prisma.usuario.create({
          data: {
            email: demoUser.email,
            nombre: demoUser.nombre,
            password: hashedPassword,
            rolId: roleByName.get(demoUser.rol)!.id,
            organizacionId: demoOrg.id,
            activo: true
          }
        });
        if (demoUser.rol === 'ADMINISTRADOR' && !demoOrg.adminUsuarioId) {
          await prisma.organizacion.update({
            where: { id: demoOrg.id },
            data: { adminUsuarioId: created.id }
          });
        }
        console.log(`✅ Usuario demo creado: ${demoUser.email} (${demoUser.rol})`);
      } else {
        console.log(`ℹ️  Usuario demo ya existe: ${demoUser.email}`);
      }
    }
  }

  console.log('\n✅ Seed completado');
  console.log(`   Superadmin: ${superadminEmail}`);
  console.log('   Contraseña: la definida en SEED_PASSWORD.');
  if (process.env.SEED_DEMO_ORGANIZATION === 'true') {
    console.log(`   Admin demo: admin@${emailDomain}`);
  }
}
