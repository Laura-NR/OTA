'use client';

import {
  DEFAULT_DISPLAY_PREFERENCES,
  DISPLAY_COOKIE,
  displayAttributes,
  parseDisplayPreferences,
  serializeDisplayPreferences,
  type DisplayPreferences,
} from '@ota/domain';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';

/** A year: the preference is the device's until the traveler changes it. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

interface DisplayContextValue {
  preferences: DisplayPreferences;
  /** Whether `preferences` were read from the cookie (false in the server's HTML). */
  loaded: boolean;
  update: (change: Partial<DisplayPreferences>) => void;
}

const DisplayContext = createContext<DisplayContextValue | null>(null);

/**
 * The device's display preferences (Account board, DS 05), read from the
 * cookie once the page is in the browser; the top-of-page script has already
 * set the `<html>` attributes from it before the first paint
 * (`docs/cacheable-pages-plan.md` P5a), so the server renders the defaults.
 * A change writes the cookie, so the next page shows in that mode from its
 * first paint, and sets the `<html>` attributes, so this page switches at once.
 */
export function DisplayProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<DisplayPreferences>(
    DEFAULT_DISPLAY_PREFERENCES,
  );
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const prefix = `${DISPLAY_COOKIE}=`;
    const part = document.cookie
      .split(';')
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith(prefix));
    setPreferences(parseDisplayPreferences(part?.slice(prefix.length)));
    setLoaded(true);
  }, []);

  const update = useCallback(
    (change: Partial<DisplayPreferences>) => {
      const next = { ...preferences, ...change };
      const value = serializeDisplayPreferences(next);
      document.cookie = value
        ? `${DISPLAY_COOKIE}=${value}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`
        : `${DISPLAY_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
      const root = document.documentElement;
      for (const [name, attribute] of Object.entries(displayAttributes(next))) {
        if (attribute) {
          root.setAttribute(name, attribute);
        } else {
          root.removeAttribute(name);
        }
      }
      setPreferences(next);
    },
    [preferences],
  );

  const value = useMemo(
    () => ({ preferences, loaded, update }),
    [preferences, loaded, update],
  );
  return <DisplayContext.Provider value={value}>{children}</DisplayContext.Provider>;
}

export function useDisplayPreferences(): DisplayContextValue {
  const value = useContext(DisplayContext);
  if (!value) {
    throw new Error('useDisplayPreferences needs a DisplayProvider');
  }
  return value;
}
