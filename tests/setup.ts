// Tests never inherit production integration credentials or enable external side effects.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://segarlaut:segarlaut@localhost:5432/segarlaut_test';
process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters';
process.env.DEVICE_API_KEY = 'test-only-device-key-32-characters';
process.env.AGENT_ENABLED = 'false';
process.env.GEMINI_API_KEY = '';
process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
