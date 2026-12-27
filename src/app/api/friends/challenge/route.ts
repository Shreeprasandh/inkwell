import { isRemoteDuelSupported, type GameId } from "@/lib/ai/types";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  const supabase = await createServerSupabaseClient();
  const admin = createAdminSupabaseClient();
  if (!supabase || !admin) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Cloud passport is not configured.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Sign in with Google to challenge friends.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const recipientId = typeof raw?.recipientId === "string" ? raw.recipientId.trim() : "";
  const roomCode = typeof raw?.roomCode === "string" ? raw.roomCode.trim().toUpperCase().slice(0, 16) : "";
  const gameId = typeof raw?.gameId === "string" ? raw.gameId.trim().toLowerCase() : "";

  if (!recipientId || !roomCode || !isRemoteDuelSupported(gameId as GameId)) {
    return apiError(400, "INVALID_CHALLENGE", "Provide a mutual friend, room code, and supported online game.");
  }

  const { data, error } = await admin.rpc("rpc_send_friend_challenge", {
    p_user_id: user.id,
    p_recipient_id: recipientId,
    p_room_code: roomCode,
    p_game_id: gameId,
  });

  if (error) {
    return apiError(400, "SEND_CHALLENGE_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true, roomCode, gameId });
}

export async function PATCH(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  const supabase = await createServerSupabaseClient();
  const admin = createAdminSupabaseClient();
  if (!supabase || !admin) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Cloud passport is not configured.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Sign in required.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const challengeId = typeof raw?.challengeId === "string" ? raw.challengeId.trim() : "";
  const accept = raw?.accept === true;
  if (!challengeId) {
    return apiError(400, "INVALID_CHALLENGE", "Missing challengeId.");
  }

  const { data, error } = await admin.rpc("rpc_respond_friend_challenge", {
    p_user_id: user.id,
    p_challenge_id: challengeId,
    p_accept: accept,
  });

  if (error) {
    return apiError(400, "RESPOND_CHALLENGE_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true });
}

export async function DELETE(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  const supabase = await createServerSupabaseClient();
  const admin = createAdminSupabaseClient();
  if (!supabase || !admin) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Cloud passport is not configured.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Sign in required.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const challengeId = typeof raw?.challengeId === "string" ? raw.challengeId.trim() : "";
  if (!challengeId) {
    return apiError(400, "INVALID_CHALLENGE", "Missing challengeId.");
  }

  const { data, error } = await admin.rpc("rpc_respond_friend_challenge", {
    p_user_id: user.id,
    p_challenge_id: challengeId,
    p_accept: false,
  });

  if (error) {
    return apiError(400, "CANCEL_CHALLENGE_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true });
}
