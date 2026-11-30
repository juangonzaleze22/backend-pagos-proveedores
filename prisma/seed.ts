import { PrismaClient } from '@prisma/client';
import { runSeed } from '../src/scripts/seed';

const prisma = new PrismaClient();

runSeed(prisma)
  .catch((error) => {
    console.error('❌ Error en seed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
