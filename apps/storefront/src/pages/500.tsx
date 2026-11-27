import Head from 'next/head';
import { useEffect, useState } from 'react';

import {
  errorLanguageOf,
  errorTitle,
  ServerErrorPage,
  type ErrorLanguage,
} from '@/components/server-error';

/**
 * The page Next serves when it cannot render a page on the server at all,
 * as when a public page has no kept copy yet and the API is down
 * (`docs/cacheable-pages-plan.md` P7a): built once at build time, so it needs
 * nothing at run time. A failed render never reaches `app/…/error.tsx` or
 * `app/global-error.tsx`; Next looks for this page first. The address is the
 * page that failed, read in the browser for the language order and the
 * reference.
 */
export default function ServerError() {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => {
    setPath(window.location.pathname);
  }, []);
  const first: ErrorLanguage = errorLanguageOf(path);

  useEffect(() => {
    document.documentElement.lang = first;
  }, [first]);

  return (
    <>
      <Head>
        <meta name="robots" content="noindex" />
        <title>{errorTitle(first)}</title>
      </Head>
      <ServerErrorPage first={first} reference={path ? `500 · ${path}` : null} />
    </>
  );
}
