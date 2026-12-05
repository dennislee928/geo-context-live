"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n";

export function Home() {
  const t = useT().home;
  return (
    <main className="prose">
      <h1>{t.title}</h1>
      <p>{t.intro}</p>
      <ul>
        {t.items.map(([head, body], i) => (
          <li key={i}>
            {head}
            {body}
          </li>
        ))}
      </ul>
      <p>{t.outro}</p>
      <p>
        <Link href="/dashboard/">{t.openDashboard}</Link>
        <br />
        <Link href="/methodology/">{t.readMethodology}</Link>
        <br />
        <Link href="/email/">{t.emailEmbed}</Link>
      </p>
    </main>
  );
}
