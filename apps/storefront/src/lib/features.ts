import {
  businessTermsOf,
  featureFlagsSchema,
  publicBusinessTerms,
  publicBusinessTermsSchema,
  type FeatureFlags,
  type PublicBusinessTerms,
} from '@ota/config';
import { cache } from 'react';

import { apiBaseUrl, visitorHeaders } from './api';
import { getTenantConfig } from './tenant';

/**
 * The public manifest in force (`GET /tenant/config`), read from the API once
 * per request; null when the API cannot be reached (a build, or the API
 * restarting), so each reader falls back to the file.
 */
const getTenantInForce = cache(async (): Promise<Record<string, unknown> | null> => {
  const visitor = await visitorHeaders();
  try {
    const response = await fetch(`${apiBaseUrl()}/tenant/config`, {
      headers: { accept: 'application/json', ...visitor },
      cache: 'no-store',
    });
    if (response.ok) return (await response.json()) as Record<string, unknown>;
  } catch {
    // Unreachable API: the readers use the manifest file.
  }
  return null;
});

/**
 * The feature flags in force (M9 D8b): an applied settings version may have
 * switched the manifest's. When the API cannot be reached the manifest's flags
 * stand in; the API still refuses whatever a switched-off flag covers, so a
 * stale page cannot act on it.
 */
export const getFeatures = cache(async (): Promise<FeatureFlags> => {
  const parsed = featureFlagsSchema.safeParse((await getTenantInForce())?.features);
  return parsed.success ? parsed.data : getTenantConfig().features;
});

/**
 * The business terms in force (`docs/schema-m9-business-terms.md` B6a):
 * pricing, policies, proposal terms, the custom builder's rates, the concierge,
 * the card surcharge and the emergency contacts, as the desk last applied them.
 * When the API cannot be reached the file's terms stand in; the API prices and
 * charges with the terms in force whatever a page showed.
 */
export const getTerms = cache(async (): Promise<PublicBusinessTerms> => {
  const parsed = publicBusinessTermsSchema.safeParse((await getTenantInForce())?.terms);
  return parsed.success
    ? parsed.data
    : publicBusinessTerms(businessTermsOf(getTenantConfig()));
});
