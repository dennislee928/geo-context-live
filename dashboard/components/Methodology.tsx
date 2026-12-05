"use client";

import { useLang } from "@/lib/i18n";

/** Both languages are converted at build time; the visitor's language is shown. */
export function Methodology({ html }: { html: { en: string; "zh-Hant": string } }) {
  const { lang } = useLang();
  return (
    <main>
      {/* Trusted content: files in this repository, converted at build time. */}
      <article className="prose" lang={lang} dangerouslySetInnerHTML={{ __html: html[lang] }} />
    </main>
  );
}
