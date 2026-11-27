'use client';

import { SIGNED_IN_HINT_COOKIE } from '@ota/domain';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { authClient } from '@/lib/auth-client';

/** As the session cookie (7 days); it is written again on every page the API confirms. */
const HINT_MAX_AGE = 60 * 60 * 24 * 7;

interface SessionContextValue {
  /** Whether the visitor is signed in: the device hint until the API has answered. */
  signedIn: boolean;
  /** Whether the API has answered for this page. */
  confirmed: boolean;
}

const SessionContext = createContext<SessionContextValue>({
  signedIn: false,
  confirmed: false,
});

function readHint(): boolean {
  return document.cookie
    .split(';')
    .some((part) => part.trim() === `${SIGNED_IN_HINT_COOKIE}=1`);
}

/**
 * Signed in or not, read in the browser (`docs/cacheable-pages-plan.md` P3a),
 * so the layout's HTML is the same for every visitor. The top-of-page script
 * marks `<html data-signed-in>` from the device hint before the first paint;
 * once the API answers, this keeps the hint and the mark in step with the
 * session. The hint decides nothing: every account page and write asks the API.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const session = authClient.useSession();
  const [hint, setHint] = useState(false);
  const confirmed = !session.isPending;
  const signedIn = confirmed ? Boolean(session.data?.user) : hint;

  useEffect(() => {
    setHint(readHint());
  }, []);

  useEffect(() => {
    if (!confirmed) return;
    const root = document.documentElement;
    if (signedIn) {
      document.cookie = `${SIGNED_IN_HINT_COOKIE}=1; Path=/; Max-Age=${HINT_MAX_AGE}; SameSite=Lax`;
      root.setAttribute('data-signed-in', 'true');
    } else {
      document.cookie = `${SIGNED_IN_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
      root.removeAttribute('data-signed-in');
    }
  }, [confirmed, signedIn]);

  return (
    <SessionContext.Provider value={{ signedIn, confirmed }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  return useContext(SessionContext);
}
