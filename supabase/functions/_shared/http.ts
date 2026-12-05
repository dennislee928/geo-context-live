// HTTP helpers shared by all functions: JSON responses, CORS, caching and
// error mapping. Nothing here logs request metadata (no IPs, no user agents).

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const DEFAULT_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"];

function allowedOrigins(): string[] {
  const configured = Deno.env.get("ALLOWED_ORIGINS");
  if (!configured) return DEFAULT_ORIGINS;
  return configured.split(",").map((o) => o.trim()).filter(Boolean);
}

/** CORS headers for browser callers. `"*"` lets any origin read (public images). */
export function corsHeaders(req: Request, mode: "allowlist" | "any" = "allowlist"): HeadersInit {
  const base = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Vary": "Origin",
  };
  if (mode === "any") return { ...base, "Access-Control-Allow-Origin": "*" };
  const origin = req.headers.get("origin");
  if (origin && allowedOrigins().includes(origin)) {
    return { ...base, "Access-Control-Allow-Origin": origin };
  }
  return base;
}

export function json(
  body: unknown,
  init: { status?: number; headers?: HeadersInit; maxAge?: number; contentType?: string } = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", `${init.contentType ?? "application/json"}; charset=utf-8`);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Cache-Control",
    init.maxAge ? `public, max-age=${init.maxAge}` : "no-store",
  );
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

export function errorResponse(err: unknown, headers?: HeadersInit): Response {
  if (err instanceof HttpError) {
    return json({ error: err.code, message: err.message }, { status: err.status, headers });
  }
  // Unexpected: log the message only, never the request.
  console.error("unhandled error:", err instanceof Error ? err.message : String(err));
  return json({ error: "internal", message: "internal error" }, { status: 500, headers });
}

/** Postgres SQLSTATE codes raised by our SQL functions, mapped to HTTP. */
export function fromPostgres(error: { code?: string; message?: string }): HttpError {
  switch (error.code) {
    case "22023": // invalid_parameter_value
    case "22P02": // invalid_text_representation
    case "22007": // invalid_datetime_format
    case "22008": // datetime_field_overflow
    case "23514": // check_violation
      return new HttpError(400, "invalid", error.message ?? "invalid input");
    case "28000": // invalid_authorization_specification
      return new HttpError(401, "unauthorized", "unknown or inactive device");
    case "P0002": // no_data_found
      return new HttpError(404, "not_found", error.message ?? "not found");
    case "57014": // query_canceled (statement timeout)
      return new HttpError(504, "timeout", "the database query took too long");
    default:
      console.error("database error:", error.code, error.message);
      return new HttpError(500, "database", "database error");
  }
}

/** Reads a request body as text, refusing anything above `maxBytes`. */
export async function readBody(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "too_large", `body exceeds ${maxBytes} bytes`);
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > maxBytes) throw new HttpError(413, "too_large", `body exceeds ${maxBytes} bytes`);
  return new TextDecoder().decode(buf);
}

/** Parses JSON text; an empty body counts as `{}`. Invalid JSON is a 400. */
export function parseJson(text: string): unknown {
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid", "body must be JSON");
  }
}

/** Wraps a handler with CORS preflight, method checks and error mapping. */
export function handler(
  methods: string[],
  fn: (req: Request) => Promise<Response>,
  cors: "allowlist" | "any" | "none" = "allowlist",
): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const ch = cors === "none" ? {} : corsHeaders(req, cors);
    if (req.method === "OPTIONS" && cors !== "none") {
      return new Response(null, { status: 204, headers: ch });
    }
    if (!methods.includes(req.method)) {
      return json({ error: "method_not_allowed", message: `use ${methods.join(" or ")}` }, {
        status: 405,
        headers: { ...ch, Allow: methods.join(", ") },
      });
    }
    try {
      const res = await fn(req);
      for (const [k, v] of Object.entries(ch)) res.headers.set(k, v as string);
      return res;
    } catch (err) {
      return errorResponse(err, ch);
    }
  };
}

/** Parses an integer query parameter, enforcing an allow-list or a range. */
export function intParam(
  url: URL,
  name: string,
  opts: { default: number; allowed?: number[]; min?: number; max?: number },
): number {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return opts.default;
  if (!/^\d+$/.test(raw)) throw new HttpError(400, "invalid", `${name} must be an integer`);
  const v = Number(raw);
  if (opts.allowed && !opts.allowed.includes(v)) {
    throw new HttpError(400, "invalid", `${name} must be one of ${opts.allowed.join(", ")}`);
  }
  if ((opts.min !== undefined && v < opts.min) || (opts.max !== undefined && v > opts.max)) {
    throw new HttpError(400, "invalid", `${name} must be between ${opts.min} and ${opts.max}`);
  }
  return v;
}

/** Device alias shown publicly; only configured aliases are served. */
export function publicDevice(url: URL): string {
  const aliases = (Deno.env.get("PUBLIC_DEVICE_ALIASES") ?? "demo-synthetic")
    .split(",").map((a) => a.trim()).filter(Boolean);
  const requested = url.searchParams.get("device");
  if (requested === null || requested === "") return aliases[0];
  if (!aliases.includes(requested)) throw new HttpError(404, "not_found", "unknown device");
  return requested;
}
