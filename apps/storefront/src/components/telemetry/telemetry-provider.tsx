'use client';

import {
  CONSENT_COOKIE,
  TELEMETRY_EVENTS,
  consentLevel,
  cookiePermissions,
  deviceTypeFor,
  needsCookieChoice,
  networkFor,
  parseCookieChoice,
  screenForPath,
  stackHash,
  viewportFor,
  type ConsentLevel,
  type CookieChoice,
  type CookiePermissions,
  type ParamValue,
  type TelemetryContext,
  type TelemetryEventName,
  type TelemetryInput,
} from '@ota/domain';
import { TELEMETRY_BATCH_MAX } from '@ota/schemas';
import { useLocale } from 'next-intl';
import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

import { useCurrency } from '@/components/currency/currency-provider';
import { useSession } from '@/components/session/session-provider';
import {
  TELEMETRY_ENDPOINT,
  TELEMETRY_SESSION_KEY,
  declaredEvent,
  textVersions,
  writeConsentCookie,
  type CookieTexts,
} from '@/lib/telemetry';

import { CookieBanner } from './cookie-banner';

export type ConsentSource = 'banner' | 'settings';

export interface CookieSelection {
  analytics: boolean;
  marketing: boolean;
}

interface TelemetryContextValue {
  /**
   * Queue one event; dropped unless consented or essential. `sendNow` sends
   * it at once, for an event right before the page is left (a form submit,
   * a redirect to the wire page), where a keepalive fetch outlives the page.
   */
  track: (
    event: TelemetryEventName,
    params?: Record<string, ParamValue>,
    sendNow?: boolean,
  ) => void;
  choice: CookieChoice | null;
  /** Whether `choice` has been read from the device yet (it is null before). */
  choiceLoaded: boolean;
  permissions: CookiePermissions;
  texts: CookieTexts;
  save: (selection: CookieSelection, source: ConsentSource) => void;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

/** How long events wait for more before a batch goes out. */
const FLUSH_DELAY_MS = 2_000;
/** Events kept while the network is down; older ones are dropped. */
const MAX_QUEUED = 100;
/** Error events per page load, so a failing render cannot flood the sink. */
const MAX_ERRORS = 5;

function randomSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `s_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The T-Events shell (Phase 8 item 1): it owns the cookie choice (DS 04
 * consent) and the event queue, adds the common parameters to every event,
 * and reads `data-analytics-*` on clicks (on a form, on its submit) so
 * components never hand-write a tracking call for a plain click or search.
 * Analytics events go out only with the analytics consent; essential ones
 * (bookings, payments, errors, the choice itself) always, without the
 * session id. A signed-in traveler's choice is also written to the consent
 * log, which keeps the evidence; the cookie is what this device obeys.
 */
export function TelemetryProvider({
  texts,
  locales,
  children,
}: {
  texts: CookieTexts;
  locales: readonly string[];
  children: ReactNode;
}) {
  const locale = useLocale();
  // Never null under the app router; the type allows it since `pages/` (the 500) exists.
  const pathname = usePathname() ?? '';
  const { signedIn } = useSession();
  const { codeNow } = useCurrency();
  // The server's HTML is the same for every visitor: the choice is read from
  // the cookie once in the browser (`docs/cacheable-pages-plan.md` P5a).
  const [choice, setChoice] = useState<CookieChoice | null>(null);
  const [loaded, setLoaded] = useState(false);
  const versions = useMemo(() => textVersions(texts), [texts]);
  const permissions = useMemo(
    () => cookiePermissions(choice, versions),
    [choice, versions],
  );
  const level = useRef<ConsentLevel>(consentLevel(permissions));
  level.current = consentLevel(permissions);

  const queue = useRef<TelemetryInput[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const memorySession = useRef<string | null>(null);
  const lastPath = useRef<string | null>(null);
  /** Whether this screen's page_view went out with analytics consent. */
  const viewCounted = useRef(false);
  const errors = useRef(0);

  /** True once this tab has an analytics session (sessionStorage outlives a remount). */
  const hasSession = useCallback((): boolean => {
    try {
      return window.sessionStorage.getItem(TELEMETRY_SESSION_KEY) !== null;
    } catch {
      return memorySession.current !== null;
    }
  }, []);

  const sessionId = useCallback((): string => {
    try {
      const kept = window.sessionStorage.getItem(TELEMETRY_SESSION_KEY);
      if (kept) {
        return kept;
      }
      const created = randomSessionId();
      window.sessionStorage.setItem(TELEMETRY_SESSION_KEY, created);
      return created;
    } catch {
      // Storage refused (a private window): keep one id for this page instead.
      memorySession.current ??= randomSessionId();
      return memorySession.current;
    }
  }, []);

  const flush = useCallback((leaving = false) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    while (queue.current.length > 0) {
      const batch = queue.current.splice(0, TELEMETRY_BATCH_MAX);
      const body = JSON.stringify({ events: batch });
      // A page being left cannot wait for a response; a beacon outlives it.
      if (leaving && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(
          TELEMETRY_ENDPOINT,
          new Blob([body], { type: 'application/json' }),
        );
        continue;
      }
      void fetch(TELEMETRY_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {
        // The network is down: keep the batch for the next flush.
        queue.current = [...batch, ...queue.current].slice(-MAX_QUEUED);
      });
    }
  }, []);

  const track = useCallback(
    (
      event: TelemetryEventName,
      params: Record<string, ParamValue> = {},
      sendNow = false,
    ) => {
      const consent = level.current;
      if (consent === 'essential' && !TELEMETRY_EVENTS[event].essential) {
        return;
      }
      const width = window.innerWidth;
      const device = deviceTypeFor(width);
      const connection = (
        navigator as Navigator & { connection?: { effectiveType?: string } }
      ).connection;
      const context: TelemetryContext = {
        ...(consent === 'essential' ? {} : { session_id: sessionId() }),
        app: device === 'phone' ? 'mobile_web' : 'web',
        screen: screenForPath(window.location.pathname, locales),
        locale,
        currency: codeNow(),
        device_type: device,
        viewport: viewportFor(width),
        network: networkFor(navigator.onLine, connection?.effectiveType),
        consent,
      };
      queue.current.push({
        event,
        ts: new Date().toISOString(),
        context: { ...context },
        params,
      });
      queue.current = queue.current.slice(-MAX_QUEUED);
      if (sendNow || queue.current.length >= TELEMETRY_BATCH_MAX) {
        flush();
      } else if (!timer.current) {
        timer.current = setTimeout(() => flush(), FLUSH_DELAY_MS);
      }
    },
    [codeNow, flush, locale, locales, sessionId],
  );

  const pageView = useCallback(() => {
    // The tab's first counted view is its entry; only an entry carries where
    // the visitor came from.
    const entry = !hasSession();
    const params: Record<string, ParamValue> = { entry };
    if (entry) {
      const referrer = document.referrer ? new URL(document.referrer) : null;
      if (referrer && referrer.host !== window.location.host) {
        params.referrer_host = referrer.hostname;
      }
      const search = new URLSearchParams(window.location.search);
      for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
        const value = search.get(key);
        if (value && /^[A-Za-z0-9_\-.+]{1,64}$/.test(value)) {
          params[key] = value;
        }
      }
    }
    viewCounted.current = level.current !== 'essential';
    track('page_view', params);
  }, [hasSession, track]);

  // The device's choice, before the first page_view below reads the level.
  useEffect(() => {
    const prefix = `${CONSENT_COOKIE}=`;
    const part = document.cookie
      .split(';')
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith(prefix));
    const saved = parseCookieChoice(part?.slice(prefix.length));
    level.current = consentLevel(cookiePermissions(saved, versions));
    setChoice(saved);
    setLoaded(true);
  }, [versions]);

  // The top-of-page script's mark follows the choice, so the banner's CSS gate agrees.
  const bannerDue = needsCookieChoice(choice, versions);
  useEffect(() => {
    if (!loaded) return;
    if (bannerDue) {
      document.documentElement.setAttribute('data-consent', 'needed');
    } else {
      document.documentElement.removeAttribute('data-consent');
    }
  }, [loaded, bannerDue]);

  // A locale switch remounts the [locale] layout: send what is queued first.
  useEffect(() => () => flush(true), [flush]);

  // One page_view per screen render; filter changes in the query are not views.
  useEffect(() => {
    if (lastPath.current === pathname) {
      return;
    }
    lastPath.current = pathname;
    pageView();
  }, [pathname, pageView]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-analytics-event]')
          : null;
      // A form declares its event for the submit, not for clicks inside it.
      const declared =
        target && !(target instanceof HTMLFormElement) ? declaredEvent(target) : null;
      if (!target || !declared) {
        return;
      }
      if (
        declared.event === 'nav_clicked' &&
        declared.params.to_screen === undefined &&
        target instanceof HTMLAnchorElement
      ) {
        const url = new URL(target.href);
        if (url.origin !== window.location.origin) {
          return;
        }
        declared.params.to_screen = screenForPath(url.pathname, locales);
      }
      track(declared.event, declared.params);
    }
    function onSubmit(event: SubmitEvent) {
      const declared =
        event.target instanceof HTMLFormElement ? declaredEvent(event.target) : null;
      if (declared) {
        track(declared.event, declared.params, true);
      }
    }
    function onHidden() {
      if (document.visibilityState === 'hidden') {
        flush(true);
      }
    }
    function onLeave() {
      flush(true);
    }
    function onError(message: string) {
      if (errors.current >= MAX_ERRORS) {
        return;
      }
      errors.current += 1;
      track('client_error', { stack_hash: stackHash(message) });
    }
    function onWindowError(event: ErrorEvent) {
      onError(`${event.message}\n${event.filename}:${event.lineno}`);
    }
    function onRejection(event: PromiseRejectionEvent) {
      const reason = event.reason as unknown;
      onError(
        reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason),
      );
    }
    let offlineSince: number | null = navigator.onLine ? null : Date.now();
    function onOffline() {
      offlineSince = Date.now();
      track('offline_mode_entered');
    }
    function onOnline() {
      const seconds =
        offlineSince === null ? 0 : Math.round((Date.now() - offlineSince) / 1000);
      offlineSince = null;
      track('offline_mode_left', { duration_s: seconds });
      flush();
    }

    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [flush, locales, track]);

  const save = useCallback(
    (selection: CookieSelection, source: ConsentSource) => {
      const next: CookieChoice = {
        analytics: selection.analytics && versions.analytics !== null,
        marketing: selection.marketing && versions.marketing !== null,
        analyticsVersion: versions.analytics,
        marketingVersion: versions.marketing,
        savedAt: new Date(),
      };
      writeConsentCookie(next);
      setChoice(next);
      level.current = consentLevel(cookiePermissions(next, versions));
      if (level.current === 'essential') {
        // A withdrawal also takes back what is still queued.
        queue.current = queue.current
          .filter(
            (input) => TELEMETRY_EVENTS[input.event as TelemetryEventName].essential,
          )
          .map((input) => {
            const context: Record<string, unknown> = {
              ...input.context,
              consent: 'essential',
            };
            delete context.session_id;
            return { ...input, context };
          });
        try {
          window.sessionStorage.removeItem(TELEMETRY_SESSION_KEY);
        } catch {
          // Storage refused: there is no stored id to remove.
        }
        memorySession.current = null;
      }
      // This screen's view first: it is the tab's entry, before the choice
      // event starts the session.
      if (level.current !== 'essential' && !viewCounted.current) {
        pageView();
      }
      track('consent_set', {
        analytics: next.analytics,
        marketing: next.marketing,
        source,
      });
      flush();

      if (signedIn) {
        // The consent log (M3) keeps the evidence of a signed-in traveler's
        // choice. A failed write leaves the device's choice in force; the
        // log catches up the next time the traveler chooses.
        const purposes = [
          {
            purpose: 'COOKIES_ANALYTICS',
            text: texts.analytics,
            granted: next.analytics,
          },
          {
            purpose: 'COOKIES_MARKETING',
            text: texts.marketing,
            granted: next.marketing,
          },
        ] as const;
        for (const { purpose, text, granted } of purposes) {
          if (!text) {
            continue;
          }
          void fetch('/api/ota/me/consents', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              purpose,
              granted,
              textVersion: text.version,
              source: 'COOKIE_BANNER',
              locale,
            }),
          }).catch(() => undefined);
        }
      }
    },
    [flush, locale, pageView, signedIn, texts, track, versions],
  );

  const value = useMemo(
    () => ({ track, choice, choiceLoaded: loaded, permissions, texts, save }),
    [track, choice, loaded, permissions, texts, save],
  );
  const onSettingsPage = screenForPath(pathname, locales) === 'CookieSettings';

  return (
    <TelemetryContext.Provider value={value}>
      {bannerDue && !onSettingsPage ? <CookieBanner /> : null}
      {children}
    </TelemetryContext.Provider>
  );
}

export function useTelemetry(): TelemetryContextValue {
  const value = useContext(TelemetryContext);
  if (!value) {
    throw new Error('useTelemetry needs a TelemetryProvider');
  }
  return value;
}
