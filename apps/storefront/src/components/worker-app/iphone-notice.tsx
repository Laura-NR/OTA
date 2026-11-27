'use client';

import { Alert } from '@ota/ui';
import { useEffect, useState } from 'react';

/**
 * "The app is Android only" for a visitor on an iPhone or iPad. The page is
 * the same for everyone (`docs/cacheable-pages-plan.md` P8a), so the phone is
 * read in the browser.
 */
export function IphoneNotice({ title, text }: { title: string; text: string }) {
  const [iphone, setIphone] = useState(false);
  useEffect(() => {
    setIphone(/iPhone|iPad|iPod/.test(navigator.userAgent));
  }, []);
  return iphone ? (
    <Alert variant="warning" title={title}>
      {text}
    </Alert>
  ) : null;
}
