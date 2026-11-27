import {
  OPS_TIME_ZONE,
  advisoryCoversProvinces,
  compareAdvisories,
  cubaProvinceCode,
} from '@ota/domain';
import type { PublicAdvisoryDto } from '@ota/schemas';

import { sharedRead } from './api';
import { plainSpaces } from './format';

/**
 * The advisories in force, in the visitor's language, most severe first (M7).
 * Kept 60 s like every shared read; a failed read throws (P7a), so a page
 * never keeps "no advisories" for everyone because the API was down. The
 * browser asks again on every page load for the banner (P6a).
 */
export async function getActiveAdvisories(locale: string): Promise<PublicAdvisoryDto[]> {
  return (
    (await sharedRead<PublicAdvisoryDto[]>(
      `/advisories/active?locale=${encodeURIComponent(locale)}`,
    )) ?? []
  );
}

/** Ended advisories for the Current Conditions history. */
export async function getAdvisoryHistory(locale: string): Promise<PublicAdvisoryDto[]> {
  return (
    (await sharedRead<PublicAdvisoryDto[]>(
      `/advisories/history?locale=${encodeURIComponent(locale)}`,
    )) ?? []
  );
}

/**
 * The active advisories a trip's provinces fall under (package pages and the
 * booking form's first step), given as the names catalogue items carry.
 */
export function advisoriesForProvinces(
  advisories: readonly PublicAdvisoryDto[],
  provinceNames: readonly string[],
): PublicAdvisoryDto[] {
  const codes = provinceNames.flatMap((name) => cubaProvinceCode(name) ?? []);
  return advisories
    .filter((advisory) => advisory.showOnPackages)
    .filter((advisory) => advisoryCoversProvinces(advisory.regions, codes))
    .sort((a, b) =>
      compareAdvisories(
        { severity: a.severity, effectiveFrom: new Date(a.effectiveFrom) },
        { severity: b.severity, effectiveFrom: new Date(b.effectiveFrom) },
      ),
    );
}

/** A date in Cuba ("6 Oct 2026"), as the desk set it. */
export function advisoryDay(value: string, locale: string): string {
  return plainSpaces(
    new Intl.DateTimeFormat(locale, {
      timeZone: OPS_TIME_ZONE,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(value)),
  );
}
