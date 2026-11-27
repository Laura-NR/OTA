import { buttonClassName, cn } from '@ota/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import Image from 'next/image';

import { CurrencyMenu } from '@/components/currency/currency-menu';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { PrimaryNav } from '@/components/primary-nav';
import { SiteMenu } from '@/components/site-menu';
import { Link } from '@/i18n/navigation';
import { brand } from '@/lib/brand';
import { TOUCH_ROW } from '@/lib/button';
import { COMPACT_HEADER_LOCALES } from '@/lib/site-nav';

/**
 * The Home header (DS 07): sticky on the cream page. From `lg` the link row
 * and sign-in sit beside the 28 px wordmark, and "Talk to a specialist" joins
 * them as a secondary button from `xl` (DS 07 also draws it as a text button at
 * `lg`, where the six links leave no room for it); below `lg` a menu button
 * opens the drawer, and sign-in stays in the header from `md`. With larger
 * text, or in a locale whose labels are too long (`data-header="compact"`), the
 * drawer stays until `xl` and the specialist button is left out. Both "Sign
 * in" and "Account" are in the HTML; `<html data-signed-in>` (the session
 * hint, `docs/cacheable-pages-plan.md` P3a) shows one, so the header is the
 * same for every visitor.
 */
export async function SiteHeader({ agencyName }: { agencyName: string }) {
  const t = await getTranslations('nav');
  const compact = COMPACT_HEADER_LOCALES.has(await getLocale());

  return (
    <header
      data-header={compact ? 'compact' : undefined}
      className="group/header sticky top-0 z-30 border-b bg-page"
    >
      <div className="mx-auto flex h-16 max-w-container items-center gap-6 px-6 max-sm:[[data-text-size=large]_&]:gap-3 md:px-8 lg:h-[72px] lg:px-10">
        <Link
          href="/"
          aria-label={t('homeLabel', { agency: agencyName })}
          className={cn('shrink-0', TOUCH_ROW)}
        >
          {/* 28 px at every text size: a logo, not text (Phase 1). */}
          <Image
            src={brand.wordmark}
            alt=""
            className="h-[28px] w-auto"
            priority
            unoptimized
          />
        </Link>
        <PrimaryNav />
        <div className="ml-auto flex items-center gap-2">
          {/* Below sm the language is in the drawer (DS-Mobile-Patterns): at 320 px the
              pills beside the menu ran 11 px into the row's 24 px gutter. */}
          <LocaleSwitcher className="hidden sm:flex" />
          {/* The currency fits here only while the links are in the drawer: below md it is
              in the drawer (DS-Mobile-Patterns), from lg in the footer. */}
          <CurrencyMenu className="hidden md:block lg:hidden" />
          <Link
            href="/login"
            className={cn(
              buttonClassName({ variant: 'tertiary', size: 'sm' }),
              'hidden md:inline-flex md:[[data-signed-in]_&]:hidden',
            )}
          >
            {t('signIn')}
          </Link>
          <Link
            href="/account"
            className={cn(
              buttonClassName({ variant: 'tertiary', size: 'sm' }),
              'hidden md:[[data-signed-in]_&]:inline-flex',
            )}
          >
            {t('account')}
          </Link>
          <Link
            href="/support"
            className={cn(
              buttonClassName({ variant: 'secondary' }),
              'hidden xl:inline-flex xl:[[data-text-size=large]_&]:hidden xl:group-data-[header=compact]/header:hidden',
            )}
          >
            {t('specialist')}
          </Link>
          {/* Larger text or long labels: the menu drawer stands in for the nav until xl. */}
          <SiteMenu
            variant="header"
            className="lg:hidden lg:[[data-text-size=large]_&]:inline-flex xl:[[data-text-size=large]_&]:hidden lg:group-data-[header=compact]/header:inline-flex xl:group-data-[header=compact]/header:hidden"
          />
        </div>
      </div>
    </header>
  );
}
