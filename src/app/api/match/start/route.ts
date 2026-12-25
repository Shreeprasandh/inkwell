import type { GameId } from "@/lib/ai/types";
import { GAMES } from "@/lib/games/registry";
import { verifyTurnstileIfConfigured } from "@/lib/security/antiBot";
import { signMatchTicket, type MatchTicketMode } from "@/lib/security/matchTicket";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const VALID_GAME_IDS = new Set<string>(GAMES.map((g) => g.id));
const VALID_MODES = new Set<MatchTicketMode>(["solo", "daily", "duel_ai", "duel_online", "party_online"]);

export async function POST(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  if (!isSupabaseConfigured()) {
    return apiPrivateJson({ signedIn: false, ticket: null });
  }

  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return apiPrivateJson({ signedIn: false, ticket: null });
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Guest-first invariant: return cleanly without 401 noise when playing offline/guest
  if (!user) {
    return apiPrivateJson({ signedIn: false, ticket: null });
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const turnstileToken = typeof raw?.turnstileToken === "string" ? raw.turnstileToken : undefined;
  const remoteIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const turnstileOk = await verifyTurnstileIfConfigured(turnstileToken, remoteIp);
  if (!turnstileOk) {
    return apiError(403, "BOT_CHALLENGE_FAILED", "Automated request blocked by challenge check.");
  }

  const gameId = typeof raw?.gameId === "string" ? raw.gameId : "";
  const mode = typeof raw?.mode === "string" ? (raw.mode as MatchTicketMode) : "solo";
  const seed = typeof raw?.seed === "string" ? raw.seed.slice(0, 64) : "";

  if (!VALID_GAME_IDS.has(gameId) || !VALID_MODES.has(mode)) {
    return apiError(400, "INVALID_MATCH_PARAMS", "Unsupported gameId or mode.");
  }

  const signed = signMatchTicket({
    userId: user.id,
    gameId: gameId as GameId,
    mode,
    seed,
  });

  return apiPrivateJson({
    signedIn: true,
    ticket: signed.token,
    matchId: signed.payload.matchId,
  });
}
