import { expect, test } from 'bun:test';
import { fcmFailureDetails, fcmFailureLog } from '../../src/services/fcmDiagnostics';

test('classifies invalid configuration, project mismatch and expired tokens', () => {
  expect(fcmFailureDetails(new SyntaxError('secret-json')).code).toBe('configuration/invalid-json');
  expect(fcmFailureDetails({ code: 'app/invalid-credential' }).hint).toContain('service account');
  expect(fcmFailureDetails({ code: 'messaging/mismatched-credential' }).hint).toContain(
    'tidak cocok',
  );
  expect(fcmFailureDetails({ code: 'messaging/registration-token-not-registered' }).hint).toContain(
    'Daftarkan ulang',
  );
});

test('groups multicast error codes without SDK messages or credentials', () => {
  const result = fcmFailureLog('notification-1', 'fcm_send', [
    {
      code: 'messaging/mismatched-credential',
      message: 'secret-device-token',
      credential: 'secret-key',
    },
    { code: 'messaging/mismatched-credential', message: 'secret-authorization' },
    { code: 'messaging/registration-token-not-registered' },
  ]);
  expect(result.failures).toHaveLength(2);
  expect(result.failures[0]?.count).toBe(2);
  expect(result.notification_id).toBe('notification-1');
  expect(JSON.stringify(result)).not.toContain('secret');
});

test('unknown failures remain safe without implying a confirmed FCM rejection', () => {
  expect(fcmFailureDetails(null).code).toBe('unknown');
  expect(fcmFailureDetails({ code: 'Bearer secret' }).code).toBe('unknown');
  expect(fcmFailureDetails({ code: 'private-device-token' }).code).toBe('unknown');
  expect(fcmFailureDetails(new Error('private contents')).code).toBe('unknown');
  expect(fcmFailureDetails({ code: 'ECONNRESET' }).code).toBe('ECONNRESET');
});
