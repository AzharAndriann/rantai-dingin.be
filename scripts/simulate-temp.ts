import { z } from 'zod';

const args = z
  .tuple([
    z.string().min(1),
    z.coerce.number().min(-60).max(80),
    z.coerce.number().int().min(1).max(10000),
    z.coerce.number().min(0.1).max(3600),
  ])
  .safeParse(process.argv.slice(2));
if (!args.success) {
  console.error('Pemakaian: bun run sim:suhu <roomId> <tempC> <jumlah> <intervalDetik>');
  process.exit(1);
}
const key = process.env.DEVICE_API_KEY;
if (!key) throw new Error('Isi DEVICE_API_KEY di .env.');
const [roomId, tempC, count, interval] = args.data;
const baseUrl = process.env.API_BASE_URL ?? `http://localhost:${process.env.PORT ?? '3000'}`;
for (let i = 0; i < count; i++) {
  const response = await fetch(`${baseUrl}/api/ingest/temperature`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-key': key },
    body: JSON.stringify({ room_id: roomId, temp_c: tempC, source: 'simulator' }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Ingest gagal (${response.status}): ${await response.text()}`);
  console.log(`[${i + 1}/${count}] ${tempC}°C: ${await response.text()}`);
  if (i + 1 < count) await Bun.sleep(interval * 1000);
}
