import '@ota/ui/styles.css';

import '../app/globals.css';

import type { AppProps } from 'next/app';

import { fontFamilies } from '@/lib/font';

/**
 * The pages router holds one page, the 500 (`pages/500.tsx`); every other page
 * is in `app/`. The site's stylesheet loads here, and the font tokens are set
 * on `:root`, where the type tokens resolve (`lib/font.ts`).
 */
export default function ErrorPagesApp({ Component, pageProps }: AppProps) {
  return (
    <>
      <style>{`:root{--font-display:${fontFamilies.display};--font-body:${fontFamilies.body};--font-mono:${fontFamilies.mono};}`}</style>
      <Component {...pageProps} />
    </>
  );
}
