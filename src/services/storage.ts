import { randomUUID } from 'node:crypto';
import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../env';
import { ApiError } from '../lib/errors';

const mimeTypes = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export type ImageMime = keyof typeof mimeTypes;

function client() {
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)
    throw new ApiError(503, 'Penyimpanan foto belum dikonfigurasi.');
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    // Supabase and other S3-compatible endpoints address buckets in the URL path.
    forcePathStyle: true,
    region: env.S3_REGION,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  });
}

function ownedKey(coopId: string, key: string) {
  if (!key.startsWith(`${coopId}/`) || key.split('/').length !== 2 || key.length > 500) {
    throw new ApiError(403, 'Foto bukan milik koperasi ini.');
  }
}

export function imageMime(bytes: Uint8Array): ImageMime | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) return 'image/png';
  if (
    new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF' &&
    new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP'
  )
    return 'image/webp';
}

export async function uploadPhoto(coopId: string, bytes: Buffer, mimeType: string) {
  if (bytes.length > MAX_PHOTO_BYTES) throw new ApiError(413, 'Ukuran foto maksimal 5 MB.');
  const detected = imageMime(bytes);
  if (!bytes.length || !detected || detected !== mimeType)
    throw new ApiError(400, 'Foto harus JPEG/PNG/WebP dengan isi yang sesuai tipe gambar.');
  const key = `${coopId}/${randomUUID()}.${mimeTypes[detected]}`;
  await client().send(
    new PutObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
      Body: bytes,
      ContentType: detected,
      ContentLength: bytes.length,
    }),
  );
  return { photoKey: key };
}

export async function verifyPhoto(coopId: string, key: string) {
  ownedKey(coopId, key);
  const s3 = client();
  try {
    const metadata = await s3.send(new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    const type = metadata.ContentType ?? '';
    const size = metadata.ContentLength ?? 0;
    if (!(type in mimeTypes) || size < 1 || size > MAX_PHOTO_BYTES) {
      throw new ApiError(400, 'Foto harus JPEG/PNG/WebP dan berukuran 1 byte sampai 5 MB.');
    }
    const object = await s3.send(
      new GetObjectCommand({
        Bucket: env.S3_BUCKET,
        Key: key,
        Range: 'bytes=0-15',
        IfMatch: metadata.ETag,
      }),
    );
    const bytes = await object.Body?.transformToByteArray();
    if (!bytes || imageMime(bytes) !== type)
      throw new ApiError(400, 'Isi foto tidak sesuai tipe gambar.');
    return { photoMimeType: type, photoSizeBytes: size, photoEtag: metadata.ETag ?? null };
  } catch (error) {
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
      throw new ApiError(400, 'Foto belum tersedia di storage. Selesaikan upload terlebih dahulu.');
    if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412)
      throw new ApiError(409, 'Foto berubah saat diperiksa. Silakan coba lagi.');
    throw error;
  }
}

export async function presignPhoto(coopId: string, mimeType: ImageMime) {
  const key = `${coopId}/${randomUUID()}.${mimeTypes[mimeType]}`;
  const uploadUrl = await getSignedUrl(
    client(),
    new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, ContentType: mimeType }),
    { expiresIn: 300 },
  );
  return { key, uploadUrl, expiresIn: 300 };
}

export async function photoReadUrl(coopId: string, key: string) {
  ownedKey(coopId, key);
  if (env.S3_PUBLIC_BASE_URL) {
    const base = env.S3_PUBLIC_BASE_URL.replace(/\/+$/, '');
    const path = key.split('/').map(encodeURIComponent).join('/');
    return { photoUrl: `${base}/${path}`, photoKey: key, expiresIn: null };
  }
  const photoUrl = await getSignedUrl(
    client(),
    new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }),
    { expiresIn: 300 },
  );
  return { photoUrl, photoKey: key, expiresIn: 300 };
}

export async function photoData(
  coopId: string,
  key: string,
  options: { etag?: string | null; signal?: AbortSignal } = {},
) {
  ownedKey(coopId, key);
  const object = await client().send(
    new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key, IfMatch: options.etag ?? undefined }),
    { abortSignal: options.signal },
  );
  const mimeType = object.ContentType ?? '';
  if (
    !(mimeType in mimeTypes) ||
    !object.Body ||
    (object.ContentLength ?? Infinity) > 5 * 1024 * 1024
  )
    throw new ApiError(400, 'Foto harus JPEG/PNG/WebP dan maksimal 5 MB.');
  const bytes = await object.Body.transformToByteArray();
  if (bytes.length > 5 * 1024 * 1024) throw new ApiError(400, 'Foto terlalu besar.');
  if (imageMime(bytes) !== mimeType) throw new ApiError(400, 'Isi foto tidak sesuai tipe gambar.');
  return { data: Buffer.from(bytes).toString('base64'), mimeType };
}
