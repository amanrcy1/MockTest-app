import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { applyCors } from '../_cors.js';

function createRes() {
  const headers = {};
  return {
    headers,
    setHeader(k, v) {
      headers[k] = v;
    },
  };
}

describe('applyCors', () => {
  const origEnv = process.env.ALLOWED_ORIGINS;

  beforeEach(() => {
    delete process.env.ALLOWED_ORIGINS;
  });

  afterEach(() => {
    if (origEnv === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = origEnv;
  });

  it('allows same-origin requests to mockzam.vercel.app even if ALLOWED_ORIGINS is outdated', () => {
    process.env.ALLOWED_ORIGINS = 'https://your-app.vercel.app,http://localhost:3000';
    const res = createRes();
    const allowed = applyCors(
      {
        headers: {
          origin: 'https://mockzam.vercel.app',
          host: 'mockzam.vercel.app',
          'x-forwarded-proto': 'https',
        },
      },
      res,
    );
    expect(allowed).toBe(true);
    expect(res.headers['Access-Control-Allow-Origin']).toBe('https://mockzam.vercel.app');
    expect(res.headers['Vary']).toBe('Origin');
  });

  it('allows preview deployment same-origin requests', () => {
    const res = createRes();
    const allowed = applyCors(
      {
        headers: {
          origin: 'https://mock-test-app-git-main-amanrcy.vercel.app',
          'x-forwarded-host': 'mock-test-app-git-main-amanrcy.vercel.app',
          'x-forwarded-proto': 'https',
        },
      },
      res,
    );
    expect(allowed).toBe(true);
  });

  it('allows default fallback origins when host differs', () => {
    const res = createRes();
    const allowed = applyCors(
      {
        headers: {
          origin: 'https://mockzam.vercel.app',
          host: 'api.example.com',
        },
      },
      res,
    );
    expect(allowed).toBe(true);
  });

  it('rejects untrusted cross-origin requests and null origin', () => {
    for (const badOrigin of ['https://evil.com', 'null']) {
      const res = createRes();
      const allowed = applyCors(
        {
          headers: {
            origin: badOrigin,
            host: 'mockzam.vercel.app',
            'x-forwarded-proto': 'https',
          },
        },
        res,
      );
      expect(allowed).toBe(false);
      expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    }
  });

  it('allows requests without an Origin header', () => {
    const res = createRes();
    const allowed = applyCors({ headers: { host: 'mockzam.vercel.app' } }, res);
    expect(allowed).toBe(true);
    expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });
});
