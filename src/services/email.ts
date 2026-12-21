import { z } from 'zod';
import { env } from '../env';
import { ApiError } from '../lib/errors';

const email = z.email().max(254);
const sender = z
  .string()
  .max(320)
  .refine((value) => {
    if (/[\r\n]/.test(value)) return false;
    const address = value.match(/^[^<>]+<([^<>]+)>$/)?.[1] ?? value;
    return email.safeParse(address.trim()).success;
  }, 'Alamat pengirim email tidak valid.');

export function emailSettings() {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM || !env.EMAIL_REPLY_TO)
    throw new ApiError(503, 'Konfigurasi email belum lengkap.');
  const parsed = z.object({ from: sender, replyTo: email }).safeParse({
    from: env.EMAIL_FROM,
    replyTo: env.EMAIL_REPLY_TO,
  });
  if (!parsed.success) throw new ApiError(503, 'Konfigurasi alamat email tidak valid.');
  return { ...parsed.data, apiKey: env.RESEND_API_KEY };
}

export function buyerEmail(channel: string, contact: string) {
  if (channel !== 'email')
    throw new ApiError(400, 'Pengiriman saat ini hanya mendukung pembeli dengan channel email.');
  const parsed = email.safeParse(contact.trim());
  if (!parsed.success) throw new ApiError(400, 'Alamat email pembeli tidak valid.');
  return parsed.data;
}

function escapeHtml(value: string) {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  );
}

export function offerEmail(input: {
  cooperative: string;
  buyer: string;
  species: string;
  code: string;
  weightKg: number;
  pricePerKg: number;
  message: string;
}) {
  const rupiah = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  });
  const subject = `Penawaran ${input.species} — ${input.cooperative}`
    .replace(/[\r\n]/g, ' ')
    .slice(0, 200);
  const text = [
    `Yth. ${input.buyer},`,
    '',
    `Penawaran dari ${input.cooperative}:`,
    `Jenis ikan: ${input.species}`,
    `Kode batch: ${input.code}`,
    `Berat: ${input.weightKg} kg`,
    `Harga per kg: ${rupiah.format(input.pricePerKg)}`,
    `Estimasi total: ${rupiah.format(input.weightKg * input.pricePerKg)}`,
    '',
    input.message,
    '',
    'Silakan balas email ini untuk mendiskusikan penawaran.',
    'Email ini merupakan penawaran, bukan konfirmasi transaksi.',
  ].join('\n');
  return {
    subject,
    text,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;white-space:pre-wrap">${escapeHtml(text)}</div>`,
  };
}

export class EmailProviderError extends Error {
  constructor(
    public retryable: boolean,
    public uncertain: boolean,
    message: string,
    public retryAfterMs = 0,
  ) {
    super(message);
  }
}

type EmailPayload = {
  fromAddress: string;
  recipient: string;
  replyTo: string;
  subject: string;
  text: string;
  html: string;
};
export async function sendResendEmail(
  payload: EmailPayload,
  idempotencyKey: string,
  signal: AbortSignal,
) {
  const { apiKey } = emailSettings();
  let response: Response;
  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        'idempotency-key': idempotencyKey,
      },
      body: JSON.stringify({
        from: payload.fromAddress,
        to: [payload.recipient],
        reply_to: payload.replyTo,
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      }),
      signal,
      redirect: 'error',
    });
  } catch {
    throw new EmailProviderError(
      true,
      true,
      'Koneksi ke Resend terputus; status penerimaan belum pasti.',
    );
  }
  // Never expose provider error bodies, recipient addresses, or credentials in logs/API errors.
  const body: unknown = await response.json().catch(() => null);
  const name = body && typeof body === 'object' && 'name' in body ? body.name : undefined;
  if (!response.ok) {
    const retryable =
      response.status === 408 ||
      response.status === 429 ||
      response.status >= 500 ||
      (response.status === 409 && name === 'concurrent_idempotent_requests');
    const uncertain = response.status >= 500 || response.status === 408 || response.status === 409;
    const retryAfter = response.headers.get('retry-after');
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    const retryAfterMs = Number.isFinite(seconds)
      ? Math.max(0, seconds * 1000)
      : Math.max(0, Date.parse(retryAfter ?? '') - Date.now()) || 0;
    const message =
      response.status === 403
        ? 'Resend menolak pengiriman. Periksa domain pengirim, izin API key, dan batas penerima akun percobaan.'
        : response.status === 401
          ? 'Autentikasi Resend gagal.'
          : `Resend menolak atau belum menyelesaikan pengiriman (HTTP ${response.status}).`;
    throw new EmailProviderError(retryable, uncertain, message, Math.min(retryAfterMs, 3600000));
  }
  const parsed = z.object({ id: z.string().min(1).max(200) }).safeParse(body);
  if (!parsed.success)
    throw new EmailProviderError(
      true,
      true,
      'Resend memberi respons tanpa ID pengiriman; perlu rekonsiliasi.',
    );
  return parsed.data.id;
}
