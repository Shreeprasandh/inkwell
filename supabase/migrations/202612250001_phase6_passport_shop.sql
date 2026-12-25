-- Inkwell Phase 6: Cloud Passport, Hardened Gems Ledger, Obsidian Shop, Bounties & Leaderboards
-- Enforces strict RLS (FORCE ROW LEVEL SECURITY), scalar auth.uid() caching,
-- atomic FOR UPDATE row locks, idempotency keys, and zero client balance/reward writes.

SET statement_timeout = '30s';

-- 1. Core Tables
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  handle text UNIQUE NOT NULL CHECK (char_length(handle) BETWEEN 3 AND 18 AND handle ~ '^[A-Za-z0-9_-]+$'),
  public_code text UNIQUE NOT NULL,
  signet text NOT NULL DEFAULT '◈',
  equipped_felt text NOT NULL DEFAULT 'obsidian',
  equipped_fx text NOT NULL DEFAULT 'default',
  equipped_frame text NOT NULL DEFAULT 'default',
  equipped_title text,
  gems_balance integer NOT NULL DEFAULT 0 CHECK (gems_balance >= 0),
  elo_rating integer NOT NULL DEFAULT 1200 CHECK (elo_rating BETWEEN 100 AND 4000),
  ranked_wins integer NOT NULL DEFAULT 0 CHECK (ranked_wins >= 0),
  ranked_losses integer NOT NULL DEFAULT 0 CHECK (ranked_losses >= 0),
  ranked_draws integer NOT NULL DEFAULT 0 CHECK (ranked_draws >= 0),
  total_wins integer NOT NULL DEFAULT 0 CHECK (total_wins >= 0),
  total_played integer NOT NULL DEFAULT 0 CHECK (total_played >= 0),
  daily_streak integer NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
  best_daily_streak integer NOT NULL DEFAULT 0 CHECK (best_daily_streak >= 0),
  last_daily_date date,
  last_shield_date date,
  extra_shields integer NOT NULL DEFAULT 0 CHECK (extra_shields >= 0),
  guest_migrated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_game_stats (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  game_id text NOT NULL,
  wins integer NOT NULL DEFAULT 0 CHECK (wins >= 0),
  losses integer NOT NULL DEFAULT 0 CHECK (losses >= 0),
  draws integer NOT NULL DEFAULT 0 CHECK (draws >= 0),
  played integer NOT NULL DEFAULT 0 CHECK (played >= 0),
  current_streak integer NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  best_streak integer NOT NULL DEFAULT 0 CHECK (best_streak >= 0),
  best_score bigint,
  last_score bigint,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE IF NOT EXISTS public.shop_catalog (
  sku text PRIMARY KEY,
  category text NOT NULL CHECK (category IN ('felt', 'fx', 'frame', 'signet', 'title', 'utility', 'gem_pack')),
  title text NOT NULL,
  description text NOT NULL,
  gem_price integer CHECK (gem_price IS NULL OR gem_price > 0),
  fiat_usd_cents integer CHECK (fiat_usd_cents IS NULL OR fiat_usd_cents > 0),
  gem_grant integer CHECK (gem_grant IS NULL OR gem_grant > 0),
  is_coming_soon boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.user_inventory (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sku text NOT NULL REFERENCES public.shop_catalog(sku),
  acquired_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, sku)
);

CREATE TABLE IF NOT EXISTS public.gem_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  delta integer NOT NULL CHECK (delta <> 0),
  balance_after integer NOT NULL CHECK (balance_after >= 0),
  reason text NOT NULL CHECK (
    reason IN (
      'welcome_bonus',
      'daily_clear',
      'streak_milestone',
      'match_win',
      'bounty_claim',
      'shop_purchase',
      'achievement_claim',
      'admin_adjust'
    )
  ),
  idempotency_key text UNIQUE NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.match_receipts (
  match_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  game_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('solo', 'daily', 'duel_ai', 'duel_online', 'party_online')),
  outcome text NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  score bigint,
  seed text,
  opponent_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  duration_sec integer NOT NULL CHECK (duration_sec >= 0),
  gems_awarded integer NOT NULL DEFAULT 0 CHECK (gems_awarded >= 0),
  elo_delta integer NOT NULL DEFAULT 0,
  settled_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bounty_claims (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_key text NOT NULL,
  bounty_id text NOT NULL,
  gems_awarded integer NOT NULL CHECK (gems_awarded > 0),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_key, bounty_id)
);

CREATE TABLE IF NOT EXISTS public.daily_leaderboard (
  date_key date NOT NULL,
  game_id text NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  handle text NOT NULL,
  signet text NOT NULL,
  frame text NOT NULL DEFAULT 'default',
  best_score bigint NOT NULL,
  won boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date_key, game_id, user_id)
);

-- 2. Indexes (Foreign Keys + Leaderboards + Anti-Farm)
CREATE INDEX IF NOT EXISTS idx_gem_ledger_user_created
  ON public.gem_ledger (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_inventory_sku
  ON public.user_inventory (sku);

CREATE INDEX IF NOT EXISTS idx_match_receipts_user_settled
  ON public.match_receipts (user_id, settled_at DESC);

CREATE INDEX IF NOT EXISTS idx_match_receipts_opp_settled
  ON public.match_receipts (user_id, opponent_id, settled_at DESC)
  WHERE opponent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_daily_leaderboard_rank
  ON public.daily_leaderboard (date_key, game_id, best_score DESC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_profiles_elo_rank
  ON public.profiles (elo_rating DESC, ranked_wins DESC)
  WHERE total_played > 0;

-- 3. Strict Row Level Security (100% Enabled + Forced, Zero Client Writes on Economy)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.user_game_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_game_stats FORCE ROW LEVEL SECURITY;

ALTER TABLE public.shop_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_catalog FORCE ROW LEVEL SECURITY;

ALTER TABLE public.user_inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_inventory FORCE ROW LEVEL SECURITY;

ALTER TABLE public.gem_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gem_ledger FORCE ROW LEVEL SECURITY;

ALTER TABLE public.match_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.match_receipts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.bounty_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bounty_claims FORCE ROW LEVEL SECURITY;

ALTER TABLE public.daily_leaderboard ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_leaderboard FORCE ROW LEVEL SECURITY;

-- Policies: explicit per-operation, cached scalar auth.uid()
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = id);

DROP POLICY IF EXISTS "user_game_stats_select_own" ON public.user_game_stats;
CREATE POLICY "user_game_stats_select_own"
  ON public.user_game_stats FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "shop_catalog_select_active" ON public.shop_catalog;
CREATE POLICY "shop_catalog_select_active"
  ON public.shop_catalog FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "user_inventory_select_own" ON public.user_inventory;
CREATE POLICY "user_inventory_select_own"
  ON public.user_inventory FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "gem_ledger_select_own" ON public.gem_ledger;
CREATE POLICY "gem_ledger_select_own"
  ON public.gem_ledger FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "match_receipts_select_own" ON public.match_receipts;
CREATE POLICY "match_receipts_select_own"
  ON public.match_receipts FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "bounty_claims_select_own" ON public.bounty_claims;
CREATE POLICY "bounty_claims_select_own"
  ON public.bounty_claims FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "daily_leaderboard_select_public" ON public.daily_leaderboard;
CREATE POLICY "daily_leaderboard_select_public"
  ON public.daily_leaderboard FOR SELECT TO anon, authenticated
  USING (true);

-- Explicitly revoke direct client writes on protected tables
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.user_game_stats FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.shop_catalog FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.user_inventory FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.gem_ledger FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.match_receipts FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.bounty_claims FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.daily_leaderboard FROM anon, authenticated;

-- 4. Seed Obsidian Shop Catalog + COMING SOON Real-Money Gem Packs
INSERT INTO public.shop_catalog (sku, category, title, description, gem_price, fiat_usd_cents, gem_grant, is_coming_soon, sort_order, meta)
VALUES
  -- Board & Stage Felt Themes (render live across all 59 games)
  ('felt_crimson_velvet', 'felt', 'CRIMSON VELVET', 'Deep oxblood velvet parlor surface with rose-gold highlight framing.', 140, NULL, NULL, false, 10, '{"bg":"#140609","border":"#f43f5e"}'::jsonb),
  ('felt_midnight_blueprint', 'felt', 'MIDNIGHT BLUEPRINT', 'Architectural cobalt drafting table with crisp cyan drafting hairlines.', 180, NULL, NULL, false, 20, '{"bg":"#060c18","border":"#38bdf8"}'::jsonb),
  ('felt_gilded_obsidian', 'felt', 'GILDED OBSIDIAN', 'Tournament gold-leaf cabinet felt reserved for veteran duelists.', 320, NULL, NULL, false, 30, '{"bg":"#110e05","border":"#f5c451"}'::jsonb),
  ('felt_royal_violet', 'felt', 'VOID AMETHYST', 'Deep twilight obsidian cabinet with crisp lilac highlight trim.', 240, NULL, NULL, false, 40, '{"bg":"#0e0716","border":"#c084fc"}'::jsonb),

  -- Ambient & Victory ASCII FX
  ('fx_solar_flare', 'fx', 'SOLAR FLARE FX', 'Radiant amber supernova rings and gold ember cascades on wins.', 160, NULL, NULL, false, 50, '{"palette":"solar"}'::jsonb),
  ('fx_cyber_cascade', 'fx', 'CYBER MATRIX FX', 'High-contrast cyan/emerald glyph rain and electric edge pulses.', 200, NULL, NULL, false, 60, '{"palette":"cyber"}'::jsonb),
  ('fx_synth_arc', 'fx', 'NEON SYNTH FX', 'Prism magenta & cyan firework bursts on victories and streaks.', 280, NULL, NULL, false, 70, '{"palette":"synthwave"}'::jsonb),

  -- Profile Frames & Titles
  ('frame_double_gold', 'frame', '╔══ GOLD CABINET ══╗', 'Double-line gold ASCII frame displayed on leaderboards and lobbies.', 120, NULL, NULL, false, 80, '{"wrap":"double"}'::jsonb),
  ('frame_crown_sigil', 'frame', '♛══ GRANDMASTER ══♛', 'Crowned tournament frame across match receipts and podiums.', 260, NULL, NULL, false, 90, '{"wrap":"crown"}'::jsonb),
  ('signet_crown', 'signet', '♛ CROWN SIGNET', 'Equippable sovereign crown glyph next to your handle.', 90, NULL, NULL, false, 100, '{"glyph":"♛"}'::jsonb),
  ('signet_nova', 'signet', '✦ NOVA SIGNET', 'Equippable four-point star glyph for high-streak players.', 90, NULL, NULL, false, 110, '{"glyph":"✦"}'::jsonb),
  ('signet_bolt', 'signet', '» VOLT SIGNET', 'Equippable twin-chevron glyph for 60fps arcade regulars.', 90, NULL, NULL, false, 120, '{"glyph":"»"}'::jsonb),
  ('title_parlor_shark', 'title', 'PARLOR SHARK', 'Equip the classic Inkwell hustler title on your Passport.', 110, NULL, NULL, false, 130, '{"label":"PARLOR SHARK"}'::jsonb),
  ('title_architect', 'title', 'THE ARCHITECT', 'Equip the Grand Obsidian strategist title on your Passport.', 350, NULL, NULL, false, 140, '{"label":"THE ARCHITECT"}'::jsonb),

  -- Utility Consumables
  ('utility_streak_shield', 'utility', 'EXTRA STREAK SHIELD', 'Backup Daily Streak protection charge used automatically after your free 7-day shield.', 150, NULL, NULL, false, 150, '{"consumable":true}'::jsonb),

  -- Real-Money Gem Packs (Strictly disabled / COMING SOON until Stripe/Play billing goes live)
  ('pack_pouch_500', 'gem_pack', 'STARTER POUCH · 500 ◈', '500 Inkwell Gems · Real-money top-up (Coming Soon).', NULL, 199, 500, true, 210, '{"badge":"COMING SOON"}'::jsonb),
  ('pack_chest_1400', 'gem_pack', 'PARLOR CHEST · 1,400 ◈', '1,400 Inkwell Gems · Bonus cosmetics bundle (Coming Soon).', NULL, 499, 1400, true, 220, '{"badge":"COMING SOON"}'::jsonb),
  ('pack_vault_3500', 'gem_pack', 'GRANDMASTER VAULT · 3,500 ◈', '3,500 Inkwell Gems · Maximum value pack (Coming Soon).', NULL, 999, 3500, true, 230, '{"badge":"COMING SOON"}'::jsonb)
ON CONFLICT (sku) DO UPDATE SET
  category = EXCLUDED.category,
  title = EXCLUDED.title,
  description = EXCLUDED.description,
  gem_price = EXCLUDED.gem_price,
  fiat_usd_cents = EXCLUDED.fiat_usd_cents,
  gem_grant = EXCLUDED.gem_grant,
  is_coming_soon = EXCLUDED.is_coming_soon,
  sort_order = EXCLUDED.sort_order,
  meta = EXCLUDED.meta;

-- 5. Auto-provision Profile on Google / Auth Signup
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_name text;
  v_clean text;
  v_suffix text;
  v_handle text;
  v_code text;
BEGIN
  v_raw_name := COALESCE(
    NEW.raw_user_meta_data ->> 'preferred_username',
    NEW.raw_user_meta_data ->> 'name',
    NEW.raw_user_meta_data ->> 'full_name',
    'INK-PLAYER'
  );
  v_clean := upper(regexp_replace(v_raw_name, '[^A-Za-z0-9_-]+', '-', 'g'));
  v_clean := trim(both '-' from left(v_clean, 12));
  IF char_length(v_clean) < 3 THEN
    v_clean := 'INK-PLAYER';
  END IF;
  v_suffix := upper(substr(replace(NEW.id::text, '-', ''), 1, 4));
  v_handle := left(v_clean, 13) || '-' || v_suffix;
  v_code := 'INK-' || v_suffix;

  INSERT INTO public.profiles (id, handle, public_code)
  VALUES (NEW.id, v_handle, v_code)
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_inkwell ON auth.users;
CREATE TRIGGER on_auth_user_created_inkwell
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_profile();

-- 6. Safe Public Leaderboard & Profile Projections (Zero PII / Email / Gem Leaks)
CREATE OR REPLACE FUNCTION public.rpc_get_leaderboards(p_date_key date DEFAULT (now() AT TIME ZONE 'UTC')::date, p_game_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'eloTop',
    COALESCE((
      SELECT jsonb_agg(t) FROM (
        SELECT handle, public_code, signet, equipped_frame, equipped_title, elo_rating, ranked_wins, daily_streak
        FROM public.profiles
        WHERE total_played > 0
        ORDER BY elo_rating DESC, ranked_wins DESC, created_at ASC
        LIMIT 50
      ) t
    ), '[]'::jsonb),
    'dailyTop',
    COALESCE((
      SELECT jsonb_agg(d) FROM (
        SELECT game_id, handle, signet, frame, best_score, won, updated_at
        FROM public.daily_leaderboard
        WHERE date_key = p_date_key
          AND (p_game_id IS NULL OR game_id = p_game_id)
        ORDER BY best_score DESC, updated_at ASC
        LIMIT 50
      ) d
    ), '[]'::jsonb)
  );
$$;

-- 7. Atomic Authenticated Self-Service RPCs (Shop Purchase, Profile Handle/Cosmetic Equip)
CREATE OR REPLACE FUNCTION public.rpc_purchase_shop_item(p_sku text, p_idempotency_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_item public.shop_catalog%ROWTYPE;
  v_balance integer;
  v_new_balance integer;
  v_existing_balance integer;
  v_shields integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY';
  END IF;

  -- Idempotent replay return
  SELECT balance_after INTO v_existing_balance
  FROM public.gem_ledger
  WHERE idempotency_key = ('shop:' || v_uid::text || ':' || p_idempotency_key);
  IF FOUND THEN
    SELECT extra_shields INTO v_shields FROM public.profiles WHERE id = v_uid;
    RETURN jsonb_build_object('ok', true, 'idempotent', true, 'sku', p_sku, 'gemsBalance', v_existing_balance, 'extraShields', COALESCE(v_shields, 0));
  END IF;

  SELECT * INTO v_item
  FROM public.shop_catalog
  WHERE sku = p_sku AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND';
  END IF;
  IF v_item.is_coming_soon OR v_item.category = 'gem_pack' OR v_item.gem_price IS NULL THEN
    RAISE EXCEPTION 'ITEM_NOT_PURCHASABLE';
  END IF;

  SELECT gems_balance, extra_shields INTO v_balance, v_shields
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_item.category <> 'utility' THEN
    IF EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = p_sku) THEN
      RAISE EXCEPTION 'ALREADY_OWNED';
    END IF;
  END IF;

  IF v_balance < v_item.gem_price THEN
    RAISE EXCEPTION 'INSUFFICIENT_GEMS';
  END IF;

  v_new_balance := v_balance - v_item.gem_price;

  IF p_sku = 'utility_streak_shield' THEN
    v_shields := v_shields + 1;
    UPDATE public.profiles
    SET gems_balance = v_new_balance, extra_shields = v_shields, updated_at = now()
    WHERE id = v_uid;
  ELSE
    UPDATE public.profiles
    SET gems_balance = v_new_balance, updated_at = now()
    WHERE id = v_uid;
    INSERT INTO public.user_inventory (user_id, sku) VALUES (v_uid, p_sku);
  END IF;

  INSERT INTO public.gem_ledger (user_id, delta, balance_after, reason, idempotency_key, meta)
  VALUES (
    v_uid,
    -v_item.gem_price,
    v_new_balance,
    'shop_purchase',
    'shop:' || v_uid::text || ':' || p_idempotency_key,
    jsonb_build_object('sku', p_sku, 'category', v_item.category)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'sku', p_sku,
    'gemsBalance', v_new_balance,
    'extraShields', v_shields
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_update_passport_loadout(
  p_handle text DEFAULT NULL,
  p_signet text DEFAULT NULL,
  p_felt text DEFAULT NULL,
  p_fx text DEFAULT NULL,
  p_frame text DEFAULT NULL,
  p_title text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_handle text;
  v_signet text;
  v_felt text;
  v_fx text;
  v_frame text;
  v_title text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_handle := v_profile.handle;
  IF p_handle IS NOT NULL AND char_length(trim(p_handle)) >= 3 THEN
    v_handle := upper(regexp_replace(trim(p_handle), '[^A-Za-z0-9_-]+', '-', 'g'));
    v_handle := left(v_handle, 18);
  END IF;

  v_signet := v_profile.signet;
  IF p_signet IS NOT NULL THEN
    IF p_signet IN ('◈', '#', 'A', 'K', '*', '8', 'O', '+', '6') THEN
      v_signet := p_signet;
    ELSIF p_signet = '♛' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'signet_crown') THEN
      v_signet := p_signet;
    ELSIF p_signet = '✦' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'signet_nova') THEN
      v_signet := p_signet;
    ELSIF p_signet = '»' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'signet_bolt') THEN
      v_signet := p_signet;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  v_felt := v_profile.equipped_felt;
  IF p_felt IS NOT NULL THEN
    IF p_felt IN ('obsidian', 'emerald', 'amber', 'paper') THEN
      v_felt := p_felt;
    ELSIF p_felt IN ('crimson_velvet', 'midnight_blueprint', 'gilded_obsidian', 'royal_violet')
      AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = ('felt_' || p_felt)) THEN
      v_felt := p_felt;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  v_fx := v_profile.equipped_fx;
  IF p_fx IS NOT NULL THEN
    IF p_fx = 'default' THEN
      v_fx := 'default';
    ELSIF p_fx IN ('solar_flare', 'cyber_cascade', 'synth_arc')
      AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = ('fx_' || p_fx)) THEN
      v_fx := p_fx;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  v_frame := v_profile.equipped_frame;
  IF p_frame IS NOT NULL THEN
    IF p_frame = 'default' THEN
      v_frame := 'default';
    ELSIF p_frame IN ('double_gold', 'crown_sigil')
      AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = ('frame_' || p_frame)) THEN
      v_frame := p_frame;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  v_title := v_profile.equipped_title;
  IF p_title IS NOT NULL THEN
    IF p_title = '' THEN
      v_title := NULL;
    ELSIF p_title = 'PARLOR SHARK' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'title_parlor_shark') THEN
      v_title := p_title;
    ELSIF p_title = 'THE ARCHITECT' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'title_architect') THEN
      v_title := p_title;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  UPDATE public.profiles
  SET handle = v_handle,
      signet = v_signet,
      equipped_felt = v_felt,
      equipped_fx = v_fx,
      equipped_frame = v_frame,
      equipped_title = v_title,
      updated_at = now()
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'handle', v_handle,
    'signet', v_signet,
    'felt', v_felt,
    'fx', v_fx,
    'frame', v_frame,
    'title', v_title
  );
END;
$$;

-- 8. Server-Verified Settlement RPCs (Granted ONLY to service_role — never callable directly by browsers!)
CREATE OR REPLACE FUNCTION public.rpc_settle_verified_match(
  p_match_id uuid,
  p_user_id uuid,
  p_game_id text,
  p_mode text,
  p_outcome text,
  p_score bigint,
  p_seed text,
  p_duration_sec integer,
  p_gems_reward integer,
  p_elo_delta integer DEFAULT 0,
  p_daily_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_new_balance integer;
  v_daily_gems_today integer;
  v_effective_gems integer := GREATEST(0, COALESCE(p_gems_reward, 0));
  v_streak integer;
  v_best_streak integer;
  v_last_daily date;
  v_last_shield date;
  v_shields integer;
  v_gap integer;
  v_reason text := CASE WHEN p_mode = 'daily' THEN 'daily_clear' ELSE 'match_win' END;
BEGIN
  -- Single-use match ticket enforcement
  INSERT INTO public.match_receipts (
    match_id, user_id, game_id, mode, outcome, score, seed, duration_sec, gems_awarded, elo_delta
  ) VALUES (
    p_match_id, p_user_id, p_game_id, p_mode, p_outcome, p_score, p_seed, GREATEST(0, p_duration_sec), 0, COALESCE(p_elo_delta, 0)
  )
  ON CONFLICT (match_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT gems_balance INTO v_new_balance FROM public.profiles WHERE id = p_user_id;
    RETURN jsonb_build_object('ok', true, 'duplicate', true, 'gemsAwarded', 0, 'gemsBalance', COALESCE(v_new_balance, 0));
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  -- Enforce strict daily Gem earn cap (max 250 Gems/UTC day from matches, excl. bounties/welcome)
  IF v_effective_gems > 0 THEN
    SELECT COALESCE(SUM(delta), 0) INTO v_daily_gems_today
    FROM public.gem_ledger
    WHERE user_id = p_user_id
      AND delta > 0
      AND reason IN ('match_win', 'daily_clear')
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    v_effective_gems := LEAST(v_effective_gems, GREATEST(0, 250 - v_daily_gems_today));
  END IF;

  v_new_balance := v_profile.gems_balance + v_effective_gems;
  v_streak := v_profile.daily_streak;
  v_best_streak := v_profile.best_daily_streak;
  v_last_daily := v_profile.last_daily_date;
  v_last_shield := v_profile.last_shield_date;
  v_shields := v_profile.extra_shields;

  -- Server-verified Daily streak & Extra Shield protection
  IF p_mode = 'daily' AND p_daily_date IS NOT NULL AND (p_outcome = 'win' OR COALESCE(p_score, 0) > 0) THEN
    IF v_last_daily IS NULL OR p_daily_date > v_last_daily THEN
      IF v_last_daily IS NOT NULL THEN
        v_gap := p_daily_date - v_last_daily;
        IF v_gap = 1 THEN
          v_streak := v_streak + 1;
        ELSIF v_gap = 2 AND v_streak > 0 THEN
          IF v_last_shield IS NULL OR (p_daily_date - v_last_shield) >= 7 THEN
            v_streak := v_streak + 1;
            v_last_shield := p_daily_date;
          ELSIF v_shields > 0 THEN
            v_streak := v_streak + 1;
            v_shields := v_shields - 1;
            v_last_shield := p_daily_date;
          ELSE
            v_streak := 1;
          END IF;
        ELSE
          v_streak := 1;
        END IF;
      ELSE
        v_streak := 1;
      END IF;
      v_best_streak := GREATEST(v_best_streak, v_streak);
      v_last_daily := p_daily_date;
    END IF;

    IF p_score IS NOT NULL AND p_score >= 0 THEN
      INSERT INTO public.daily_leaderboard (date_key, game_id, user_id, handle, signet, frame, best_score, won)
      VALUES (p_daily_date, p_game_id, p_user_id, v_profile.handle, v_profile.signet, v_profile.equipped_frame, p_score, (p_outcome = 'win'))
      ON CONFLICT (date_key, game_id, user_id) DO UPDATE SET
        handle = EXCLUDED.handle,
        signet = EXCLUDED.signet,
        frame = EXCLUDED.frame,
        best_score = GREATEST(public.daily_leaderboard.best_score, EXCLUDED.best_score),
        won = public.daily_leaderboard.won OR EXCLUDED.won,
        updated_at = now();
    END IF;
  END IF;

  UPDATE public.profiles
  SET gems_balance = v_new_balance,
      total_wins = total_wins + CASE WHEN p_outcome = 'win' THEN 1 ELSE 0 END,
      total_played = total_played + 1,
      elo_rating = GREATEST(100, LEAST(4000, elo_rating + COALESCE(p_elo_delta, 0))),
      ranked_wins = ranked_wins + CASE WHEN p_mode = 'duel_online' AND p_outcome = 'win' THEN 1 ELSE 0 END,
      ranked_losses = ranked_losses + CASE WHEN p_mode = 'duel_online' AND p_outcome = 'loss' THEN 1 ELSE 0 END,
      ranked_draws = ranked_draws + CASE WHEN p_mode = 'duel_online' AND p_outcome = 'draw' THEN 1 ELSE 0 END,
      daily_streak = v_streak,
      best_daily_streak = v_best_streak,
      last_daily_date = v_last_daily,
      last_shield_date = v_last_shield,
      extra_shields = v_shields,
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.user_game_stats (user_id, game_id, wins, losses, draws, played, current_streak, best_streak, best_score, last_score, updated_at)
  VALUES (
    p_user_id,
    p_game_id,
    CASE WHEN p_outcome = 'win' THEN 1 ELSE 0 END,
    CASE WHEN p_outcome = 'loss' THEN 1 ELSE 0 END,
    CASE WHEN p_outcome = 'draw' THEN 1 ELSE 0 END,
    1,
    CASE WHEN p_outcome = 'win' THEN 1 ELSE 0 END,
    CASE WHEN p_outcome = 'win' THEN 1 ELSE 0 END,
    p_score,
    p_score,
    now()
  )
  ON CONFLICT (user_id, game_id) DO UPDATE SET
    wins = public.user_game_stats.wins + EXCLUDED.wins,
    losses = public.user_game_stats.losses + EXCLUDED.losses,
    draws = public.user_game_stats.draws + EXCLUDED.draws,
    played = public.user_game_stats.played + 1,
    current_streak = CASE
      WHEN p_outcome = 'win' THEN public.user_game_stats.current_streak + 1
      WHEN p_outcome = 'loss' THEN 0
      ELSE public.user_game_stats.current_streak
    END,
    best_streak = GREATEST(
      public.user_game_stats.best_streak,
      CASE WHEN p_outcome = 'win' THEN public.user_game_stats.current_streak + 1 ELSE public.user_game_stats.current_streak END
    ),
    best_score = CASE
      WHEN EXCLUDED.best_score IS NULL THEN public.user_game_stats.best_score
      WHEN public.user_game_stats.best_score IS NULL THEN EXCLUDED.best_score
      ELSE GREATEST(public.user_game_stats.best_score, EXCLUDED.best_score)
    END,
    last_score = COALESCE(EXCLUDED.last_score, public.user_game_stats.last_score),
    updated_at = now();

  IF v_effective_gems > 0 THEN
    UPDATE public.match_receipts SET gems_awarded = v_effective_gems WHERE match_id = p_match_id;
    INSERT INTO public.gem_ledger (user_id, delta, balance_after, reason, idempotency_key, meta)
    VALUES (
      p_user_id,
      v_effective_gems,
      v_new_balance,
      v_reason,
      'match:' || p_match_id::text,
      jsonb_build_object('gameId', p_game_id, 'mode', p_mode, 'outcome', p_outcome)
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'gemsAwarded', v_effective_gems,
    'gemsBalance', v_new_balance,
    'dailyStreak', v_streak,
    'extraShields', v_shields
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_claim_bounty(
  p_user_id uuid,
  p_week_key text,
  p_bounty_id text,
  p_gem_reward integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance integer;
  v_new_balance integer;
  v_idem text := 'bounty:' || p_user_id::text || ':' || p_week_key || ':' || p_bounty_id;
BEGIN
  IF p_gem_reward IS NULL OR p_gem_reward <= 0 OR p_gem_reward > 250 THEN
    RAISE EXCEPTION 'INVALID_REWARD';
  END IF;

  INSERT INTO public.bounty_claims (user_id, week_key, bounty_id, gems_awarded)
  VALUES (p_user_id, p_week_key, p_bounty_id, p_gem_reward)
  ON CONFLICT (user_id, week_key, bounty_id) DO NOTHING;

  IF NOT FOUND THEN
    SELECT gems_balance INTO v_balance FROM public.profiles WHERE id = p_user_id;
    RETURN jsonb_build_object('ok', true, 'alreadyClaimed', true, 'gemsAwarded', 0, 'gemsBalance', COALESCE(v_balance, 0));
  END IF;

  SELECT gems_balance INTO v_balance FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  v_new_balance := v_balance + p_gem_reward;

  UPDATE public.profiles SET gems_balance = v_new_balance, updated_at = now() WHERE id = p_user_id;
  INSERT INTO public.gem_ledger (user_id, delta, balance_after, reason, idempotency_key, meta)
  VALUES (p_user_id, p_gem_reward, v_new_balance, 'bounty_claim', v_idem, jsonb_build_object('weekKey', p_week_key, 'bountyId', p_bounty_id));

  RETURN jsonb_build_object('ok', true, 'gemsAwarded', p_gem_reward, 'gemsBalance', v_new_balance);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_merge_guest_welcome(
  p_user_id uuid,
  p_grant_welcome boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_bonus integer := 0;
  v_new_balance integer;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  IF v_profile.guest_migrated_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'alreadyMigrated', true, 'gemsAwarded', 0, 'gemsBalance', v_profile.gems_balance);
  END IF;

  IF p_grant_welcome THEN
    v_bonus := 60;
  END IF;
  v_new_balance := v_profile.gems_balance + v_bonus;

  UPDATE public.profiles
  SET guest_migrated_at = now(),
      gems_balance = v_new_balance,
      updated_at = now()
  WHERE id = p_user_id;

  IF v_bonus > 0 THEN
    INSERT INTO public.gem_ledger (user_id, delta, balance_after, reason, idempotency_key, meta)
    VALUES (p_user_id, v_bonus, v_new_balance, 'welcome_bonus', 'welcome:' || p_user_id::text, '{}'::jsonb)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('ok', true, 'gemsAwarded', v_bonus, 'gemsBalance', v_new_balance);
END;
$$;

-- Strict RPC Execute Grants (explicitly revoke Supabase default anon/authenticated grants)
REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_get_leaderboards(date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_leaderboards(date, text) TO anon, authenticated, service_role;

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
