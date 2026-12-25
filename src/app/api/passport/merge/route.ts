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
    return apiError(401, "UNAUTHORIZED", "Sign in required.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const grantWelcome = raw?.hasLocalActivity === true;

  const { data, error } = await admin.rpc("rpc_merge_guest_welcome", {
    p_user_id: user.id,
    p_grant_welcome: grantWelcome,
  });

  if (error) {
    return apiError(400, "MERGE_FAILED", error.message);
  }
  return apiPrivateJson(data ?? { ok: true });
}
