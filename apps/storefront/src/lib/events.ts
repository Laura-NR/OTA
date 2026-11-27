import type { PublicEventDto } from '@ota/schemas';
import { getLocale } from 'next-intl/server';

import { sharedRead } from './api';

/**
 * The public events (M10 D2) in the active locale: published ones until their
 * last day. Kept 60 s like the packages; a failed read throws
 * (`docs/cacheable-pages-plan.md` P7a).
 */
export async function getEvents(): Promise<PublicEventDto[]> {
  const locale = await getLocale();
  return (
    (await sharedRead<PublicEventDto[]>(
      `/catalog/events?locale=${encodeURIComponent(locale)}`,
    )) ?? []
  );
}

/** One event, or null when the API answers 404. */
export async function getEvent(slug: string): Promise<PublicEventDto | null> {
  const locale = await getLocale();
  return sharedRead<PublicEventDto>(
    `/catalog/events/${encodeURIComponent(slug)}?locale=${encodeURIComponent(locale)}`,
  );
}

/** An event photo through the same-origin API rewrite (P2: published events only). */
export function eventMediaUrl(mediaId: string): string {
  return `/api/ota/catalog/events/media/${mediaId}`;
}

/**
 * The custom builder opened with the event's dates and province placed
 * (`docs/schema-m10-holds-photos.md` H3a); null once the event is over.
 */
export function eventBuilderHref(event: PublicEventDto): string | null {
  if (!event.builderStart) return null;
  const { from, to, province } = event.builderStart;
  return `/custom?${new URLSearchParams({ from, to, province }).toString()}`;
}
