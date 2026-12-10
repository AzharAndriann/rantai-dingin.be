import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { buildApp } from '../../src/app';

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  app = await buildApp({ logger: false });
});
afterAll(async () => {
  await app?.close();
});

describe('HTTP dan OpenAPI tanpa database', () => {
  it('health dan header keamanan tersedia', async () => {
    const response = await app.inject({ url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(response.headers['x-content-type-options']).toBe('nosniff');
  });
  it('Swagger mendokumentasikan rute dan dua metode autentikasi', async () => {
    const response = await app.inject({ url: '/docs/json' });
    expect(response.statusCode).toBe(200);
    const spec = response.json();
    expect(spec.paths['/api/approvals/{id}/approve']).toBeDefined();
    expect(spec.paths['/api/ingest/temperature']).toBeDefined();
    expect(spec.components.securitySchemes.bearerAuth).toBeDefined();
    expect(spec.components.securitySchemes.deviceKey).toBeDefined();
  });
  for (const path of [
    '/api/rooms',
    '/api/batches',
    '/api/approvals',
    '/api/activity',
    '/api/chat',
    '/api/reports/daily',
    '/api/events',
  ]) {
    it(`${path} menolak permintaan tanpa JWT`, async () => {
      const response = await app.inject({ url: path });
      expect(response.statusCode).toBe(401);
    });
  }
  it('ingest menolak kunci perangkat salah sebelum menyentuh database', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/ingest/temperature',
      headers: { 'x-device-key': 'wrong' },
      payload: { roomId: 'room-1', tempC: 6 },
    });
    expect(response.statusCode).toBe(401);
  });
  it('input login yang tidak valid ditolak oleh Zod', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'invalid', password: 'abc' },
    });
    expect(response.statusCode).toBe(400);
  });
});
