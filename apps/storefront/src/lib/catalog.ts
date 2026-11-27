import type { CatalogItemDto } from '@ota/schemas';

import { sharedRead } from './api';

export interface CatalogFilters {
  type?: string;
  province?: string;
}

/**
 * Read the public catalog, optionally filtered by type and province, kept
 * 60 s. A failed read throws (`docs/cacheable-pages-plan.md` P7a).
 */
export async function getCatalog(
  filters: CatalogFilters = {},
): Promise<CatalogItemDto[]> {
  const params = new URLSearchParams();
  if (filters.type) params.set('type', filters.type);
  if (filters.province) params.set('province', filters.province);
  const query = params.toString();
  return (
    (await sharedRead<CatalogItemDto[]>(`/catalog${query ? `?${query}` : ''}`)) ?? []
  );
}
