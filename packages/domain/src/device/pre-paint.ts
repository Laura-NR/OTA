/**
 * What a public page needs from the visitor's own cookies before it is drawn
 * (`docs/cacheable-pages-plan.md` P3a–P5a). A cached page is the same for
 * everyone, so its server HTML carries no per-visitor state; this marks the
 * page's root from the device's cookies before the first paint, and the
 * storefront's CSS keys on the marks:
 *
 * - `data-text-size`, `data-motion`, `data-bandwidth`, `data-contrast`: the
 *   display modes (`ota_display`), as `displayAttributes` sets them later;
 * - `data-consent="needed"`: the cookie banner is due (`needsCookieChoice`);
 * - `data-signed-in`: the device hint that a session exists (it decides
 *   nothing; the browser confirms it with the API);
 * - `data-money="pending"`: the visitor's display currency is not EUR, so the
 *   server's EUR prices stay invisible until the browser has converted them;
 * - `data-query="pending"`: the address carries a query (a list's filters, the
 *   trips to compare), which the server rendered without, so what depends on
 *   it stays invisible until the browser has applied it (P8a);
 * - a style hiding the info and caution advisories the visitor dismissed.
 *
 * The storefront inlines this function's source (`prePaint.toString()`), so it
 * must refer to its arguments only and avoid syntax a bundler rewrites into
 * helpers (spread, destructuring, `for…of`, `?.`, `??`).
 */

/** The device hint that a session exists (P3a): "1" or absent. No identity. */
export const SIGNED_IN_HINT_COOKIE = 'ota_signed_in';

/** The visitor's dismissed info and caution advisories (M7 D8): comma-separated ids. */
export const DISMISSED_ADVISORIES_COOKIE = 'ota_advisories_dismissed';

/** Set on the page's root while the address's query waits for the browser (P8a). */
export const QUERY_PENDING_ATTRIBUTE = 'data-query';

/** The attribute an info or caution advisory's banner carries, for the dismissed style. */
export const ADVISORY_ID_ATTRIBUTE = 'data-advisory-id';

export interface PrePaintOptions {
  /** The cookie words' versions in force; null where the purpose is not offered. */
  consent: { analytics: string | null; marketing: string | null };
  /** The enabled display currencies, each with the regions that default to it. */
  currencies: Record<string, readonly string[]>;
}

/** The parts of `document` the function touches. */
export interface PrePaintDocument {
  cookie: string;
  location: { search: string };
  documentElement: { setAttribute(name: string, value: string): void };
  head: { appendChild(node: PrePaintStyle): unknown } | null;
  createElement(tag: 'style'): PrePaintStyle;
}

export interface PrePaintStyle {
  textContent: string | null;
}

export function prePaint(
  doc: PrePaintDocument,
  languages: readonly string[],
  options: PrePaintOptions,
): void {
  const root = doc.documentElement;
  const jar: Record<string, string> = {};
  const parts = doc.cookie ? doc.cookie.split(';') : [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = (parts[i] || '').trim();
    const eq = part.indexOf('=');
    if (eq > 0 && !Object.prototype.hasOwnProperty.call(jar, part.slice(0, eq))) {
      jar[part.slice(0, eq)] = part.slice(eq + 1);
    }
  }
  const read = (name: string): string =>
    (Object.prototype.hasOwnProperty.call(jar, name) && jar[name]) || '';

  // Display modes (ota_display): tokens joined by ".".
  const modes = read('ota_display').split('.');
  const has = (token: string): boolean => {
    for (let i = 0; i < modes.length; i += 1) {
      if ((modes[i] || '').trim() === token) return true;
    }
    return false;
  };
  if (has('large-text')) root.setAttribute('data-text-size', 'large');
  if (has('reduce-motion')) root.setAttribute('data-motion', 'reduce');
  if (has('low-bandwidth')) root.setAttribute('data-bandwidth', 'low');
  if (has('high-contrast')) root.setAttribute('data-contrast', 'more');

  // The cookie banner (ota_consent): due unless a valid choice covers the words in force.
  const offered: string[] = [];
  if (options.consent.analytics !== null) offered.push('analytics');
  if (options.consent.marketing !== null) offered.push('marketing');
  if (offered.length > 0) {
    let raw = read('ota_consent');
    let valid = raw !== '';
    if (valid && raw.indexOf('%') !== -1) {
      try {
        raw = decodeURIComponent(raw);
      } catch {
        valid = false;
      }
    }
    let needed = true;
    if (valid) {
      const params = new URLSearchParams(raw);
      const flag = (key: string): boolean =>
        params.get(key) === '1' || params.get(key) === '0';
      const stamp = params.get('t') || '';
      if (
        flag('a') &&
        flag('m') &&
        /^\d+$/.test(stamp) &&
        Number.isSafeInteger(Number(stamp))
      ) {
        needed = false;
        for (let i = 0; i < offered.length; i += 1) {
          const purpose = offered[i];
          const saved = params.get(purpose === 'analytics' ? 'av' : 'mv') || null;
          const current =
            purpose === 'analytics'
              ? options.consent.analytics
              : options.consent.marketing;
          if (saved !== current) needed = true;
        }
      }
    }
    if (needed) root.setAttribute('data-consent', 'needed');
  }

  // The session hint.
  if (read('ota_signed_in') === '1') root.setAttribute('data-signed-in', 'true');

  // The display currency: the cookie's choice, else the first browser-language region's.
  const enabled = Object.keys(options.currencies);
  const chosen = read('ota_currency');
  let money = 'EUR';
  if (chosen === 'EUR' || enabled.indexOf(chosen) !== -1) {
    money = chosen;
  } else {
    let region = '';
    for (let i = 0; i < languages.length && region === ''; i += 1) {
      const subtags = (languages[i] || '').trim().split('-');
      for (let j = 1; j < subtags.length; j += 1) {
        const subtag = subtags[j] || '';
        if (/^[A-Za-z]{2}$/.test(subtag)) {
          region = subtag.toUpperCase();
          break;
        }
      }
    }
    for (let i = 0; i < enabled.length && region !== ''; i += 1) {
      const code = enabled[i] || '';
      if ((options.currencies[code] || []).indexOf(region) !== -1) {
        money = code;
        break;
      }
    }
  }
  if (money !== 'EUR') root.setAttribute('data-money', 'pending');

  // A query the server rendered without (filters, compared trips).
  if (doc.location.search.length > 1) root.setAttribute('data-query', 'pending');

  // Dismissed info and caution advisories stay hidden.
  const dismissed = read('ota_advisories_dismissed').split(',');
  const rules: string[] = [];
  for (let i = 0; i < dismissed.length; i += 1) {
    const id = (dismissed[i] || '').trim();
    if (/^[0-9a-f-]{36}$/i.test(id)) {
      rules.push('[data-advisory-id="' + id + '"]{display:none}');
    }
  }
  if (rules.length > 0 && doc.head) {
    const style = doc.createElement('style');
    style.textContent = rules.join('');
    doc.head.appendChild(style);
  }
}

/**
 * The inline script for a page: `prePaint`'s source called with the page's
 * options. JSON-encoded, with `<` escaped so nothing in the options can close
 * the script element.
 */
export function prePaintScript(options: PrePaintOptions): string {
  const json = JSON.stringify(options).replace(/</g, '\\u003c');
  return `(${prePaint.toString()})(document,navigator.languages||[navigator.language],${json});`;
}
