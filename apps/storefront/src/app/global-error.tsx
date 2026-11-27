'use client';

import '@ota/ui/styles.css';

import './globals.css';

import { usePathname } from 'next/navigation';

import { errorLanguageOf, errorTitle, ServerErrorPage } from '@/components/server-error';
import { fontVariables } from '@/lib/font';

/**
 * A failure of the site's layout once the page is in the browser (a client
 * navigation): the same 500 as `pages/500.tsx`, which Next serves when the
 * server cannot render a page at all. It replaces the whole document.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  const first = errorLanguageOf(pathname);
  return (
    <html lang={first} className={fontVariables}>
      <head>
        <meta name="robots" content="noindex" />
        <title>{errorTitle(first)}</title>
      </head>
      <body className="min-h-screen antialiased">
        <ServerErrorPage
          first={first}
          reference={error.digest ?? (pathname ? `500 · ${pathname}` : null)}
        />
      </body>
    </html>
  );
}
