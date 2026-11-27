import type { PackageDto } from '@ota/schemas';
import { getLocale } from 'next-intl/server';

import { apiBaseUrl, sharedRead } from './api';

/**
 * Read the public curated-package catalogue for the active locale (M1's
 * per-locale overlay), kept 60 s. A failed read throws
 * (`docs/cacheable-pages-plan.md` P7a): the page keeps its last good copy
 * rather than an empty catalogue.
 */
export async function getPackages(): Promise<PackageDto[]> {
  const locale = await getLocale();
  return (
    (await sharedRead<PackageDto[]>(
      `/catalog/packages?locale=${encodeURIComponent(locale)}`,
    )) ?? []
  );
}

/**
 * Read one curated package, kept 60 s like the list; null only when the API
 * answers 404, so an unreachable API is never kept as "not found". `fresh`
 * skips the cache: the Booking form posts the departure ids it was rendered
 * with, and a package save in the editor can remove an unbooked departure, so
 * a cached copy can offer an id the API then refuses.
 */
export async function getPackage(
  slug: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<PackageDto | null> {
  const locale = await getLocale();
  const path = `/catalog/packages/${encodeURIComponent(slug)}?locale=${encodeURIComponent(locale)}`;
  if (!fresh) return sharedRead<PackageDto>(path);
  const response = await fetch(`${apiBaseUrl()}${path}`, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Package read failed (${response.status})`);
  return (await response.json()) as PackageDto;
}
