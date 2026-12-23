import { prisma } from '../src/db';
import { syncMarketPrices } from '../src/services/marketPriceSync';

try {
  const result = await syncMarketPrices();
  console.log(JSON.stringify(result));
  if (result.status === 'FAILED') process.exitCode = 1;
} catch {
  console.error('Sinkronisasi tidak dapat dimulai. Periksa migrasi dan koneksi database.');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
