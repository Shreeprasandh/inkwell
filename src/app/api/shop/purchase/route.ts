import { SHOP_CATALOG } from "@/lib/economy/catalog";
import { apiError, apiPrivateJson, assertSameOriginMutation } from "@/lib/security/requestGuard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const ALLOWED_SKUS = new Set(SHOP_CATALOG.filter((i) => !i.isComingSoon).map((i) => i.sku));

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
    return apiError(401, "UNAUTHORIZED", "Sign in with Google to spend Inkwell Gems.");
  }

  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const sku = typeof raw?.sku === "string" ? raw.sku.trim() : "";
  const idempotencyKey = typeof raw?.idempotencyKey === "string" ? raw.idempotencyKey.trim() : "";

  if (!ALLOWED_SKUS.has(sku) || idempotencyKey.length < 8 || idempotencyKey.length > 64) {
    return apiError(400, "INVALID_PURCHASE_REQUEST", "Item unavailable or invalid request token.");
  }

  const { data, error } = await supabase.rpc("rpc_purchase_shop_item", {
    p_sku: sku,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const code = error.message.includes("INSUFFICIENT_GEMS")
      ? "INSUFFICIENT_GEMS"
      : error.message.includes("ALREADY_OWNED")
        ? "ALREADY_OWNED"
        : "PURCHASE_FAILED";
    return apiError(400, code, error.message);
  }

  return apiPrivateJson(data ?? { ok: true });
}
