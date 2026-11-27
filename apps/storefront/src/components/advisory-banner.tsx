'use client';

import {
  ADVISORY_ID_ATTRIBUTE,
  DISMISSED_ADVISORIES_COOKIE,
  type AdvisorySeverity,
} from '@ota/domain';
import { publicAdvisorySchema, type AdvisoryAcknowledgementsDto } from '@ota/schemas';
import { CrisisBanner, type CrisisSeverity } from '@ota/ui';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { useSession } from '@/components/session/session-provider';
import { Link } from '@/i18n/navigation';
import { parseDismissed } from '@/lib/advisory-cookie';
import { bannerAdvisories, type BannerAdvisory } from '@/lib/banner-advisories';

const TONE: Record<AdvisorySeverity, CrisisSeverity> = {
  INFO: 'info',
  CAUTION: 'warning',
  CRITICAL: 'critical',
};

/** Half a year: longer than any advisory's window is expected to run. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 180;

function readDismissed(): string[] {
  const cookie = document.cookie
    .split('; ')
    .find((part) => part.startsWith(`${DISMISSED_ADVISORIES_COOKIE}=`));
  return parseDismissed(cookie?.split('=')[1]);
}

function remember(id: string) {
  const ids = new Set(readDismissed());
  ids.add(id);
  document.cookie = `${DISMISSED_ADVISORIES_COOKIE}=${[...ids].join(',')}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
}

/**
 * The site banner from the active advisories (DS 03 crisis banner, M7): every
 * critical one, which a signed-in traveler acknowledges (recorded) and an
 * anonymous visitor collapses for this visit; then the most severe info or
 * caution the visitor has not dismissed; `fallback` (the conditions strip)
 * when none is left. The server's HTML is the same for every visitor
 * (`docs/cacheable-pages-plan.md` P5a, P6a): the top-of-page script hides a
 * dismissed banner by its id before the first paint, and the dismissals and a
 * signed-in traveler's acknowledgements are read here once in the browser.
 * The page may be up to 60 s old, so the advisories in force are asked for
 * again on every page load and replace the page's (P6a).
 */
export function AdvisoryBanner({
  advisories: initial,
  locale,
  labels,
  fallback,
}: {
  advisories: readonly BannerAdvisory[];
  locale: string;
  labels: {
    label: string;
    dismiss: string;
    acknowledge: string;
    reopen: string;
    details: string;
  };
  fallback: ReactNode;
}) {
  const session = useSession();
  const signedIn = session.confirmed && session.signedIn;
  const [advisories, setAdvisories] = useState<readonly BannerAdvisory[]>(initial);
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const critical = advisories.filter((advisory) => advisory.severity === 'CRITICAL');
  const other = advisories.find(
    (advisory) => advisory.severity !== 'CRITICAL' && !dismissed.includes(advisory.id),
  );
  const shown = [...critical, ...(other ? [other] : [])];

  useEffect(() => {
    setDismissed(readDismissed());
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/ota/advisories/active?locale=${encodeURIComponent(locale)}`, {
      headers: { accept: 'application/json' },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const parsed = publicAdvisorySchema.array().safeParse(body);
        // A failed check keeps the page's list: it is at most 60 s old.
        if (live && parsed.success) setAdvisories(bannerAdvisories(parsed.data));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [locale]);

  const hasCritical = critical.length > 0;
  useEffect(() => {
    if (!signedIn || !hasCritical) return;
    let live = true;
    fetch('/api/ota/me/advisories/acknowledgements', {
      headers: { accept: 'application/json' },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: AdvisoryAcknowledgementsDto | null) => {
        if (live && body) setAcknowledged(body.advisoryIds);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [signedIn, hasCritical]);

  if (shown.length === 0) {
    return <>{fallback}</>;
  }

  return (
    <>
      {shown.map((advisory) => (
        <div
          key={advisory.id}
          {...(advisory.severity === 'CRITICAL'
            ? {}
            : { [ADVISORY_ID_ATTRIBUTE]: advisory.id })}
        >
          <CrisisBanner
            // Acknowledgements arrive after the first render; a new key starts it in that state.
            key={`${advisory.id}:${acknowledged.includes(advisory.id)}:${signedIn}`}
            severity={TONE[advisory.severity]}
            label={labels.label}
            title={advisory.headline}
            className="static"
            action={
              <Link
                href="/travel-info#advisories"
                className="whitespace-nowrap font-semibold underline underline-offset-[3px]"
              >
                {advisory.cta ?? labels.details}
              </Link>
            }
            acknowledgeLabel={labels.acknowledge}
            reopenLabel={labels.reopen}
            defaultAcknowledged={acknowledged.includes(advisory.id)}
            onAcknowledge={
              signedIn
                ? () => {
                    void fetch(`/api/ota/me/advisories/${advisory.id}/acknowledge`, {
                      method: 'POST',
                    });
                  }
                : undefined
            }
            dismissLabel={labels.dismiss}
            onDismiss={() => {
              remember(advisory.id);
              setDismissed((current) => [...current, advisory.id]);
            }}
          >
            {advisory.body}
          </CrisisBanner>
        </div>
      ))}
    </>
  );
}
