import { apiError, apiPrivateJson } from "@/lib/security/requestGuard";
import { createAdminSupabaseClient, createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = (url.searchParams.get("code") ?? "").trim().slice(0, 24);
  if (code.length < 3) {
    return apiError(400, "INVALID_CODE", "Provide a valid #INK code or handle.");
  }

  const supabase = await createServerSupabaseClient();
  const admin = createAdminSupabaseClient();
  if (!admin) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Player cards are unavailable offline.");
  }

  let viewerId: string | null = null;
  if (supabase) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    viewerId = user?.id ?? null;
  }

  const { data, error } = await admin.rpc("rpc_get_player_card", {
    p_viewer_id: viewerId,
    p_target_code: code,
  });

  if (error) {
    return apiError(404, "PLAYER_NOT_FOUND", error.message);
  }

  return apiPrivateJson(data);
}
