import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { describe, expect, it } from 'vitest';

import { CLIENT_IP_ADDRESS_OPTIONS, CLIENT_IP_HEADER } from '../src/client-ip';
import { authRateLimitOptions, type AuthRateLimitStorage } from '../src/rate-limit';

const BASE = 'http://localhost:3001';

function setup(decision: { allowed: boolean; retryAfter: number | null }) {
  const calls: Array<{ key: string; rule: { window: number; max: number } }> = [];
  const storage: AuthRateLimitStorage = {
    consume: async (key, rule) => {
      calls.push({ key, rule });
      return decision;
    },
  };
  const auth = betterAuth({
    secret: 'rate-limit-test-secret-at-least-32-chars',
    baseURL: BASE,
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    emailAndPassword: { enabled: true },
    // Better Auth limits only in production by default; on here to reach the store.
    rateLimit: { ...authRateLimitOptions(storage), enabled: true },
    advanced: { ipAddress: CLIENT_IP_ADDRESS_OPTIONS },
  });
  const call = (path: string, init: RequestInit = {}) =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        ...init,
        headers: {
          origin: BASE,
          'content-type': 'application/json',
          [CLIENT_IP_HEADER]: '203.0.113.7',
        },
      }),
    );
  return { calls, call };
}

describe("Better Auth's limits in a shared store (docs/rate-limit-store-plan.md R3a)", () => {
  it('leaves Better Auth on its own memory when no store is given', () => {
    expect(authRateLimitOptions()).toBeUndefined();
  });

  it('counts every request in the store, keyed on the address the API wrote', async () => {
    const { calls, call } = setup({ allowed: true, retryAfter: null });

    expect((await call('/ok')).status).toBe(200);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.key).toContain('203.0.113.7');
    expect(calls[0]?.key).toContain('/ok');
    expect(calls[0]?.rule).toEqual({ window: 10, max: 100 });
  });

  it('keeps its stricter sign-in rule', async () => {
    const { calls, call } = setup({ allowed: true, retryAfter: null });

    await call('/sign-in/email', {
      method: 'POST',
      body: JSON.stringify({ email: 'ana@example.test', password: 'wrong-password' }),
    });

    expect(calls[0]?.rule).toEqual({ window: 10, max: 3 });
  });

  it('refuses with 429 and the wait the store gave', async () => {
    const { call } = setup({ allowed: false, retryAfter: 7 });

    const response = await call('/ok');

    expect(response.status).toBe(429);
    expect(response.headers.get('X-Retry-After')).toBe('7');
  });
});
