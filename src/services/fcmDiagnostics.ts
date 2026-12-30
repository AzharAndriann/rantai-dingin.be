const hints: Record<string, string> = {
  'app/invalid-credential':
    'Gunakan JSON service account Firebase Admin yang valid pada backend; bukan google-services.json Android.',
  'app/invalid-app-options': 'Periksa struktur JSON service account dan project Firebase backend.',
  'messaging/mismatched-credential':
    'Project Firebase backend tidak cocok dengan token perangkat. Cocokkan project dengan google-services.json APK.',
  'messaging/sender-id-mismatch':
    'Sender Firebase tidak cocok dengan token perangkat. Cocokkan project Firebase APK dan backend.',
  'messaging/authentication-error':
    'Firebase menolak autentikasi service account. Periksa kunci, izin IAM, dan Cloud Messaging API.',
  'messaging/third-party-auth-error':
    'Firebase menolak kredensial layanan push. Periksa kredensial pada project Firebase.',
  'messaging/registration-token-not-registered':
    'Token perangkat sudah tidak berlaku. Daftarkan ulang perangkat dari APK.',
  'messaging/invalid-registration-token':
    'Token perangkat tidak valid; backend membutuhkan token FCM Android native.',
  'messaging/invalid-argument':
    'FCM menolak token atau payload. Periksa format pesan dan token perangkat.',
  'messaging/invalid-payload': 'FCM menolak format payload notifikasi.',
  'messaging/server-unavailable':
    'Layanan FCM sedang tidak tersedia. Hasil pengiriman mungkin belum pasti.',
  'configuration/invalid-json': 'Konfigurasi service account backend bukan JSON yang valid.',
};

// Never log SDK error messages/objects, which may contain tokens or credentials.
export function fcmFailureDetails(error: unknown) {
  const candidate =
    error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
  const code =
    error instanceof SyntaxError
      ? 'configuration/invalid-json'
      : typeof candidate === 'string' &&
          candidate.length <= 100 &&
          /^(?:(?:app|messaging|auth)\/[a-z0-9-]+|E[A-Z0-9_]+)$/.test(candidate)
        ? candidate
        : 'unknown';
  return {
    code,
    hint:
      hints[code] ??
      'Periksa kode error pada Firebase Admin SDK dan status pengiriman; jangan mengulang otomatis jika hasil belum pasti.',
  };
}

export function fcmFailureLog(notificationId: string, stage: string, errors: unknown[]) {
  const groups = new Map<string, { code: string; hint: string; count: number }>();
  for (const error of errors) {
    const details = fcmFailureDetails(error);
    const group = groups.get(details.code);
    if (group) group.count++;
    else groups.set(details.code, { ...details, count: 1 });
  }
  return {
    event: 'fcm_delivery_failed',
    notification_id: notificationId,
    stage,
    failures: [...groups.values()],
  };
}
