'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { formatDay, plainSpaces } from '@/lib/format';

import { CookieChoices } from './cookie-choices';
import { useTelemetry } from './telemetry-provider';

/**
 * "Your choice was saved on …" or "You have not chosen yet", from this
 * device's cookie. The page is the same for everyone
 * (`docs/cacheable-pages-plan.md` P8a), so the line is read in the browser; it
 * keeps its space and stays empty until the choice has been read, and follows
 * a save at once.
 */
function CurrentChoice() {
  const t = useTranslations('cookies');
  const locale = useLocale();
  const { choice, choiceLoaded } = useTelemetry();
  return (
    <p className="min-h-[1lh] text-body text-secondary">
      {!choiceLoaded
        ? null
        : choice
          ? t('current', {
              date: plainSpaces(formatDay(choice.savedAt.toISOString(), locale)),
            })
          : t('currentNone')}
    </p>
  );
}

/**
 * Legal › Cookie settings: the visitor's current choice, then the same choices
 * as the banner, changeable at any time.
 */
export function CookieSettings() {
  const t = useTranslations('cookies');
  const [saved, setSaved] = useState(false);

  return (
    <div className="flex flex-col gap-3">
      <CurrentChoice />
      <CookieChoices
        source="settings"
        onSaved={() => {
          setSaved(true);
        }}
      />
      <p role="status" className="text-body-sm text-success-700">
        {saved ? t('saved') : null}
      </p>
    </div>
  );
}
