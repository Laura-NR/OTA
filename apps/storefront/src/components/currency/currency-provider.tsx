'use client';

import {
  BASE_CURRENCY,
  CURRENCY_COOKIE,
  resolveDisplayCurrency,
  type DisplayCurrencyCode,
  type ShownCurrency,
} from '@ota/domain';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

import { useSession } from '@/components/session/session-provider';
import { useRouter } from '@/i18n/navigation';
import type { DisplayMoney } from '@/lib/display-money';

/** A year, as the other display settings. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

interface CurrencyContextValue {
  display: DisplayMoney;
  /** Whether a change is on its way to the server. */
  pending: boolean;
  choose: (code: ShownCurrency) => Promise<void>;
  /**
   * The currency shown now, or the one this device will show before the
   * provider has picked it (an event sent from the first render's effects).
   */
  codeNow: () => ShownCurrency;
}

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

function cookieChoice(): string | null {
  const prefix = `${CURRENCY_COOKIE}=`;
  const part = document.cookie
    .split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix));
  return part ? part.slice(prefix.length) : null;
}

function browserLanguages(): string {
  return (navigator.languages ?? [navigator.language]).join(',');
}

/**
 * The visitor's display currency (`docs/schema-m9-display-currencies.md`
 * C4a), picked in the browser (`docs/cacheable-pages-plan.md` P4a): the saved
 * choice of a signed-in traveler, then the `ota_currency` cookie, then the
 * browser language. The server renders EUR with the day's rates; while the
 * top-of-page script expects another currency it marks `<html
 * data-money="pending">`, which keeps every `[data-price]` invisible until the
 * prices here are converted. A choice writes the cookie, saves it on the
 * account when signed in, and refreshes the page's server-rendered prices.
 */
export function CurrencyProvider({
  initial,
  children,
}: {
  initial: DisplayMoney;
  children: ReactNode;
}) {
  const router = useRouter();
  const session = useSession();
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState<ShownCurrency>(initial.code);
  const [resolved, setResolved] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const enabledKey = initial.options
    .map((option) => option.code)
    .filter((option) => option !== BASE_CURRENCY)
    .join(',');

  const pick = useCallback(
    (): ShownCurrency =>
      resolveDisplayCurrency({
        saved,
        cookie: cookieChoice(),
        acceptLanguage: browserLanguages(),
        enabled: (enabledKey ? enabledKey.split(',') : []) as DisplayCurrencyCode[],
      }),
    [saved, enabledKey],
  );

  useEffect(() => {
    setCode(pick());
    setResolved(true);
  }, [pick]);

  // The converted prices are in the DOM before the mark goes, so no frame shows EUR.
  useLayoutEffect(() => {
    if (resolved) document.documentElement.removeAttribute('data-money');
  }, [resolved]);

  const signedIn = session.confirmed && session.signedIn;
  useEffect(() => {
    if (!signedIn) {
      setSaved(null);
      return;
    }
    let live = true;
    fetch('/api/ota/me', { headers: { accept: 'application/json' } })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { displayCurrency?: string | null } | null) => {
        if (live) setSaved(body?.displayCurrency ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [signedIn]);

  const current = useRef({ code, resolved, pick });
  current.current = { code, resolved, pick };
  const codeNow = useCallback(
    () => (current.current.resolved ? current.current.code : current.current.pick()),
    [],
  );

  const choose = useCallback(
    async (next: ShownCurrency) => {
      if (next === code) return;
      document.cookie = `${CURRENCY_COOKIE}=${next}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
      setCode(next);
      setPending(true);
      try {
        if (signedIn) {
          setSaved(next);
          // The cookie still carries the choice on this device if this fails.
          await fetch('/api/ota/me/display-currency', {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ currency: next }),
          }).catch(() => undefined);
        }
        router.refresh();
      } finally {
        setPending(false);
      }
    },
    [code, signedIn, router],
  );

  const display = useMemo<DisplayMoney>(
    () => ({
      ...initial,
      code,
      rate: initial.options.find((option) => option.code === code)?.rate ?? null,
      signedIn,
    }),
    [initial, code, signedIn],
  );
  const value = useMemo(
    () => ({ display, pending, choose, codeNow }),
    [display, pending, choose, codeNow],
  );
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency(): CurrencyContextValue {
  const value = useContext(CurrencyContext);
  if (!value) {
    throw new Error('useCurrency needs a CurrencyProvider');
  }
  return value;
}

/** The display currency and rate, for formatting prices in a client component. */
export function useDisplayMoney(): DisplayMoney {
  return useCurrency().display;
}
