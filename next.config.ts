import type { NextConfig } from "next";

// Cache Components is intentionally off: every internal page reads the
// signed-in session and per-user RLS data, so pages render per request.
// See docs/adr/0003-rendering-and-auth.md.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // `next dev` only trusts localhost by default. Sign-in links and cookies use
  // 127.0.0.1 (README step 6), so without this the dev server blocks the page's
  // client scripts there and buttons like "Set up authenticator app" do nothing.
  allowedDevOrigins: ["127.0.0.1"],
  // Audit screenshots are uploaded through a server action (Slim 3). The org-job-files bucket caps files at 10 MB;
  // these leave room for the multipart overhead. The action checks size and type again before storing anything.
  // proxyClientMaxBodySize: proxy.ts runs on every request and Next buffers the body for it, 10 MB by default; past
  // that the body is cut off silently, so a file just under 10 MB would arrive truncated instead of being refused.
  experimental: {
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "11mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
