import {
  businessTermsOf,
  featureFlagsSchema,
  publicBusinessTerms,
  publicBusinessTermsSchema,
  type FeatureFlags,
  type PublicBusinessTerms,
} from '@ota/config';
import { cache } from 'react';

import { apiFetch, sharedRead } from './api';
import { getTenantConfig } from './tenant';

/**
 * The public manifest in force (`GET /tenant/config`): the same for every
 * visitor, kept 60 s (`sharedRead`). A failed read throws.
 */
const getTenantInForce = cache(async (): Promise<Record<string, unknown> | null> =>
  sharedRead<Record<string, unknown>>('/tenant/config'),
);

/**
 * The feature flags in force (M9 D8b): an applied settings version may have
 * switched the manifest's. A page that reads them fails when the API cannot be
 * reached (`docs/cacheable-pages-plan.md` P7a), so a page gated on a flag is
 * never kept as a 404 the flags in force would not give. The API still refuses
 * whatever a switched-off flag covers, so a page up to 60 s old cannot act on
 * it.
 */
export const getFeatures = cache(async (): Promise<FeatureFlags> => {
  const parsed = featureFlagsSchema.safeParse((await getTenantInForce())?.features);
  return parsed.success ? parsed.data : getTenantConfig().features;
});

/**
 * The flags for the shared layout (the event strip, the footer's links), with
 * the manifest's flags when the API cannot be reached. An error thrown in the
 * layout would skip the page's error screen, and every page around it reads
 * its own data strictly, so only a page with no API read of its own (a legal
 * page, the blog) can be kept with the manifest's flags, for up to 60 s.
 */
export const getSiteFeatures = cache(async (): Promise<FeatureFlags> => {
  try {
    return await getFeatures();
  } catch {
    return getTenantConfig().features;
  }
});

/**
 * The business terms in force (`docs/schema-m9-business-terms.md` B6a):
 * pricing, policies, proposal terms, the custom builder's rates, the concierge,
 * the card surcharge and the emergency contacts, as the desk last applied them.
 * A failed read throws (P7a); the API prices and charges with the terms in
 * force whatever a page showed.
 */
export const getTerms = cache(async (): Promise<PublicBusinessTerms> => {
  const parsed = publicBusinessTermsSchema.safeParse((await getTenantInForce())?.terms);
  return parsed.success
    ? parsed.data
    : publicBusinessTerms(businessTermsOf(getTenantConfig()));
});

/**
 * The business terms in force read past the 60 s cache, for the Booking form:
 * the API prices a booking with the terms in force, so a form priced from a
 * cached copy would be refused again after "Load the changes" (`PriceChanged`).
 * A failed read throws, like `getTerms`.
 */
export async function getFreshTerms(): Promise<PublicBusinessTerms> {
  const tenant = await apiFetch<Record<string, unknown>>('/tenant/config');
  const parsed = publicBusinessTermsSchema.safeParse(tenant.terms);
  return parsed.success
    ? parsed.data
    : publicBusinessTerms(businessTermsOf(getTenantConfig()));
}
