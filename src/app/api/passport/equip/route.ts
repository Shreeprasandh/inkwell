import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: Request) {
  const guard = assertSameOriginMutation(req);
  if (guard) return guard;

  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return apiError(503, "SUPABASE_UNAVAILABLE", "Cloud passport is not configured.");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return apiError(401, "UNAUTHORIZED", "Sign in required.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") {
    return apiError(400, "INVALID_PAYLOAD", "Expected JSON object.");
  }

  const isFounderEmail = user.email?.toLowerCase() === "kaizzcer@gmail.com";
  if (
    !isFounderEmail &&
    (raw.frame === "founder_crest" || raw.title === "FOUNDER" || raw.signet === "♔")
  ) {
    return apiError(403, "FOUNDER_ONLY", "This exclusive item is reserved for the Founder account.");
  }

  const baseArgs = {
    p_handle: typeof raw.handle === "string" ? raw.handle : null,
    p_signet: typeof raw.signet === "string" ? raw.signet : null,
    p_felt: typeof raw.felt === "string" ? raw.felt : null,
    p_fx: typeof raw.fx === "string" ? raw.fx : null,
    p_frame: typeof raw.frame === "string" ? raw.frame : null,
    p_title: typeof raw.title === "string" ? raw.title : null,
  };

  const soundPack = typeof raw.soundPack === "string" ? raw.soundPack : null;
  let { data, error } = await supabase.rpc(
    "rpc_update_passport_loadout",
    soundPack !== null ? { ...baseArgs, p_sound_pack: soundPack } : baseArgs,
  );

  // Zero-downtime fallback if 7-arg signature isn't migrated in Supabase yet
  if (error && soundPack !== null && error.message.includes("rpc_update_passport_loadout")) {
    const fallback = await supabase.rpc("rpc_update_passport_loadout", baseArgs);
    data = fallback.data;
    error = fallback.error;
  }

  if (error) {
    return apiError(400, "EQUIP_FAILED", error.message);
  }

  return apiPrivateJson(data ?? { ok: true });
}
