import type { ReactNode } from 'react';

/**
 * A pass-through: the locale layout and `global-not-found.tsx` each render
 * the `<html>` (SiteDocument). Next requires a root layout; the locale is a
 * route segment below it.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return children;
}
