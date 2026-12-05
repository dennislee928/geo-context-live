"use client";

import { useEffect, useState } from "react";
import { FUNCTIONS_URL } from "@/lib/api";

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
  return (
    <div className="legend" style={{ gap: "6px 18px" }}>
      <span>
        <span aria-hidden="true" style={{ color: LEVEL_COLOR[r.compatibility[0]] }}>
          ●{" "}
        </span>
        Email 相容性：{r.compatibility[1]}
      </span>
      <span>呈現效果：{r.effect}</span>
      <span>
        <span aria-hidden="true" style={{ color: LEVEL_COLOR[r.advice[0]] }}>
          ●{" "}
        </span>
        建議：<strong style={{ color: "var(--text)" }}>{r.advice[1]}</strong>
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
          {warning}
        </div>
      )}
      <p className="subtitle">{note}</p>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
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
  const label = (id: string, text: string) => (copied === id ? "Copied ✓" : text);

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
        <a href="/dashboard/">← Dashboard</a>
      </p>
      <h1>Email embed</h1>
      <p className="subtitle">
        Five ways to show the live dashboard in an email or web page. The images are drawn by a Supabase Edge Function
        from the latest PostGIS results each time they are requested (cached for 60 s).
      </p>
      <div className="banner" role="note">
        寄給教授（例如 Dr Wu）建議使用 <strong>可點擊的 Dashboard PNG</strong>：相容性最高，點擊即開啟即時 Dashboard。
        若不想依賴即時服務，改用第一張卡片的「Download PNG」把當下的圖片存檔後插入信件。
      </div>
      <p className="muted small">
        Privacy: every recipient gets exactly the same image URL, the server does not log image requests, and no cookie is
        set, so the image cannot tell anyone whether or when an email was opened.
      </p>

      <div className="controls">
        <div role="group" aria-label="Theme">
          <span className="control-label">Theme</span>
          <span className="segmented">
            {(["light", "dark"] as const).map((t) => (
              <button key={t} type="button" aria-pressed={theme === t} onClick={() => setTheme(t)}>
                {t}
              </button>
            ))}
          </span>
        </div>
        <div role="group" aria-label="Width">
          <span className="control-label">Width</span>
          <span className="segmented">
            {WIDTHS.map((w) => (
              <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)}>
                {w}
              </button>
            ))}
          </span>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6, flex: "1 1 320px" }}>
          <span className="control-label">Click target</span>
          <input
            type="url"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{
              flex: 1,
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
        title="1. 靜態 Dashboard PNG"
        rating={{ compatibility: ["high", "高"], effect: "高", advice: ["high", "首選"] }}
        note="Download the image as it is right now and insert it into the email (Gmail: Insert photo → Upload). It never changes after sending and needs no server."
        preview={preview(png, false)}
        code={pngTag}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={download}>
              Download PNG
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyRich("static", pngTag, png)}>
              {label("static", "Copy for Gmail/Outlook")}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("static-code", pngTag)}>
              {label("static-code", "Copy code")}
            </button>
            {downloadError && <span className="small" style={{ color: "var(--critical)" }}>Download failed: {downloadError}</span>}
          </>
        }
      />

      <Card
        id="clickable"
        title="2. 可點擊的 Dashboard PNG"
        rating={{ compatibility: ["high", "高"], effect: "非常高", advice: ["high", "首選（建議寄給教授的形式）"] }}
        note="The live image wrapped in a link: the recipient sees the current results and one click opens the dashboard."
        preview={preview(png, true)}
        code={clickable}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyRich("clickable", clickable, safeTarget)}>
              {label("clickable", "Copy for Gmail/Outlook")}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("clickable-code", clickable)}>
              {label("clickable-code", "Copy code")}
            </button>
          </>
        }
      />

      <Card
        id="gif"
        title="3. Animated GIF"
        rating={{ compatibility: ["mid", "中高"], effect: "高", advice: ["mid", "選用"] }}
        note="The uncertainty circles and storage bar grow into place, then hold. Outlook for Windows (desktop) shows only the first frame, which is drawn complete."
        preview={preview(gif, true)}
        code={gifTag}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyRich("gif", gifTag, safeTarget)}>
              {label("gif", "Copy for Gmail/Outlook")}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("gif-code", gifTag)}>
              {label("gif-code", "Copy code")}
            </button>
          </>
        }
      />

      <Card
        id="api"
        title="4. Remote Dynamic Image API"
        rating={{ compatibility: ["mid", "中"], effect: "高，但受快取影響", advice: ["mid", "次選"] }}
        note={
          <>
            The raw image URLs, for any tool that takes an image link. Parameters: <code>theme=light|dark</code>,{" "}
            <code>w=400…900</code>, and an optional <code>v=…</code> to force a fresh copy past a cache. Gmail and
            Outlook fetch remote images through their own proxies and may keep a copy for hours, so the image a
            recipient sees can be older than the dashboard.
          </>
        }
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
                <td>Size</td>
                <td style={{ textAlign: "left" }}>
                  {width} × {Math.round(width * 0.625)} px
                </td>
              </tr>
              <tr>
                <td>Cache</td>
                <td style={{ textAlign: "left" }}>public, max-age=60</td>
              </tr>
            </tbody>
          </table>
        }
        code={`${png}\n${gif}`}
        actions={
          <>
            <button type="button" style={buttonStyle} onClick={() => copyText("api-png", png)}>
              {label("api-png", "Copy PNG URL")}
            </button>
            <button type="button" style={secondaryStyle} onClick={() => copyText("api-gif", gif)}>
              {label("api-gif", "Copy GIF URL")}
            </button>
          </>
        }
      />

      <Card
        id="iframe"
        title="5. iframe／JavaScript"
        rating={{ compatibility: ["low", "極低"], effect: "理論上高", advice: ["low", "僅限網頁"] }}
        warning={<strong>Email 用戶端會移除 iframe 與 JavaScript，這個方式只適用於網頁（例如個人網站、作品集）。</strong>}
        note="A self-refreshing page (every 60 s, no JavaScript) that other websites may frame. Every other page of this site refuses to be framed."
        preview={
          <iframe
            src="/embed/"
            title="GeoContext Live embed preview"
            width={width}
            height={Math.round(width * 0.625)}
            style={{ border: 0, maxWidth: "100%", display: "block" }}
            loading="lazy"
          />
        }
        code={iframe}
        actions={
          <button type="button" style={buttonStyle} onClick={() => copyText("iframe", iframe)}>
            {label("iframe", "Copy code")}
          </button>
        }
      />
    </>
  );
}
