import { describe, expect, it } from 'vitest';

import {
  CONSENT_COOKIE,
  CURRENCY_COOKIE,
  DISMISSED_ADVISORIES_COOKIE,
  DISPLAY_COOKIE,
  DISPLAY_CURRENCY_REGIONS,
  QUERY_PENDING_ATTRIBUTE,
  SIGNED_IN_HINT_COOKIE,
  displayAttributes,
  needsCookieChoice,
  parseCookieChoice,
  parseDisplayPreferences,
  prePaint,
  prePaintScript,
  resolveDisplayCurrency,
  serializeCookieChoice,
  type DisplayCurrencyCode,
  type PrePaintOptions,
} from '../src';

interface FakePage {
  attributes: Record<string, string>;
  styles: string[];
}

function paint(
  cookie: string,
  options: PrePaintOptions,
  languages: readonly string[] = [],
  search = '',
): FakePage {
  const page: FakePage = { attributes: {}, styles: [] };
  prePaint(
    {
      cookie,
      location: { search },
      documentElement: {
        setAttribute: (name, value) => {
          page.attributes[name] = value;
        },
      },
      head: {
        appendChild: (node) => {
          page.styles.push(node.textContent ?? '');
        },
      },
      createElement: () => ({ textContent: null }),
    },
    languages,
    options,
  );
  return page;
}

const NO_CONSENT: PrePaintOptions['consent'] = { analytics: null, marketing: null };
const CONSENT = { analytics: 'cookies-analytics@2026-10-28', marketing: null };
const ENABLED: DisplayCurrencyCode[] = ['USD', 'CAD', 'GBP'];
const CURRENCIES = Object.fromEntries(
  ENABLED.map((code) => [code, DISPLAY_CURRENCY_REGIONS[code]]),
);
const options = (consent = NO_CONSENT): PrePaintOptions => ({
  consent,
  currencies: CURRENCIES,
});

describe('prePaint: the page marks before the first paint (cacheable pages P3a–P5a)', () => {
  it('reads the same cookie names the rest of the storefront writes', () => {
    const source = prePaint.toString();
    for (const name of [
      DISPLAY_COOKIE,
      CONSENT_COOKIE,
      CURRENCY_COOKIE,
      SIGNED_IN_HINT_COOKIE,
      DISMISSED_ADVISORIES_COOKIE,
    ]) {
      expect(source).toMatch(new RegExp(`['"]${name}['"]`));
    }
  });

  it('marks nothing for a visitor with no cookies and no region', () => {
    expect(paint('', options())).toEqual({ attributes: {}, styles: [] });
  });

  it('sets the display modes exactly as displayAttributes does', () => {
    const tokens = ['large-text', 'reduce-motion', 'low-bandwidth', 'high-contrast'];
    for (let mask = 0; mask < 1 << tokens.length; mask += 1) {
      const value = [
        ...tokens.filter((_, index) => (mask & (1 << index)) !== 0),
        'no-prompt',
      ].join('.');
      const expected = Object.fromEntries(
        Object.entries(displayAttributes(parseDisplayPreferences(value))).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      );
      expect(paint(`${DISPLAY_COOKIE}=${value}`, options()).attributes).toEqual(expected);
    }
  });

  it('finds a cookie among others and ignores a name that only ends the same', () => {
    const page = paint(
      `x_ota_display=large-text; theme=dark; ${DISPLAY_COOKIE}=high-contrast`,
      options(),
    );
    expect(page.attributes).toEqual({ 'data-contrast': 'more' });
  });

  it('asks for the cookie choice exactly when needsCookieChoice does', () => {
    const versions = { analytics: CONSENT.analytics, marketing: null };
    const stamp = new Date('2026-11-01T10:00:00Z');
    const values = [
      '',
      'garbage',
      'a=1&m=0',
      'a=2&m=0&t=1',
      serializeCookieChoice({
        analytics: true,
        marketing: false,
        analyticsVersion: CONSENT.analytics,
        marketingVersion: null,
        savedAt: stamp,
      }),
      serializeCookieChoice({
        analytics: false,
        marketing: false,
        analyticsVersion: 'cookies-analytics@2026-01-01',
        marketingVersion: null,
        savedAt: stamp,
      }),
      encodeURIComponent(
        serializeCookieChoice({
          analytics: false,
          marketing: true,
          analyticsVersion: CONSENT.analytics,
          marketingVersion: 'x',
          savedAt: stamp,
        }),
      ),
      '%E0%A4%A',
    ];
    for (const value of values) {
      const needed = needsCookieChoice(parseCookieChoice(value), versions);
      const page = paint(`${CONSENT_COOKIE}=${value}`, options(CONSENT));
      expect(page.attributes['data-consent'], value).toBe(needed ? 'needed' : undefined);
    }
  });

  it('never asks when the agency offers no optional purpose', () => {
    expect(paint('', options(NO_CONSENT)).attributes['data-consent']).toBeUndefined();
  });

  it('marks the session hint only for "1"', () => {
    expect(paint(`${SIGNED_IN_HINT_COOKIE}=1`, options()).attributes).toEqual({
      'data-signed-in': 'true',
    });
    expect(paint(`${SIGNED_IN_HINT_COOKIE}=0`, options()).attributes).toEqual({});
  });

  it('holds prices back exactly when resolveDisplayCurrency picks a currency other than EUR', () => {
    const cookies = ['', 'EUR', 'USD', 'GBP', 'CHF', 'XYZ'];
    const languageLists: string[][] = [
      [],
      ['es'],
      ['en-US', 'en'],
      ['fr-CA', 'en-CA'],
      ['de', 'en-GB'],
      ['zh-Hant-TW', 'en-US'],
      ['es-419', 'en-US'],
      ['de-CH'],
    ];
    for (const cookie of cookies) {
      for (const languages of languageLists) {
        const code = resolveDisplayCurrency({
          cookie,
          acceptLanguage: languages.join(','),
          enabled: ENABLED,
        });
        const page = paint(
          cookie ? `${CURRENCY_COOKIE}=${cookie}` : '',
          options(),
          languages,
        );
        expect(page.attributes['data-money'], `${cookie} ${languages.join(',')}`).toBe(
          code === 'EUR' ? undefined : 'pending',
        );
      }
    }
  });

  it('holds back what depends on the query whenever the address carries one (P8a)', () => {
    for (const search of ['?province=CU03', '?trips=a,b', '?q=x&sort=price-asc', '?x']) {
      expect(paint('', options(), [], search).attributes, search).toEqual({
        [QUERY_PENDING_ATTRIBUTE]: 'pending',
      });
    }
    // location.search is "" without a query, and "?" alone is not one.
    expect(paint('', options(), [], '').attributes).toEqual({});
    expect(paint('', options(), [], '?').attributes).toEqual({});
  });

  it('hides the dismissed advisories by id, and only well-formed ids', () => {
    const id = '0b9f3a52-5c3e-4a8e-9a43-3f3d5f1c2e10';
    const page = paint(
      `${DISMISSED_ADVISORIES_COOKIE}=${id},"]{}body{display:none}`,
      options(),
    );
    expect(page.styles).toEqual([`[data-advisory-id="${id}"]{display:none}`]);
  });

  it('inlines as a standalone script: it runs with nothing from this module in scope', () => {
    const script = prePaintScript(options(CONSENT));
    const page: FakePage = { attributes: {}, styles: [] };
    const document = {
      cookie: `${DISPLAY_COOKIE}=large-text; ${SIGNED_IN_HINT_COOKIE}=1`,
      location: { search: '?province=CU03' },
      documentElement: {
        setAttribute: (name: string, value: string) => {
          page.attributes[name] = value;
        },
      },
      head: null,
      createElement: () => ({ textContent: null }),
    };
    new Function('document', 'navigator', script)(document, { languages: ['en-US'] });
    expect(page.attributes).toEqual({
      'data-text-size': 'large',
      'data-consent': 'needed',
      'data-signed-in': 'true',
      'data-money': 'pending',
      'data-query': 'pending',
    });
  });

  it('escapes < in the options so they cannot close the script element', () => {
    const script = prePaintScript({
      consent: { analytics: '</script><script>alert(1)</script>', marketing: null },
      currencies: {},
    });
    expect(script).not.toContain('</script>');
  });
});
