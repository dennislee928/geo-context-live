"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LangSwitch, useT } from "@/lib/i18n";

export function SiteHeader() {
  const t = useT();
  const path = usePathname();
  const item = (href: string, label: string) => (
    <Link href={href} aria-current={path?.startsWith(href.replace(/\/$/, "")) ? "page" : undefined}>
      {label}
    </Link>
  );
  return (
    <header className="site-header">
      <Link href="/" className="brand">
        GeoContext Live
      </Link>
      <nav aria-label={t.nav.menu}>
        {item("/dashboard/", t.nav.dashboard)}
        {item("/methodology/", t.nav.methodology)}
        {item("/email/", t.nav.email)}
        <a href="https://github.com/dennislee928/geo-context-live">{t.nav.github}</a>
        <LangSwitch />
      </nav>
    </header>
  );
}

export function SiteFooter() {
  const t = useT();
  return <footer className="site-footer">{t.footer}</footer>;
}
