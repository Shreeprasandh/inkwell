import type { NextConfig } from "next";

const DEFAULT_RELAY_ORIGIN = "inkwell-relay.shree-inkwell.workers.dev";
const DEFAULT_SUPABASE_HOST = "qpnwnijjhqsqvfqkbhqo.supabase.co";
const relayConnectOrigins = new Set<string>([
  `https://${DEFAULT_RELAY_ORIGIN}`,
  `wss://${DEFAULT_RELAY_ORIGIN}`,
  `https://${DEFAULT_SUPABASE_HOST}`,
  `wss://${DEFAULT_SUPABASE_HOST}`,
]);

for (const rawUrl of [process.env.NEXT_PUBLIC_RELAY_URL, process.env.NEXT_PUBLIC_SUPABASE_URL]) {
  const trimmed = rawUrl?.trim();
  if (!trimmed) continue;
  try {
    const u = new URL(trimmed);
    if (u.protocol === "https:" || u.protocol === "wss:") {
      relayConnectOrigins.add(`https://${u.host}`);
      relayConnectOrigins.add(`wss://${u.host}`);
    } else if (u.protocol === "http:" || u.protocol === "ws:") {
      relayConnectOrigins.add(`http://${u.host}`);
      relayConnectOrigins.add(`ws://${u.host}`);
    }
  } catch {
    // Ignore malformed override URL
  }
}

const isDev = process.env.NODE_ENV === "development";
const cspDirectives = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  `connect-src 'self' ${Array.from(relayConnectOrigins).join(" ")} https://0.peerjs.com wss://0.peerjs.com https://api.github.com http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    turbopackPluginRuntimeStrategy: "forceWorkerThreads",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
          },
          { key: "Content-Security-Policy", value: cspDirectives },
        ],
      },
      {
        source: "/(.*)",
        missing: [{ type: "host", value: "(127\\.0\\.0\\.1|localhost|::1)" }],
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
