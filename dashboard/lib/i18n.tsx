"use client";

// Client-side language switching for a static export: English is rendered at
// build time, then the browser switches to the visitor's language. The choice
// is kept in localStorage (no cookie, never sent to a server). ?lang=en or
// ?lang=zh-Hant in a link overrides it, so a link can be shared per language.

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { en, zhHant, type Messages } from "./messages";

export type Lang = "en" | "zh-Hant";
export const LANGS: readonly Lang[] = ["en", "zh-Hant"];
const DICT: Record<Lang, Messages> = { en, "zh-Hant": zhHant };
const STORAGE_KEY = "geocontext.lang";

function normalise(v: string | null | undefined): Lang | null {
  if (!v) return null;
  const s = v.toLowerCase();
  if (s === "en" || s.startsWith("en-")) return "en";
  if (s === "zh" || s.startsWith("zh-hant") || s === "zh-tw" || s === "zh-hk" || s === "zh-mo") return "zh-Hant";
  return null;
}

function detect(): Lang {
  const fromUrl = normalise(new URLSearchParams(location.search).get("lang"));
  if (fromUrl) return fromUrl;
  try {
    const stored = normalise(localStorage.getItem(STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // Storage blocked: fall through to the browser language.
  }
  for (const l of navigator.languages ?? [navigator.language]) {
    const n = normalise(l);
    if (n) return n;
  }
  return "en";
}

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    // Runs once after hydration; the server-rendered HTML is English.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLangState(detect());
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // Not persisted; the choice still applies to this page.
    }
  }, []);

  return <Ctx.Provider value={{ lang, setLang }}>{children}</Ctx.Provider>;
}

export function useLang() {
  return useContext(Ctx);
}

export function useT(): Messages {
  return DICT[useContext(Ctx).lang];
}

export function LangSwitch() {
  const { lang, setLang } = useLang();
  return (
    <span className="segmented lang-switch" role="group" aria-label="Language / 語言">
      {LANGS.map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
          {l === "en" ? "EN" : "繁中"}
        </button>
      ))}
    </span>
  );
}
