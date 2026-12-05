"use client";

import { useEffect, useState } from "react";
import { FUNCTIONS_URL } from "@/lib/api";
import { useT } from "@/lib/i18n";

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://gis.dennisleehappy.org";
const IMAGE_BASE = `${FUNCTIONS_URL}/embed-image`;
const WIDTHS = [400, 500, 600, 700, 800, 900] as const;
const ALT = "GeoContext Live — PostGIS spatial analytics";

type Theme = "light" | "dark";
type Level = "high" | "mid" | "low";

interface Rating {
  compatibility: [Level, string];
  effect: string;
  advice: [Level, string];
}


function imageUrl(kind: "png" | "gif", theme: Theme, w: number): string {
  const q = new URLSearchParams();
  if (theme !== "light") q.set("theme", theme);
  if (w !== 600) q.set("w", String(w));
  const qs = q.toString();
  return `${IMAGE_BASE}/usage.${kind}${qs ? `?${qs}` : ""}`;
}

function imgTag(src: string, w: number): string {
  const h = Math.round(w * 0.625);
  return `<img src="${src}" width="${w}" height="${h}" alt="${ALT}" style="display:block;border:0;max-width:100%;height:auto">`;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
  };
  /** Rich copy: pasting into Gmail/Outlook compose shows the image, not the code. */
  const copyRich = async (id: string, html: string, plain: string) => {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(html);
    }
    setCopied(id);
  };
  return { copied, copyText, copyRich };
}

const LEVEL_COLOR: Record<Level, string> = { high: "var(--good)", mid: "var(--warning)", low: "var(--critical)" };

function RatingRow({ r }: { r: Rating }) {
  const t = useT().email;
  return (
    <div className="legend" style={{ gap: "6px 18px" }}>
      <span>
        <span aria-hidden="true" style={{ color: LEVEL_COLOR[r.compatibility[0]] }}>
          ●{" "}
        </span>
        {t.compat}: {r.compatibility[1]}
      </span>
      <span>
        {t.effect}: {r.effect}
      </span>
      <span>
        <span aria-hidden="true" style={{ color: LEVEL_COLOR[r.advice[0]] }}>
          ●{" "}
        </span>
        {t.advice}: <strong style={{ color: "var(--text)" }}>{r.advice[1]}</strong>
      </span>
    </div>
  );
}

function Card({
  id,
  title,
  rating,
  note,
  preview,
  code,
  actions,
  warning,
}: {
  id: string;
  title: string;
  rating: Rating;
  note: React.ReactNode;
  preview: React.ReactNode;
  code: string;
  actions: React.ReactNode;
  warning?: React.ReactNode;
}) {
  return (
    <section className="card" aria-labelledby={`${id}-h`} style={{ marginTop: 16 }}>
      <h2 id={`${id}-h`}>{title}</h2>
      <RatingRow r={rating} />
      {warning && (
        <div className="banner" role="note" style={{ borderLeft: "4px solid var(--critical)" }}>
          <span aria-hidden="true" style={{ color: "var(--critical)", marginRight: 6 }}>
            ▲
          </span>
          {warning}
        </div>
      )}
      <p className="subtitle">{note}</p>
      <div className="grid grid-2 embed-card" style={{ alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>{preview}</div>
        <div style={{ minWidth: 0 }}>
          <pre
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 8,
              background: "var(--page)",
              boxShadow: "0 0 0 1px var(--ring)",
              fontFamily: "var(--mono)",
              fontSize: 12,
              whiteSpace: "pre-wrap",
              wordBreak: "break-all",
            }}
          >
            <code>{code}</code>
          </pre>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>{actions}</div>
        </div>
      </div>
    </section>
  );
}

const buttonStyle: React.CSSProperties = {
  font: "inherit",
  fontSize: 13,
  padding: "6px 12px",
  borderRadius: 8,
  border: 0,
  cursor: "pointer",
  background: "var(--accent)",
  color: "#fff",
};
const secondaryStyle: React.CSSProperties = {
  ...buttonStyle,
  background: "var(--surface)",
  color: "var(--text)",
  boxShadow: "0 0 0 1px var(--ring)",
};

export function EmailEmbed() {
  const T = useT().email;
  const L = T.level;
  const [theme, setTheme] = useState<Theme>("light");
  const [width, setWidth] = useState<number>(600);
  const [target, setTarget] = useState(`${SITE_URL}/dashboard/`);
  const { copied, copyText, copyRich } = useCopy();
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const png = imageUrl("png", theme, width);
  const gif = imageUrl("gif", theme, width);
  const safeTarget = /^https?:\/\//.test(target) ? target : `${SITE_URL}/dashboard/`;
  const pngTag = imgTag(png, width);
  const clickable = `<a href="${escapeAttr(safeTarget)}">${pngTag}</a>`;
  const gifTag = `<a href="${escapeAttr(safeTarget)}">${imgTag(gif, width)}</a>`;
  const iframe = `<iframe src="${SITE_URL}/embed/" width="${width}" height="${Math.round(width * 0.625)}" style="border:0" title="GeoContext Live" loading="lazy"></iframe>`;
  const label = (id: string, text: string) => (copied === id ? T.copied : text);

  const download = async () => {
    setDownloadError(null);
    try {
      const res = await fetch(png);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `geocontext-live-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : String(e));
    }
  };

  const preview = (src: string, linked: boolean) => {
    // eslint-disable-next-line @next/next/no-img-element
    const img = <img src={src} alt={ALT} width={width} height={Math.round(width * 0.625)} style={{ display: "block", maxWidth: "100%", height: "auto", borderRadius: 4 }} />;
    return linked ? (
      <a href={safeTarget} target="_blank" rel="noopener noreferrer">
        {img}
      </a>
    ) : (
      img
    );
  };

  return (
    <>
      <p className="small" style={{ margin: "0 0 4px" }}>
        <a href="/dashboard/">{T.back}</a>
      </p>
      <h1>{T.title}</h1>
      <p className="subtitle">{T.subtitle}</p>
      <div className="banner" role="note">
        {T.recommend}
      </div>
      <p className="muted small">{T.privacy}</p>

      <div className="controls">
        <div role="group" aria-label={T.theme}>
          <span className="control-label">{T.theme}</span>
          <span className="segmented">
            {(["light", "dark"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>
                {T.themes[t]}
              </button>
            ))}
          </span>
        </div>
        <div role="group" aria-label={T.width}>
          <span className="control-label">{T.width}</span>
          <span className="segmented">
            {WIDTHS.map((w) => (
              <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)}>
                {w}
              </button>
            ))}
          </span>
        </div>
        <label className="control-field" style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 320px", minWidth: 0 }}>
          <span className="control-label">{T.target}</span>
          <input
            type="url"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              font: "inherit",
              fontSize: 13,
              padding: "5px 8px",
              borderRadius: 6,
              border: 0,
              boxShadow: "0 0 0 1px var(--ring)",
              background: "var(--surface)",
              color: "var(--text)",
            }}
          />
        </label>
      </div>

      <Card
        id="static"
        title={T.cards.static.title}
        rating={{ compatibility: ["high", L.high], effect: L.high, advice: ["high", T.cards.static.advice] }}
        note={T.cards.static.note}
        preview={preview(png, false)}
        code={pngTag}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={download}>
              {T.download}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyRich("static", pngTag, png)}>
              {label("static", T.copyRich)}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("static-code", pngTag)}>
              {label("static-code", T.copyCode)}
            </button>
            {downloadError && <span className="small" style={{ color: "var(--critical)" }}>{T.downloadFailed(downloadError)}</span>}
          </>
        }
      />

      <Card
        id="clickable"
        title={T.cards.clickable.title}
        rating={{ compatibility: ["high", L.high], effect: L.veryHigh, advice: ["high", T.cards.clickable.advice] }}
        note={T.cards.clickable.note}
        preview={preview(png, true)}
        code={clickable}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyRich("clickable", clickable, safeTarget)}>
              {label("clickable", T.copyRich)}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("clickable-code", clickable)}>
              {label("clickable-code", T.copyCode)}
            </button>
          </>
        }
      />

      <Card
        id="gif"
        title={T.cards.gif.title}
        rating={{ compatibility: ["mid", L.midHigh], effect: L.high, advice: ["mid", T.cards.gif.advice] }}
        note={T.cards.gif.note}
        preview={preview(gif, true)}
        code={gifTag}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyRich("gif", gifTag, safeTarget)}>
              {label("gif", T.copyRich)}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("gif-code", gifTag)}>
              {label("gif-code", T.copyCode)}
            </button>
          </>
        }
      />

      <Card
        id="api"
        title={T.cards.api.title}
        rating={{ compatibility: ["mid", L.mid], effect: L.highCached, advice: ["mid", T.cards.api.advice] }}
        note={T.cards.api.note}
        preview={
          <table className="data">
            <tbody>
              <tr>
                <td>PNG</td>
                <td style={{ whiteSpace: "normal", wordBreak: "break-all", textAlign: "left" }}>{png}</td>
              </tr>
              <tr>
                <td>GIF</td>
                <td style={{ whiteSpace: "normal", wordBreak: "break-all", textAlign: "left" }}>{gif}</td>
              </tr>
              <tr>
                <td>{T.size}</td>
                <td style={{ textAlign: "left" }}>
                  {width} × {Math.round(width * 0.625)} px
                </td>
              </tr>
              <tr>
                <td>{T.cache}</td>
                <td style={{ textAlign: "left" }}>public, max-age=60</td>
              </tr>
            </tbody>
          </table>
        }
        code={`${png}\n${gif}`}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyText("api-png", png)}>
              {label("api-png", T.copyPngUrl)}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("api-gif", gif)}>
              {label("api-gif", T.copyGifUrl)}
            </button>
          </>
        }
      />

      <Card
        id="iframe"
        title={T.cards.iframe.title}
        rating={{ compatibility: ["low", L.low], effect: L.theory, advice: ["low", T.cards.iframe.advice] }}
        warning={<strong>{T.cards.iframe.warning}</strong>}
        note={T.cards.iframe.note}
        preview={
          <iframe
            src="/embed/"
            title={T.cards.iframe.previewTitle}
            width={width}
            height={Math.round(width * 0.625)}
            style={{ border: 0, display: "block", width: "100%", maxWidth: width, height: "auto", aspectRatio: "8 / 5" }}
            loading="lazy"
          />
        }
        code={iframe}
        actions={
          <button type="button" style={buttonStyle} onClick={() => copyText("iframe", iframe)}>
            {label("iframe", T.copyCode)}
          </button>
        }
      />
    </>
  );
}
