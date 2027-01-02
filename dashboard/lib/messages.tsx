// UI text in English and Traditional Chinese. `zhHant` must have exactly the
// shape of `en` (the type checker enforces it), so no string can be missing.
// Units (km, m, ms), PostGIS function names and source names stay as they are.

import type { ReactNode } from "react";
import type { Classification, Window } from "./api";

const c = (s: string) => <code>{s}</code>;

export const en = {
  nav: { dashboard: "Dashboard", methodology: "Methodology", email: "Email embed", github: "GitHub", menu: "Main" },
  footer:
    "Location estimates are generalised to a 0.01° grid and 5-minute bins before they leave the database. This site sets no cookies, runs no analytics and never asks for your location; your language choice is kept only in this browser.",
  home: {
    title: "Privacy-preserving geospatial telemetry and spatial analytics",
    intro:
      "A Raspberry Pi reports where the internet thinks it is. Every five minutes it looks up its own public IP address in two local geolocation databases, MaxMind GeoLite2 and IP2Location LITE, and sends the estimates, signed with its own key, to Supabase Edge Functions. PostgreSQL + PostGIS stores them and measures:",
    items: [
      [<strong key="a">Location error:</strong>, <> geodesic distance to a reference location ({c("ST_Distance")}).</>],
      [<strong key="a">Geofencing:</strong>, <> inside/outside decisions at 2, 5 and 10 km ({c("ST_DWithin")}), and how often they agree with the truth.</>],
      [
        <strong key="a">Uncertainty:</strong>,
        <> whether a provider&apos;s accuracy circle crosses the geofence boundary ({c("ST_Buffer")}, {c("ST_Intersects")}, UTM {c("ST_Transform")}).</>,
      ],
      [<strong key="a">Spatial indexing:</strong>, <> GiST vs sequential scan with {c("EXPLAIN ANALYZE")}.</>],
    ] as [ReactNode, ReactNode][],
    outro:
      "The project demonstrates geographic information science and location uncertainty, not tracking: only generalised data is published, the device's IP address is never stored, and this site never asks for yours.",
    openDashboard: "Open the live dashboard →",
    readMethodology: "Read the methodology →",
    emailEmbed: "Show the dashboard in an email →",
  },
  common: {
    loading: "Loading live data…",
    showTable: "Show as table",
    source: "Source",
    radius: "Radius",
    median: "Median",
    mean: "Mean",
    none: "none",
    never: "never",
    synthetic: "Synthetic data",
    yes: "yes",
    no: "no",
    inside: "INSIDE",
    outside: "OUTSIDE",
    allSources: "All sources",
  },
  window: { "24h": "24 h", "7d": "7 days", "30d": "30 days", all: "All" } as Record<Window, string>,
  classification: {
    certainly_inside: "Certainly inside",
    ambiguous: "Ambiguous",
    certainly_outside: "Certainly outside",
    unknown: "Uncertainty unknown",
  } as Record<Classification, string>,
  ago: (s: number): string =>
    s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172_800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} days ago`,
  dash: {
    loadFailed: (device: string, err: string) => `Could not load data for “${device}” (${err}), and no saved snapshot is available.`,
    title: "Live spatial telemetry",
    subtitle: (alias: ReactNode, crs: string, updated: string) => (
      <>
        Device <strong>{alias}</strong> · coordinate system {crs} · computed by PostgreSQL + PostGIS · updated {updated}
      </>
    ),
    snapshotBanner: (at: string) => `The live service is unreachable — showing the last static results, saved ${at}.`,
    piStopped: (at: string, ago: string, n: number) =>
      `The Pi has stopped sending: nothing received since ${at} (${ago}). Missing: ${n} of ${n} expected reports from each source (one every 5 minutes). Reports kept on the Pi may still arrive later. Showing the latest data received.`,
    sourceStopped: (source: string, at: string, n: number) =>
      `${source} has stopped sending: nothing since ${at}, although the Pi went on reporting. Missing: ${n} of ${n} expected reports (one every 5 minutes).`,
    window: "Window",
    radius: "Geofence radius",
    currentStatus: "Current status",
    device: "Device",
    online: "online",
    offline: "offline",
    lastSeen: (ago: string) => `last seen ${ago}`,
    sources: "Location sources",
    distance: "Distance from reference",
    noEstimate: "no estimate",
    rounded: "rounded to 0.1 km",
    geofence: (km: number) => `${km} km geofence`,
    withUncertainty: "(with uncertainty)",
    completeness: (w: string) => `Completeness (${w})`,
    observations: (n: string) => `${n} observations · expected every 5 min per source · ipapi.co excluded`,
    mapTitle: "Generalised location estimates",
    mapSubtitle: (cell: string) =>
      `0.01° grid cells (≈${cell}), 5-minute bins; circles show each provider’s claimed accuracy for the latest estimate.`,
    noRadius: " (no accuracy radius)",
    sharedCell:
      "The latest estimates from both sources fall in the same 0.01° grid cell, so their points overlap: the generalisation hides differences smaller than about 1 km.",
    mapLabel: "Map of generalised location estimates and their uncertainty circles",
    geofenceTitle: "Geofence status",
    geofenceSubtitle: (
      <>
        {c("ST_DWithin")} against the reference location; uncertainty from {c("ST_Buffer")} ∩ geofence in a local UTM projection.
      </>
    ),
    colDistance: "Distance",
    colPointInside: "Point inside",
    colWithUncertainty: "With uncertainty",
    colObserved: "Observed (UTC)",
    errorTitle: "Location error by source",
    errorSubtitle: (w: string) =>
      `e = ST_Distance(estimate, reference), ${w} window. The reference is a public landmark proxy, not the device’s exact position.`,
    dailyTitle: "Median error per day",
    dailySubtitle: "From daily rollups, which are kept after raw rows are purged.",
    clsTitle: "Geofence classification accuracy",
    clsSubtitle: "Would a geofence decision made from the IP estimate match the decision for the reference location?",
    benchTitle: "Spatial index benchmark",
    benchSubtitle: (
      <>
        {c("EXPLAIN (ANALYZE)")} of {c("ST_DWithin")} on a geography column: GiST index vs sequential scan.
      </>
    ),
    storageTitle: "Storage budget",
    storageSubtitle: "Supabase Free plan: 500 MB. Capacity-driven retention instead of a fixed period.",
    qualityTitle: "Data quality and privacy",
    ingestLatency: (s: string) => `${s} ingest latency`,
    sourceDistance: "Distance between sources (median)",
    overPairs: (d: string, n: number) => `${d} over ${n} pairs`,
    events: "Spatial events",
    eventName: (k: string) => k.replace(/_/g, " "),
    spatialRes: "Public spatial resolution",
    gridRes: (deg: number, m: string) => `${deg}° grid (≈${m})`,
    distanceRes: "Public distance resolution",
    timeRes: "Public time resolution",
    ipStored: "Stored about the device’s IP address",
    nothing: "nothing",
    emailLink: "Email embed →",
  },
  schematic: {
    label: (km: number) =>
      `Schematic: distances of the latest estimates from the reference location, with the ${km} km geofence highlighted`,
    reference: "reference",
    note: (
      <>
        Distances are computed by PostGIS ({c("ST_Distance")} on geography) and rounded to 0.1 km. Directions are illustrative:
        the reference location is never published. A dashed ring means the provider gave no accuracy radius.
      </>
    ),
  },
  errorChart: {
    empty: "No observations with a reference location in this window.",
    key: "bar = median · whisker = P95",
    label: "Location error by source: median and 95th percentile, in metres",
    tipMedian: "median",
    tipMean: "mean",
    within: "Within claimed radius",
    noRadius: "no radius given",
  },
  dailyChart: {
    tooFew: (n: number) => `Daily statistics appear once at least two full UTC days have been recorded (${n} so far).`,
    label: "Median location error per day, by source",
    tipReports: (n: number, e: number) => `${n}/${e} reports`,
    noData: "no data",
    day: "Day (UTC)",
    reports: "Reports",
    completeness: "Completeness",
  },
  bench: {
    empty: "No benchmark has been run yet.",
    gist: "GiST index (ST_DWithin)",
    seq: "Sequential scan",
    key: "P50 of repeated queries · log scale",
    label: "Query latency, GiST index versus sequential scan, by table size and radius",
    panel: (r: string) => `radius ${r}`,
    tipTitle: (n: string, r: string) => `${n} points · radius ${r}`,
    tipSeq: "Seq scan",
    tipFaster: (x: string, rows: number) => `${x}× faster · ${rows} rows matched`,
    summary: (x: string, n: string, r: string) =>
      `Largest speed-up: ${x}× (${n} points, radius ${r}). Bottom row: points in table, then speed-up. Synthetic points across Taiwan; each run is re-planned with index scans disabled for the baseline.`,
    points: "Points",
    seqP50: "Seq P50",
    seqP95: "Seq P95",
    speedup: "Speed-up",
    indexSize: "Index size",
    run: "Run (UTC)",
  },
  confusion: {
    empty: "No classified observations in this window.",
    accuracy: "Accuracy",
    precision: "Precision",
    recall: "Recall",
    design: (n: number, offsets: string) =>
      `Each observation is tested against ${n} geofence centres placed ${offsets} from the reference location; “inside” for the reference location is the ground truth.`,
  },
  storage: {
    purging: "Purging oldest data",
    approaching: "Approaching purge threshold",
    healthy: "Healthy",
    meter: "Database storage used",
    waterMark: (p: string) => `${p} water mark`,
    of: (a: string, b: string) => `${a} of ${b}`,
    purgeAt: (hi: string, lo: string) => `purge at ${hi} → ${lo}`,
    note: (oldest: string, last: string, method: string) =>
      `Oldest raw observation ${oldest}. Last purge ${last}. Days are rolled up into daily statistics before raw rows are deleted. Estimate: ${method.replace(/_/g, " ")}.`,
  },
  email: {
    back: "← Dashboard",
    title: "Email embed",
    subtitle:
      "Five ways to show the live dashboard in an email or web page. The images are drawn by a Supabase Edge Function from the latest PostGIS results each time they are requested (cached for 60 s).",
    recommend: (
      <>
        For a professor (e.g. Dr Wu), use the <strong>clickable dashboard PNG</strong>: the most compatible form, and one click
        opens the live dashboard. To avoid depending on the live service, use “Download PNG” on the first card and insert the
        saved image instead.
      </>
    ),
    privacy:
      "Privacy: every recipient gets exactly the same image URL, the server does not log image requests, and no cookie is set, so the image cannot tell anyone whether or when an email was opened.",
    theme: "Theme",
    themes: { light: "light", dark: "dark" },
    width: "Width",
    target: "Click target",
    compat: "Email compatibility",
    effect: "Visual effect",
    advice: "Recommendation",
    copied: "Copied ✓",
    copyRich: "Copy for Gmail/Outlook",
    copyCode: "Copy code",
    download: "Download PNG",
    downloadFailed: (e: string) => `Download failed: ${e}`,
    copyPngUrl: "Copy PNG URL",
    copyGifUrl: "Copy GIF URL",
    size: "Size",
    cache: "Cache",
    level: { high: "High", veryHigh: "Very high", midHigh: "Medium-high", mid: "Medium", low: "Very low", highCached: "High, but affected by caching", theory: "High in theory" },
    cards: {
      static: {
        title: "1. Static dashboard PNG",
        advice: "First choice",
        note: "Download the image as it is right now and insert it into the email (Gmail: Insert photo → Upload). It never changes after sending and needs no server.",
      },
      clickable: {
        title: "2. Clickable dashboard PNG",
        advice: "First choice (recommended for a professor)",
        note: "The live image wrapped in a link: the recipient sees the current results and one click opens the dashboard.",
      },
      gif: {
        title: "3. Animated GIF",
        advice: "Optional",
        note: "The uncertainty circles and storage bar grow into place, then hold. Outlook for Windows (desktop) shows only the first frame, which is drawn complete.",
      },
      api: {
        title: "4. Remote dynamic image API",
        advice: "Second choice",
        note: (
          <>
            The raw image URLs, for any tool that takes an image link. Parameters: {c("theme=light|dark")}, {c("w=400…900")}, and
            an optional {c("v=…")} to force a fresh copy past a cache. Gmail and Outlook fetch remote images through their own
            proxies and may keep a copy for hours, so the image a recipient sees can be older than the dashboard.
          </>
        ),
      },
      iframe: {
        title: "5. iframe / JavaScript",
        advice: "Web pages only",
        warning: "Email clients remove iframes and JavaScript: this form only works on web pages (for example a personal site or portfolio).",
        note: "A self-refreshing page (every 60 s, no JavaScript) that other websites may frame. Every other page of this site refuses to be framed.",
        previewTitle: "GeoContext Live embed preview",
      },
    },
  },
};

export type Messages = typeof en;

export const zhHant: Messages = {
  nav: { dashboard: "儀表板", methodology: "研究方法", email: "Email 嵌入", github: "GitHub", menu: "主選單" },
  footer:
    "位置估計在離開資料庫前已概化為 0.01° 網格與 5 分鐘時間區間。本網站不使用 cookie、不做流量分析，也不會要求你的位置；語言設定只存在你的瀏覽器中。",
  home: {
    title: "兼顧隱私的地理空間遙測與空間分析",
    intro:
      "一台 Raspberry Pi 回報「網路認為它在哪裡」。它每五分鐘以自己的公開 IP 位址查詢兩個本機的 IP 地理定位資料庫（MaxMind GeoLite2 與 IP2Location LITE），將估計結果以裝置專屬金鑰簽章後送到 Supabase Edge Functions，再由 PostgreSQL + PostGIS 儲存並計算：",
    items: [
      [<strong key="a">定位誤差：</strong>, <>與參考位置的大地距離（{c("ST_Distance")}）。</>],
      [<strong key="a">地理圍欄：</strong>, <>2、5、10 km 的內／外判定（{c("ST_DWithin")}），以及與真實情況一致的比例。</>],
      [
        <strong key="a">不確定性：</strong>,
        <>定位服務宣稱的精度圓是否跨越圍欄邊界（{c("ST_Buffer")}、{c("ST_Intersects")}、UTM {c("ST_Transform")}）。</>,
      ],
      [<strong key="a">空間索引：</strong>, <>以 {c("EXPLAIN ANALYZE")} 比較 GiST 索引與循序掃描。</>],
    ],
    outro:
      "本專案展示的是地理資訊科學與定位不確定性，而不是追蹤能力：只公開概化後的資料，從不儲存裝置的 IP 位址，本網站也從不要求你的位置。",
    openDashboard: "開啟即時儀表板 →",
    readMethodology: "閱讀研究方法 →",
    emailEmbed: "把儀表板放進 Email →",
  },
  common: {
    loading: "正在載入即時資料…",
    showTable: "以表格顯示",
    source: "來源",
    radius: "半徑",
    median: "中位數",
    mean: "平均",
    none: "無",
    never: "從未",
    synthetic: "合成資料",
    yes: "是",
    no: "否",
    inside: "圍欄內",
    outside: "圍欄外",
    allSources: "所有來源",
  },
  window: { "24h": "24 小時", "7d": "7 天", "30d": "30 天", all: "全部" },
  classification: {
    certainly_inside: "確定在內",
    ambiguous: "不確定",
    certainly_outside: "確定在外",
    unknown: "精度未知",
  },
  ago: (s: number): string =>
    s < 90 ? `${s} 秒前` : s < 5400 ? `${Math.round(s / 60)} 分鐘前` : s < 172_800 ? `${Math.round(s / 3600)} 小時前` : `${Math.round(s / 86_400)} 天前`,
  dash: {
    loadFailed: (device, err) => `無法載入「${device}」的資料（${err}），也沒有可用的已存快照。`,
    title: "即時空間遙測",
    subtitle: (alias, crs, updated) => (
      <>
        裝置 <strong>{alias}</strong> · 座標系統 {crs} · 由 PostgreSQL + PostGIS 計算 · 更新於 {updated}
      </>
    ),
    snapshotBanner: (at) => `目前無法連線到即時服務，以下顯示最後一次的靜態結果（儲存於 ${at}）。`,
    piStopped: (at, ago, n) =>
      `Pi 已停止傳送：自 ${at}（${ago}）起未收到任何資料。缺少：每個來源預期的 ${n} 筆回報中缺少 ${n} 筆（每 5 分鐘 1 筆）。保留在 Pi 上的回報之後仍可能送達。以下為最後收到的資料。`,
    sourceStopped: (source, at, n) =>
      `${source} 已停止傳送：自 ${at} 起沒有資料，而 Pi 在此之後仍有回報。缺少：預期的 ${n} 筆回報中缺少 ${n} 筆（每 5 分鐘 1 筆）。`,
    window: "時間範圍",
    radius: "圍欄半徑",
    currentStatus: "目前狀態",
    device: "裝置",
    online: "在線",
    offline: "離線",
    lastSeen: (ago) => `最後回報 ${ago}`,
    sources: "定位來源",
    distance: "與參考位置距離",
    noEstimate: "無估計值",
    rounded: "四捨五入至 0.1 km",
    geofence: (km) => `${km} km 地理圍欄`,
    withUncertainty: "（考慮不確定性）",
    completeness: (w) => `資料完整度（${w}）`,
    observations: (n) => `${n} 筆觀測 · 每個來源預期每 5 分鐘 1 筆 · 不含 ipapi.co`,
    mapTitle: "概化後的位置估計",
    mapSubtitle: (cell) => `0.01° 網格（約 ${cell}）、5 分鐘時間區間；圓圈為各定位服務對最新估計宣稱的精度。`,
    noRadius: "（未提供精度半徑）",
    sharedCell: "兩個來源的最新估計落在同一個 0.01° 網格，因此點位重疊：概化會隱藏小於約 1 km 的差異。",
    mapLabel: "概化位置估計與其不確定圓的地圖",
    geofenceTitle: "地理圍欄狀態",
    geofenceSubtitle: (
      <>
        以 {c("ST_DWithin")} 對參考位置判定；不確定性以 {c("ST_Buffer")} ∩ 圍欄在當地 UTM 投影中計算。
      </>
    ),
    colDistance: "距離",
    colPointInside: "點位在內",
    colWithUncertainty: "考慮不確定性",
    colObserved: "觀測時間（UTC）",
    errorTitle: "各來源的定位誤差",
    errorSubtitle: (w) => `e = ST_Distance(估計, 參考)，時間範圍：${w}。參考位置是公共地標代理點，不是裝置的精確位置。`,
    dailyTitle: "每日誤差中位數",
    dailySubtitle: "取自每日彙總；原始資料被清除後仍會保留。",
    clsTitle: "地理圍欄分類準確度",
    clsSubtitle: "以 IP 估計做出的圍欄判定，是否與參考位置的判定一致？",
    benchTitle: "空間索引效能測試",
    benchSubtitle: (
      <>
        在 geography 欄位上以 {c("EXPLAIN (ANALYZE)")} 測量 {c("ST_DWithin")}：GiST 索引 vs 循序掃描。
      </>
    ),
    storageTitle: "儲存空間預算",
    storageSubtitle: "Supabase 免費方案：500 MB。依容量清除舊資料，而非固定保存期限。",
    qualityTitle: "資料品質與隱私",
    ingestLatency: (s) => `${s} 寫入延遲`,
    sourceDistance: "兩個來源間的距離（中位數）",
    overPairs: (d, n) => `${d}（共 ${n} 組）`,
    events: "空間事件",
    eventName: (k) =>
      ({ geofence_enter: "進入圍欄", geofence_exit: "離開圍欄", implausible_jump: "不合理跳動", source_disagreement: "來源不一致" } as Record<string, string>)[k] ??
      k.replace(/_/g, " "),
    spatialRes: "公開資料的空間解析度",
    gridRes: (deg, m) => `${deg}° 網格（約 ${m}）`,
    distanceRes: "公開資料的距離解析度",
    timeRes: "公開資料的時間解析度",
    ipStored: "關於裝置 IP 位址所儲存的內容",
    nothing: "無",
    emailLink: "Email 嵌入 →",
  },
  schematic: {
    label: (km) => `示意圖：最新估計與參考位置的距離，並標示 ${km} km 圍欄`,
    reference: "參考位置",
    note: (
      <>
        距離由 PostGIS 計算（geography 上的 {c("ST_Distance")}），四捨五入至 0.1 km。方向僅為示意：參考位置從不公開。虛線圓表示該定位服務未提供精度半徑。
      </>
    ),
  },
  errorChart: {
    empty: "此時間範圍內沒有可與參考位置比對的觀測。",
    key: "長條 = 中位數 · 須線 = P95",
    label: "各來源定位誤差：中位數與第 95 百分位數（公尺）",
    tipMedian: "中位數",
    tipMean: "平均",
    within: "落在宣稱半徑內",
    noRadius: "未提供半徑",
  },
  dailyChart: {
    tooFew: (n) => `至少記錄滿兩個完整 UTC 日後才會顯示每日統計（目前 ${n} 天）。`,
    label: "各來源每日定位誤差中位數",
    tipReports: (n, e) => `${n}/${e} 筆回報`,
    noData: "無資料",
    day: "日期（UTC）",
    reports: "回報數",
    completeness: "完整度",
  },
  bench: {
    empty: "尚未執行效能測試。",
    gist: "GiST 索引（ST_DWithin）",
    seq: "循序掃描",
    key: "重複查詢的 P50 · 對數刻度",
    label: "查詢延遲：GiST 索引與循序掃描，依資料量與半徑",
    panel: (r) => `半徑 ${r}`,
    tipTitle: (n, r) => `${n} 個點 · 半徑 ${r}`,
    tipSeq: "循序掃描",
    tipFaster: (x, rows) => `快 ${x} 倍 · 符合 ${rows} 列`,
    summary: (x, n, r) =>
      `最大加速：${x} 倍（${n} 個點，半徑 ${r}）。底部兩列：資料表點數、加速倍數。合成點分布於台灣；基準線是在停用索引掃描後重新規劃的同一查詢。`,
    points: "點數",
    seqP50: "循序 P50",
    seqP95: "循序 P95",
    speedup: "加速",
    indexSize: "索引大小",
    run: "執行時間（UTC）",
  },
  confusion: {
    empty: "此時間範圍內沒有已分類的觀測。",
    accuracy: "準確率",
    precision: "精確率",
    recall: "召回率",
    design: (n, offsets) => `每筆觀測都與 ${n} 個圍欄中心比對（距參考位置 ${offsets}）；以參考位置的「在內」判定為真實值。`,
  },
  storage: {
    purging: "正在清除最舊資料",
    approaching: "接近清除門檻",
    healthy: "正常",
    meter: "資料庫已使用空間",
    waterMark: (p) => `${p} 水位線`,
    of: (a, b) => `${a} / ${b}`,
    purgeAt: (hi, lo) => `達 ${hi} 時清除至 ${lo}`,
    note: (oldest, last, method) =>
      `最舊的原始觀測：${oldest}。上次清除：${last}。刪除原始資料前會先彙總為每日統計。估計方式：${method.replace(/_/g, " ")}。`,
  },
  email: {
    back: "← 儀表板",
    title: "Email 嵌入",
    subtitle:
      "五種在 Email 或網頁中顯示即時儀表板的方式。圖片在每次被請求時，由 Supabase Edge Function 依最新的 PostGIS 結果繪製（快取 60 秒）。",
    recommend: (
      <>
        寄給教授（例如 Dr Wu）建議使用 <strong>可點擊的 Dashboard PNG</strong>：相容性最高，點擊即開啟即時儀表板。
        若不想依賴即時服務，改用第一張卡片的「下載 PNG」把當下的圖片存檔後插入信件。
      </>
    ),
    privacy:
      "隱私：所有收件人拿到的是完全相同的圖片網址，伺服器不記錄圖片請求，也不設 cookie，因此這張圖無法讓任何人得知信件是否或何時被開啟。",
    theme: "主題",
    themes: { light: "淺色", dark: "深色" },
    width: "寬度",
    target: "點擊連結",
    compat: "Email 相容性",
    effect: "呈現效果",
    advice: "建議",
    copied: "已複製 ✓",
    copyRich: "複製到 Gmail/Outlook",
    copyCode: "複製程式碼",
    download: "下載 PNG",
    downloadFailed: (e) => `下載失敗：${e}`,
    copyPngUrl: "複製 PNG 網址",
    copyGifUrl: "複製 GIF 網址",
    size: "尺寸",
    cache: "快取",
    level: { high: "高", veryHigh: "非常高", midHigh: "中高", mid: "中", low: "極低", highCached: "高，但受快取影響", theory: "理論上高" },
    cards: {
      static: {
        title: "1. 靜態 Dashboard PNG",
        advice: "首選",
        note: "下載當下的圖片後插入信件（Gmail：插入相片 → 上傳）。寄出後不會再變動，也不需要伺服器。",
      },
      clickable: {
        title: "2. 可點擊的 Dashboard PNG",
        advice: "首選（建議寄給教授的形式）",
        note: "即時圖片外加連結：收件人看到的是當下的結果，點一下即開啟儀表板。",
      },
      gif: {
        title: "3. 動畫 GIF",
        advice: "選用",
        note: "不確定圓與儲存空間條會逐步長出再停住。Windows 版 Outlook（桌面）只顯示第一格，因此第一格就是完整畫面。",
      },
      api: {
        title: "4. 遠端動態圖片 API",
        advice: "次選",
        note: (
          <>
            原始圖片網址，可用於任何接受圖片連結的工具。參數：{c("theme=light|dark")}、{c("w=400…900")}，以及可選的{" "}
            {c("v=…")} 用來繞過快取取得新圖。Gmail 與 Outlook 會透過自己的代理伺服器抓取遠端圖片，可能保留數小時，因此收件人看到的圖可能比儀表板舊。
          </>
        ),
      },
      iframe: {
        title: "5. iframe／JavaScript",
        advice: "僅限網頁",
        warning: "Email 用戶端會移除 iframe 與 JavaScript，這個方式只適用於網頁（例如個人網站、作品集）。",
        note: "每 60 秒自動重新整理的頁面（不含 JavaScript），允許其他網站以 iframe 嵌入。本網站其他頁面一律拒絕被嵌入。",
        previewTitle: "GeoContext Live 嵌入預覽",
      },
    },
  },
};
