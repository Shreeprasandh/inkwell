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
    return apiError(401, "UNAUTHORIZED", "Sign in with Google to add Inkwell rivals/friends.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const code = typeof raw?.code === "string" ? raw.code.trim().slice(0, 24) : "";
  if (code.length < 3) {
    return apiError(400, "INVALID_CODE", "Enter a valid #INK code or handle.");
  }

  const { data, error } = await admin.rpc("rpc_add_friend_by_code", {
    p_user_id: user.id,
    p_public_code: code,
  });

  if (error) {
    return apiError(400, "ADD_FRIEND_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true, status: "pending" });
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
  const requesterId = typeof raw?.requesterId === "string" ? raw.requesterId.trim() : "";
  const accept = raw?.accept === true;
  if (!requesterId) {
    return apiError(400, "INVALID_FRIEND_REQUEST", "Missing requesterId.");
  }

  const { data, error } = await admin.rpc("rpc_respond_friend_request", {
    p_user_id: user.id,
    p_requester_id: requesterId,
    p_accept: accept,
  });

  if (error) {
    return apiError(400, "RESPOND_FRIEND_FAILED", error.message);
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
  const friendId = typeof raw?.friendId === "string" ? raw.friendId.trim() : "";
  if (!friendId) {
    return apiError(400, "INVALID_FRIEND_ID", "Missing friendId.");
  }

  const { data, error } = await admin.rpc("rpc_remove_friend", {
    p_user_id: user.id,
    p_friend_id: friendId,
  });

  if (error) {
    return apiError(400, "REMOVE_FRIEND_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true });
}
