import { NextResponse } from "next/server";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function apiError(status: number, code: string, message: string, details?: unknown) {
  return NextResponse.json<ApiErrorBody>(
    { error: { code, message, details } },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
      },
    },
  );
}

export function apiPrivateJson<T>(data: T, status = 200) {
  return NextResponse.json<T>(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store, no-cache, must-revalidate",
    },
  });
}

export function assertSameOriginMutation(
  req: Request,
  opts: { requireJson?: boolean } = { requireJson: true },
): NextResponse | null {
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "same-site" && secFetchSite !== "none") {
    return apiError(403, "CROSS_SITE_FORBIDDEN", "Cross-site mutation rejected.");
  }

  const origin = req.headers.get("origin");
  const reqHost = req.headers.get("host");
  if (!origin) {
    return apiError(403, "MISSING_ORIGIN", "Origin header required for state mutations.");
  }

  try {
    const parsedOrigin = new URL(origin);
    const hostname = parsedOrigin.hostname.toLowerCase();
    const isLoopback = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
    const allowedAppHost = appUrl ? new URL(appUrl).host : null;
    const matchesHost = Boolean(reqHost && parsedOrigin.host === reqHost);
    const matchesConfigured =
      Boolean(allowedAppHost && parsedOrigin.host === allowedAppHost) ||
      hostname === "playinkwell.vercel.app";

    if (!isLoopback && !matchesHost && !matchesConfigured) {
      return apiError(403, "ORIGIN_MISMATCH", "Untrusted request origin.");
    }
  } catch {
    return apiError(400, "INVALID_ORIGIN", "Malformed Origin header.");
  }

  if (opts.requireJson !== false) {
    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) {
      return apiError(415, "UNSUPPORTED_MEDIA_TYPE", "Expected application/json.");
    }
  }

  return null;
}
