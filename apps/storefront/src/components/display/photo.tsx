'use client';

import { cn, Icon } from '@ota/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useDisplayPreferences } from './display-provider';

/**
 * A catalogue photo. In low-bandwidth mode (DS 05) it is a "Load photo"
 * button in the photo's place until tapped, so the page downloads text
 * first; otherwise the image itself. `className` positions both. Until the
 * preferences are read from the cookie (the server's HTML) it renders both,
 * and the mode the top-of-page script set on `<html>` shows one
 * (`docs/cacheable-pages-plan.md` P5a); the image is lazy there, so a hidden
 * one is never downloaded.
 */
export function Photo({
  src,
  alt,
  className,
}: {
  src: string;
  alt: string;
  className?: string;
}) {
  const t = useTranslations('display');
  const { preferences, loaded } = useDisplayPreferences();
  const [requested, setRequested] = useState(false);

  const button = (extra?: string) => (
    <button
      type="button"
      onClick={() => setRequested(true)}
      aria-label={alt ? t('loadPhotoOf', { alt }) : undefined}
      className={cn(
        'flex items-center justify-center gap-2 bg-sunken text-body-sm font-semibold text-primary-700 underline-offset-[3px] hover:underline',
        className,
        extra,
      )}
    >
      <Icon name="image" />
      {t('loadPhoto')}
    </button>
  );

  if (!loaded) {
    return (
      <>
        {button('[:root:not([data-bandwidth=low])_&]:hidden')}
        <img
          src={src}
          alt={alt}
          loading="lazy"
          className={cn(className, '[[data-bandwidth=low]_&]:hidden')}
        />
      </>
    );
  }
  if (preferences.lowBandwidth && !requested) {
    return button();
  }
  return <img src={src} alt={alt} className={className} />;
}
