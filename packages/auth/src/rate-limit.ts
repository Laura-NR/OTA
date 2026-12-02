import type { BetterAuthOptions, BetterAuthRateLimitStorage } from 'better-auth';

/** Where Better Auth counts its rate limits; one atomic step per request. */
export type AuthRateLimitStorage = BetterAuthRateLimitStorage;

/**
 * Better Auth's `rateLimit` options. Its own rules, window behaviour and
 * on-in-production default are untouched; with a `storage` the counts live
 * there (the API's Redis store, `docs/rate-limit-store-plan.md` R3a) instead of
 * this process's memory.
 */
export function authRateLimitOptions(
  storage?: AuthRateLimitStorage,
): BetterAuthOptions['rateLimit'] {
  return storage ? { customStorage: storage } : undefined;
}
