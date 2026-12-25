-- URGENT SECURITY LOCKDOWN: Explicitly revoke Supabase default EXECUTE grants from anon/authenticated
-- on server-only settlement, bounty, welcome, and trigger functions.
SET statement_timeout = '30s';

REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_purchase_shop_item(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_purchase_shop_item(text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_claim_bounty(uuid, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_claim_bounty(uuid, text, text, integer) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_merge_guest_welcome(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_merge_guest_welcome(uuid, boolean) TO service_role;

-- Reload PostgREST schema cache cleanly
NOTIFY pgrst, 'reload schema';
