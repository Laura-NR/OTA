import { buttonClassName, cn } from '@ota/ui';
import Image from 'next/image';

import { brand } from '@/lib/brand';

/**
 * The Errors board's 500 in es, en and fr, the words of `errors.server` in
 * `@ota/i18n`. These pages show when nothing else can render, so they carry
 * the words themselves rather than load the message catalogue.
 */
const WORDS = {
  es: {
    title: 'Algo falló de nuestro lado.',
    text: 'Esta vez son nuestros servidores, no la red eléctrica de Cuba. Los datos de tu reserva están a salvo y no se ha cobrado nada dos veces. La mayoría de estos fallos se resuelven en pocos minutos.',
    retry: 'Intentar de nuevo',
    home: 'Ir a la página de inicio',
    bookingTitle: '¿Estabas reservando o pagando?',
    bookingText: [
      'No lo envíes de nuevo. ',
      'Contacta con el equipo',
      ' con la referencia de abajo; comprobamos qué se registró antes de reintentar nada.',
    ],
    reference: 'Referencia',
  },
  en: {
    title: 'Something broke on our side.',
    text: "Our servers, not Cuba's grid this time. Your booking data is safe and nothing has been charged twice. Most of these clear within a few minutes.",
    retry: 'Try again',
    home: 'Go to the homepage',
    bookingTitle: 'In the middle of a booking or payment?',
    bookingText: [
      "Don't resubmit. ",
      'Contact the desk',
      ' with the reference below; we check what went through before anything is retried.',
    ],
    reference: 'Reference',
  },
  fr: {
    title: 'Quelque chose a lâché de notre côté.',
    text: "Nos serveurs cette fois, pas le réseau électrique cubain. Les données de votre réservation sont en sécurité et rien n'a été débité deux fois. La plupart de ces incidents se règlent en quelques minutes.",
    retry: 'Réessayer',
    home: "Aller à l'accueil",
    bookingTitle: 'En pleine réservation ou en plein paiement ?',
    bookingText: [
      'Ne renvoyez rien. ',
      "Contactez l'équipe",
      ' avec la référence ci-dessous ; nous vérifions ce qui est passé avant toute nouvelle tentative.',
    ],
    reference: 'Référence',
  },
} as const;

export type ErrorLanguage = keyof typeof WORDS;

/** The locale in a path (`/en/…`, `/fr/…`); unprefixed paths are Spanish. */
export function errorLanguageOf(pathname: string | null | undefined): ErrorLanguage {
  const first = pathname?.split('/')[1];
  return first === 'en' || first === 'fr' ? first : 'es';
}

/** The `<title>` for a language. */
export function errorTitle(language: ErrorLanguage): string {
  return WORDS[language].title;
}

function prefixOf(language: ErrorLanguage): string {
  return language === 'es' ? '' : `/${language}`;
}

/**
 * The storefront's last-resort 500 (Errors board), shown when a page or the
 * site's layout cannot be rendered at all, as when a public page has no kept
 * copy yet and the API is down (`docs/cacheable-pages-plan.md` P7a). It reads
 * nothing from the API or the tenant manifest: the brand files, fonts and
 * design tokens are build-time assets. `first` is the visitor's language,
 * then the other two follow, as on Caddy's error pages. "Try again" reloads,
 * so the server is asked again.
 */
export function ServerErrorPage({
  first,
  reference,
}: {
  first: ErrorLanguage;
  /** Shown for the desk, e.g. "500 · /en/about"; null leaves it out. */
  reference: string | null;
}) {
  const order: ErrorLanguage[] = [
    first,
    ...(['es', 'en', 'fr'] as const).filter((language) => language !== first),
  ];

  return (
    <>
      <header className="border-b">
        <div className="mx-auto flex max-w-container items-center px-6 py-4 md:px-8 lg:px-10">
          <a href={prefixOf(first) || '/'} aria-label={WORDS[first].home}>
            {/* As in the header: 28 px, not optimised (a plain file from this server). */}
            <Image
              src={brand.wordmark}
              alt=""
              className="h-[28px] w-auto"
              priority
              unoptimized
            />
          </a>
        </div>
      </header>
      <main className="mx-auto flex max-w-container flex-col gap-10 px-6 py-12 md:px-8 md:py-16 lg:px-10">
        {order.map((language, index) => {
          const words = WORDS[language];
          const prefix = prefixOf(language);
          const Heading = index === 0 ? 'h1' : 'h2';
          return (
            <section
              // Position too: reordered after the page reads its path, a moved
              // section would animate its button from one variant to the other.
              key={`${index}-${language}`}
              lang={language}
              className={cn(
                'flex max-w-prose flex-col gap-4',
                index > 0 && 'border-t pt-10',
              )}
            >
              <Heading
                className={
                  index === 0
                    ? 'text-h1-compact text-default md:text-h1'
                    : 'text-h3 text-default'
                }
              >
                {words.title}
              </Heading>
              <p className="text-body-lg text-secondary">{words.text}</p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  className={buttonClassName({
                    variant: index === 0 ? 'primary' : 'secondary',
                  })}
                  onClick={() => window.location.reload()}
                >
                  {words.retry}
                </button>
                <a
                  href={prefix || '/'}
                  className={buttonClassName({ variant: 'tertiary' })}
                >
                  {words.home}
                </a>
              </div>
              <div className="flex flex-col gap-1 rounded-lg bg-sunken p-4">
                <p className="text-body font-semibold">{words.bookingTitle}</p>
                <p className="text-body-sm text-secondary">
                  {words.bookingText[0]}
                  <a
                    href={`${prefix}/support`}
                    className="text-primary-600 underline underline-offset-[3px]"
                  >
                    {words.bookingText[1]}
                  </a>
                  {words.bookingText[2]}
                </p>
                {reference ? (
                  <p className="break-all font-mono text-body-sm text-default">
                    {words.reference} {reference}
                  </p>
                ) : null}
              </div>
            </section>
          );
        })}
      </main>
    </>
  );
}
