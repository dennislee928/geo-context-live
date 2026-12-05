import path from "node:path";
import type { NextConfig } from "next";

// Fully static site (served by Vercel): no server code, no API routes.
// Data comes from the Supabase Edge Functions at runtime, in the browser.
// Cache Components and Partial Prefetching are not supported with static
// export (node_modules/next/dist/docs/app/guides/static-exports.md).
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  // Pin the root to this app (a stray lockfile in a parent folder must not change it).
  turbopack: { root: path.join(__dirname) },
};

export default nextConfig;
