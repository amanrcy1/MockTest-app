import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

describe('_firebaseAdmin', () => {
  const origEnv = { ...process.env };

  beforeEach(async () => {
    vi.resetModules();
    const { default: admin } = await import('firebase-admin');
    await Promise.all(admin.apps.map((app) => app.delete()));
    process.env = { ...origEnv };
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  });

  afterEach(() => {
    process.env = origEnv;
  });

  it('ignores placeholder service account credentials without throwing', async () => {
    process.env.FIREBASE_PROJECT_ID = 'upsc-mock-test-18b34';
    process.env.FIREBASE_CLIENT_EMAIL = 'your_service_account_email';
    process.env.FIREBASE_PRIVATE_KEY = 'your_service_account_private_key';

    const { ensureFirebaseAdmin, hasFirestoreAccess, checkRateLimit } = await import('../_firebaseAdmin.js');
    const app = ensureFirebaseAdmin();

    expect(app).toBeDefined();
    expect(hasFirestoreAccess()).toBe(false);

    const limited = await checkRateLimit('user-1', {
      collection: 'rateLimits',
      max: 2,
      windowMs: 60_000,
    });
    expect(limited).toBe(false);
  });

  it('enforces in-memory fallback rate limit when Firestore credentials are unavailable', async () => {
    process.env.FIREBASE_PROJECT_ID = 'upsc-mock-test-18b34';
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    const { checkRateLimit } = await import('../_firebaseAdmin.js');

    expect(await checkRateLimit('user-2', { collection: 'test', max: 2, windowMs: 60_000 })).toBe(false);
    expect(await checkRateLimit('user-2', { collection: 'test', max: 2, windowMs: 60_000 })).toBe(false);
    expect(await checkRateLimit('user-2', { collection: 'test', max: 2, windowMs: 60_000 })).toBe(true);
  });
});
