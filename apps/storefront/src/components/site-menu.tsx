'use client';

import { cn, Drawer, Icon } from '@ota/ui';
import { useTranslations } from 'next-intl';
import { useId, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { CurrencyMenu } from '@/components/currency/currency-menu';
import { DisplayPreferencesForm } from '@/components/display/display-preferences';
import { LocaleSwitcher } from '@/components/locale-switcher';
import { useSession } from '@/components/session/session-provider';
import { Link, usePathname } from '@/i18n/navigation';
import { isCurrent, PRIMARY_NAV } from '@/lib/site-nav';

export interface SiteMenuProps {
  /** `header`: an icon button; `bottom`: the labelled last slot of the bottom nav. */
  variant: 'header' | 'bottom';
  className?: string;
}

const subscribeNever = () => () => undefined;

/**
 * The menu drawer below `lg` (DS 07, DS-Mobile-Patterns): the header links in
 * 48 px rows, then sign-in or the account, then the language (the header's
 * only place for it below `sm`), the currency and the display preferences. It
 * closes when a link is followed, because the header outlives client
 * navigation. The drawer is portalled to
 * `<body>` once hydrated, so the dialog never sits inside the header's or the
 * bottom bar's landmark.
 */
export function SiteMenu({ variant, className }: SiteMenuProps) {
  const [open, setOpen] = useState(false);
  const { signedIn } = useSession();
  const pathname = usePathname();
  const t = useTranslations('nav');
  const display = useTranslations('display');
  // The header and the bottom bar each render a menu, so ids are per instance.
  const displayTitleId = useId();
  const languageTitleId = useId();
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const close = () => setOpen(false);

  const links = [
    ...PRIMARY_NAV.flatMap((link) =>
      link.href ? [{ key: link.key, href: link.href }] : [],
    ),
    signedIn ? { key: 'account', href: '/account' } : { key: 'signIn', href: '/login' },
  ];

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={cn(
          variant === 'header'
            ? 'inline-flex h-touch w-touch items-center justify-center rounded-md text-primary-600 hover:bg-primary-100'
            : 'flex flex-1 flex-col items-center justify-center gap-1 text-caption text-secondary',
          className,
        )}
      >
        <Icon name="menu" />
        {variant === 'header' ? (
          <span className="sr-only">{t('openMenu')}</span>
        ) : (
          t('menu')
        )}
      </button>
      {hydrated
        ? createPortal(
            <Drawer
              open={open}
              onClose={close}
              title={t('menu')}
              closeLabel={t('closeMenu')}
            >
              <ul className="flex flex-col">
                {links.map((link) => {
                  const current = isCurrent(pathname, link.href);
                  return (
                    <li key={link.key} className="border-b">
                      <Link
                        href={link.href}
                        onClick={close}
                        aria-current={current ? 'page' : undefined}
                        data-analytics-event="nav_clicked"
                        data-analytics-nav={variant === 'header' ? 'top' : 'bottom'}
                        className={cn(
                          'flex h-12 items-center px-1 text-body',
                          current ? 'font-semibold text-primary-700' : 'text-default',
                        )}
                      >
                        {t(link.key)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <section aria-labelledby={languageTitleId} className="mt-6 flex flex-col">
                <h2 id={languageTitleId} className="text-overline uppercase text-muted">
                  {t('language')}
                </h2>
                <LocaleSwitcher variant="list" onNavigate={close} />
              </section>
              <CurrencyMenu variant="list" compact className="mt-6" />
              <section aria-labelledby={displayTitleId} className="mt-6 flex flex-col">
                <h2 id={displayTitleId} className="text-overline uppercase text-muted">
                  {display('title')}
                </h2>
                <DisplayPreferencesForm compact />
              </section>
            </Drawer>,
            document.body,
          )
        : null}
    </>
  );
}
