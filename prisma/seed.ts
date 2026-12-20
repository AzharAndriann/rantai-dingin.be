import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';

const settings = z
  .object({
    SEED_MANAGER_EMAIL: z.email().default('manager@segarlaut.local'),
    SEED_STAFF_EMAIL: z.email().default('staff@segarlaut.local'),
    SEED_PASSWORD: z
      .string()
      .min(12, 'Set SEED_PASSWORD (minimal 12 karakter) di .env sebelum seed.'),
  })
  .parse(process.env);

const db = new PrismaClient();
try {
  const coop = await db.cooperative.upsert({
    where: { id: 'demo-coop' },
    update: {},
    create: { id: 'demo-coop', name: 'Koperasi SegarLaut Demo' },
  });
  const passwordHash = await Bun.password.hash(settings.SEED_PASSWORD, { algorithm: 'argon2id' });
  for (const account of [
    {
      id: 'demo-manager',
      email: settings.SEED_MANAGER_EMAIL.toLowerCase(),
      name: 'Pengelola Demo',
      role: 'MANAGER' as const,
    },
    {
      id: 'demo-staff',
      email: settings.SEED_STAFF_EMAIL.toLowerCase(),
      name: 'Staf Demo',
      role: 'STAFF' as const,
    },
  ]) {
    await db.user.upsert({
      where: { email: account.email },
      update: {},
      create: { ...account, coopId: coop.id, passwordHash },
    });
  }
  for (const species of [
    {
      id: 'demo-tuna',
      name: 'Tuna',
      baseShelfLifeHours: 72,
      maxSafeTempC: 4,
      accelerationPerDegC: 0.5,
      referencePricePerKg: 45000,
    },
    {
      id: 'demo-kembung',
      name: 'Kembung',
      baseShelfLifeHours: 48,
      maxSafeTempC: 4,
      accelerationPerDegC: 0.6,
      referencePricePerKg: 30000,
    },
    {
      id: 'demo-tongkol',
      name: 'Tongkol',
      baseShelfLifeHours: 60,
      maxSafeTempC: 4,
      accelerationPerDegC: 0.5,
      referencePricePerKg: 35000,
    },
  ])
    await db.fishSpecies.upsert({ where: { name: species.name }, update: {}, create: species });
  const room = await db.room.upsert({
    where: { id: 'demo-room' },
    update: {},
    create: {
      id: 'demo-room',
      coopId: coop.id,
      name: 'Cold Storage A',
      idealTempC: 0,
      maxTempC: 4,
    },
  });
  const species = await db.fishSpecies.findUniqueOrThrow({ where: { name: 'Tuna' } });
  await db.batch.upsert({
    where: { code: 'DEMO-TUNA-001' },
    update: {},
    create: {
      id: 'demo-batch',
      code: 'DEMO-TUNA-001',
      coopId: coop.id,
      speciesId: species.id,
      roomId: room.id,
      fishermanName: 'Pak Budi',
      weightKg: 50,
      receivedAt: new Date(Date.now() - 48 * 3600000),
      remainingHours: 24,
      confidence: 'LOW',
    },
  });
  await db.temperatureReading.upsert({
    where: { id: 'demo-initial-reading' },
    update: {},
    create: { id: 'demo-initial-reading', roomId: room.id, tempC: 1, source: 'seed' },
  });
  await db.buyer.upsert({
    where: { id: 'demo-buyer' },
    update: {},
    create: {
      id: 'demo-buyer',
      coopId: coop.id,
      name: 'Pembeli Demo',
      contact: 'demo-only',
      interestedSpecies: [species.id, species.name],
      offeredPricePerKg: 40000,
    },
  });
  console.log('Seed selesai. Koperasi: demo-coop; ruang: demo-room; batch: demo-batch.');
  console.log(
    `Login pengelola: ${settings.SEED_MANAGER_EMAIL}; staf: ${settings.SEED_STAFF_EMAIL}. Password sesuai SEED_PASSWORD di .env.`,
  );
  console.log('Umur simpan, harga, dan pembeli adalah data demo; perlu validasi dosen THP IPB.');
} catch (error) {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2021', 'P2022'].includes(error.code)
  ) {
    console.error(
      'Skema database belum sesuai dengan kode. Jalankan bun run db:deploy sebelum bun run db:seed. Gunakan file --env-file yang sama untuk kedua perintah.',
    );
    process.exitCode = 1;
  } else {
    throw error;
  }
} finally {
  await db.$disconnect();
}
