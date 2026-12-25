import crypto from "node:crypto";
import type { GameId } from "@/lib/ai/types";

export type MatchTicketMode = "solo" | "daily" | "duel_ai" | "duel_online" | "party_online";

export interface MatchTicketPayload {
  v: 1;
  matchId: string;
  userId: string;
  gameId: GameId;
  mode: MatchTicketMode;
  seed: string;
  issuedAt: number;
}

const MAX_TICKET_AGE_MS = 6 * 60 * 60 * 1000;
const MIN_DURATION_BY_MODE_SEC: Record<MatchTicketMode, number> = {
  solo: 4,
  daily: 4,
  duel_ai: 5,
  duel_online: 6,
  party_online: 6,
};

function resolveHmacKey(): Buffer {
  const explicit = process.env.INKWELL_HMAC_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return crypto.createHash("sha256").update(`inkwell-ticket:${explicit}`).digest();
  }
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim();
  if (serviceKey && serviceKey.length >= 16) {
    return crypto.createHash("sha256").update(`inkwell-derived:${serviceKey}`).digest();
  }
  if (process.env.NODE_ENV !== "production") {
    return crypto.createHash("sha256").update("inkwell-dev-ephemeral-secret").digest();
  }
  throw new Error("Missing server HMAC secret configuration.");
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, "base64url");
}

export function signMatchTicket(payload: Omit<MatchTicketPayload, "v" | "matchId" | "issuedAt"> & {
  matchId?: string;
  issuedAt?: number;
}): { token: string; payload: MatchTicketPayload } {
  const fullPayload: MatchTicketPayload = {
    v: 1,
    matchId: payload.matchId ?? crypto.randomUUID(),
    userId: payload.userId,
    gameId: payload.gameId,
    mode: payload.mode,
    seed: payload.seed.slice(0, 64),
    issuedAt: payload.issuedAt ?? Date.now(),
  };

  const bodyB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const sig = crypto.createHmac("sha256", resolveHmacKey()).update(bodyB64).digest();
  return {
    token: `${bodyB64}.${base64UrlEncode(sig)}`,
    payload: fullPayload,
  };
}

export function verifyMatchTicket(
  token: string,
  expectedUserId: string,
  nowMs: number = Date.now(),
): { ok: true; payload: MatchTicketPayload; elapsedSec: number } | { ok: false; code: string } {
  if (typeof token !== "string" || token.length < 20 || token.length > 1024) {
    return { ok: false, code: "INVALID_TICKET_FORMAT" };
  }
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) {
    return { ok: false, code: "INVALID_TICKET_STRUCTURE" };
  }

  const bodyB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  let providedSig: Buffer;
  let expectedSig: Buffer;
  try {
    providedSig = base64UrlDecode(sigB64);
    expectedSig = crypto.createHmac("sha256", resolveHmacKey()).update(bodyB64).digest();
  } catch {
    return { ok: false, code: "SIG_DECODE_FAILED" };
  }

  if (providedSig.length !== expectedSig.length || !crypto.timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, code: "INVALID_SIGNATURE" };
  }

  let parsed: Partial<MatchTicketPayload>;
  try {
    parsed = JSON.parse(base64UrlDecode(bodyB64).toString("utf8")) as Partial<MatchTicketPayload>;
  } catch {
    return { ok: false, code: "PAYLOAD_DECODE_FAILED" };
  }

  if (
    parsed.v !== 1 ||
    typeof parsed.matchId !== "string" ||
    typeof parsed.userId !== "string" ||
    typeof parsed.gameId !== "string" ||
    typeof parsed.mode !== "string" ||
    typeof parsed.seed !== "string" ||
    typeof parsed.issuedAt !== "number"
  ) {
    return { ok: false, code: "INVALID_PAYLOAD" };
  }

  if (parsed.userId !== expectedUserId) {
    return { ok: false, code: "TICKET_USER_MISMATCH" };
  }

  const ageMs = nowMs - parsed.issuedAt;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_TICKET_AGE_MS) {
    return { ok: false, code: "TICKET_EXPIRED" };
  }

  const mode = parsed.mode as MatchTicketMode;
  const minSec = MIN_DURATION_BY_MODE_SEC[mode] ?? 5;
  const elapsedSec = Math.floor(ageMs / 1000);
  if (elapsedSec < minSec) {
    return { ok: false, code: "MATCH_TOO_SHORT" };
  }

  return {
    ok: true,
    payload: parsed as MatchTicketPayload,
    elapsedSec,
  };
}
