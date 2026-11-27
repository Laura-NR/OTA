'use client';

import {
  eventLinkTargetsSchema,
  meProfileSchema,
  type EventLinkTargetsDto,
  type MeProfileDto,
  type PublicEventDto,
} from '@ota/schemas';
import { buttonClassName, cn } from '@ota/ui';
import { useEffect, useState } from 'react';

import { useSession } from '@/components/session/session-provider';
import { Link } from '@/i18n/navigation';
import type { CountryOption } from '@/lib/countries';

import { EventRequestForm } from './event-request-form';

type Traveler =
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; me: MeProfileDto; linkTargets: EventLinkTargetsDto };

const NO_TARGETS: EventLinkTargetsDto = { bookings: [], customRequests: [] };

async function readJson(path: string): Promise<unknown> {
  const response = await fetch(path, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

/**
 * An event's request behind sign-in (M10). The event page is the same for
 * everyone (`docs/cacheable-pages-plan.md` P8a), so the traveler's profile and
 * the bookings a request can join are read here, in the browser, once the
 * session is confirmed. The sign-in prompt is in the HTML and
 * `<html data-signed-in>` hides it while a signed-in traveler's form loads; a
 * failed read shows it again, as the server did.
 */
export function EventRequestSection({
  event,
  maxSeats,
  feePerSeat,
  currency,
  afterOptions,
  countries,
  arrivalAdvice,
  usNote,
  signInText,
  signInLabel,
  signInHref,
}: {
  event: PublicEventDto;
  maxSeats: number;
  feePerSeat: number;
  currency: string;
  afterOptions: readonly { code: string; name: string }[];
  countries: readonly CountryOption[];
  arrivalAdvice: string | null;
  usNote: string | null;
  signInText: string;
  signInLabel: string;
  signInHref: string;
}) {
  const session = useSession();
  const signedIn = session.confirmed && session.signedIn;
  const [traveler, setTraveler] = useState<Traveler>({ state: 'loading' });

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    Promise.all([
      readJson('/api/ota/me').then((body) => meProfileSchema.parse(body)),
      readJson(
        `/api/ota/me/event-requests/link-targets?event=${encodeURIComponent(event.slug)}`,
      )
        .then((body) => eventLinkTargetsSchema.parse(body))
        .catch(() => NO_TARGETS),
    ])
      .then(([me, linkTargets]) => {
        if (live) setTraveler({ state: 'ready', me, linkTargets });
      })
      .catch(() => {
        if (live) setTraveler({ state: 'failed' });
      });
    return () => {
      live = false;
    };
  }, [signedIn, event.slug]);

  if (signedIn && traveler.state === 'ready') {
    const { me, linkTargets } = traveler;
    return (
      <EventRequestForm
        event={event}
        maxSeats={maxSeats}
        feePerSeat={feePerSeat}
        currency={currency}
        linkTargets={linkTargets}
        afterOptions={afterOptions}
        needsPhone={!me.phone}
        needsNationality={!me.nationality}
        countries={countries}
        email={me.email}
        arrivalAdvice={arrivalAdvice}
        usNote={usNote}
      />
    );
  }

  return (
    <div
      className={cn(
        'flex flex-col gap-5',
        // Held back while a signed-in traveler's form loads.
        traveler.state !== 'failed' && '[[data-signed-in]_&]:hidden',
      )}
    >
      <p className="max-w-prose text-body text-secondary">{signInText}</p>
      <Link
        href={signInHref}
        className={cn(buttonClassName({ variant: 'primary' }), 'self-start')}
      >
        {signInLabel}
      </Link>
    </div>
  );
}
