import { Head, Html, Main, NextScript } from 'next/document';

/** The 500 page's document: Spanish, the default locale, until its script reads the path. */
export default function ErrorPagesDocument() {
  return (
    <Html lang="es">
      <Head />
      <body className="min-h-screen antialiased">
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
