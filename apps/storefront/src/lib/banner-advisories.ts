import type { AdvisorySeverity } from '@ota/domain';
import type { PublicAdvisoryDto } from '@ota/schemas';

/** What the site banner shows of an advisory. */
export interface BannerAdvisory {
  id: string;
  severity: AdvisorySeverity;
  headline: string;
  body: string;
  cta: string | null;
}

/**
 * The advisories the site banner may show, in the API's order (most severe
 * first): those the desk put on the site. Shared by the server's first state
 * and the browser's re-check, so both pick the same ones.
 */
export function bannerAdvisories(
  advisories: readonly PublicAdvisoryDto[],
): BannerAdvisory[] {
  return advisories
    .filter((advisory) => advisory.showOnSite)
    .map(({ id, severity, headline, body, cta }) => ({
      id,
      severity,
      headline,
      body,
      cta,
    }));
}
