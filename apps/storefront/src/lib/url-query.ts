import { QUERY_PENDING_ATTRIBUTE } from '@ota/domain';

/**
 * The address's query as a record of every value per key, the shape the
 * list filters parse. Cached pages read it in the browser
 * (`docs/cacheable-pages-plan.md` P8a): the server renders them without it.
 */
export function searchParamsRecord(search: string): Record<string, string[]> {
  const record: Record<string, string[]> = {};
  for (const [key, value] of new URLSearchParams(search)) {
    (record[key] ??= []).push(value);
  }
  return record;
}

/**
 * Show what the top-of-page script held back while the query was pending
 * (`[data-url-state]`), once the browser has applied the query.
 */
export function queryApplied(): void {
  document.documentElement.removeAttribute(QUERY_PENDING_ATTRIBUTE);
}
