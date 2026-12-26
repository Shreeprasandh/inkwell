-- Inkwell Founder Account System (Locked strictly to kaizzcer@gmail.com)
-- Keeps real gems_balance, match_receipts, bounties, and Season XP intact with zero integer overflow,
-- auto-unlocks all current & future cosmetics, and grants unlimited Streak Shields.

SET statement_timeout = '30s';

-- 1. Add immutable server-managed Founder flag to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_founder boolean NOT NULL DEFAULT false;

-- 2. Internal server-only check against auth.users email (never exposed to browser RPC callers)
CREATE OR REPLACE FUNCTION public.is_founder_user(p_uid uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    WHERE u.id = p_uid
      AND lower(u.email) = 'kaizzcer@gmail.com'
  );
$$;

REVOKE ALL ON FUNCTION public.is_founder_user(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_founder_user(uuid) TO service_role;

-- 3. Backfill Founder status + unlock all existing catalog items for kaizzcer@gmail.com
UPDATE public.profiles p
SET is_founder = true,
    updated_at = now()
FROM auth.users u
WHERE u.id = p.id
  AND lower(u.email) = 'kaizzcer@gmail.com';

INSERT INTO public.user_inventory (user_id, sku)
SELECT p.id, c.sku
FROM public.profiles p
CROSS JOIN public.shop_catalog c
WHERE p.is_founder = true
  AND c.is_active = true
  AND c.is_coming_soon = false
  AND c.category <> 'gem_pack'
  AND c.category <> 'utility'
ON CONFLICT (user_id, sku) DO NOTHING;

-- 4. Auto-mark Founder on signup/trigger
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_suffix text := upper(substr(replace(NEW.id::text, '-', ''), 1, 4));
  v_raw_name text := COALESCE(NEW.raw_user_meta_data->>'name', NEW.raw_user_meta_data->>'full_name', 'INK-PLAYER');
  v_clean text;
  v_is_founder boolean := (lower(COALESCE(NEW.email, '')) = 'kaizzcer@gmail.com');
BEGIN
  v_clean := upper(regexp_replace(v_raw_name, '[^A-Za-z0-9_-]+', '-', 'g'));
  v_clean := trim(both '-' from v_clean);
  IF char_length(v_clean) < 3 THEN
    v_clean := 'INK-PLAYER';
  END IF;
  v_clean := left(v_clean, 12) || '-' || v_suffix;
  v_clean := left(v_clean, 18);

  INSERT INTO public.profiles (id, handle, public_code, is_founder)
  VALUES (NEW.id, v_clean, 'INK-' || v_suffix, v_is_founder)
  ON CONFLICT (id) DO UPDATE
    SET is_founder = public.profiles.is_founder OR EXCLUDED.is_founder;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user_profile() FROM PUBLIC, anon, authenticated;

-- 5. Founder-safe shop purchase RPC (free unlock + zero integer mutation)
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
  v_is_founder boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  IF p_idempotency_key IS NULL OR char_length(p_idempotency_key) < 8 THEN
    RAISE EXCEPTION 'INVALID_IDEMPOTENCY_KEY';
  END IF;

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

  SELECT gems_balance, extra_shields, is_founder INTO v_balance, v_shields, v_is_founder
  FROM public.profiles
  WHERE id = v_uid
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_is_founder := COALESCE(v_is_founder, false) OR public.is_founder_user(v_uid);

  IF v_item.category <> 'utility' THEN
    IF EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = p_sku) THEN
      IF v_is_founder THEN
        RETURN jsonb_build_object('ok', true, 'sku', p_sku, 'gemsBalance', v_balance, 'extraShields', v_shields, 'founder', true);
      END IF;
      RAISE EXCEPTION 'ALREADY_OWNED';
    END IF;
  END IF;

  IF v_is_founder THEN
    v_new_balance := v_balance;
    IF p_sku = 'utility_streak_shield' THEN
      v_shields := v_shields + 1;
    ELSE
      INSERT INTO public.user_inventory (user_id, sku) VALUES (v_uid, p_sku) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE public.profiles
    SET is_founder = true, extra_shields = v_shields, updated_at = now()
    WHERE id = v_uid;

    INSERT INTO public.gem_ledger (user_id, delta, balance_after, reason, idempotency_key, meta)
    VALUES (
      v_uid,
      0,
      v_new_balance,
      'founder_unlock',
      'shop:' || v_uid::text || ':' || p_idempotency_key,
      jsonb_build_object('sku', p_sku, 'category', v_item.category, 'founder', true)
    );

    RETURN jsonb_build_object(
      'ok', true,
      'sku', p_sku,
      'gemsBalance', v_new_balance,
      'extraShields', v_shields,
      'founder', true
    );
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

REVOKE ALL ON FUNCTION public.rpc_purchase_shop_item(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_purchase_shop_item(text, text) TO authenticated, service_role;

-- 6. Founder-futureproof Loadout RPC (allows current, future, and Founder-exclusive cosmetics for Founder only)
DROP FUNCTION IF EXISTS public.rpc_update_passport_loadout(text, text, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_update_passport_loadout(
  p_handle text DEFAULT NULL,
  p_signet text DEFAULT NULL,
  p_felt text DEFAULT NULL,
  p_fx text DEFAULT NULL,
  p_frame text DEFAULT NULL,
  p_title text DEFAULT NULL,
  p_sound_pack text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_is_founder boolean := false;
  v_handle text;
  v_signet text;
  v_felt text;
  v_fx text;
  v_frame text;
  v_title text;
  v_sound_pack text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROFILE_NOT_FOUND';
  END IF;

  v_is_founder := COALESCE(v_profile.is_founder, false) OR public.is_founder_user(v_uid);

  v_handle := v_profile.handle;
  IF p_handle IS NOT NULL AND char_length(trim(p_handle)) >= 3 THEN
    v_handle := upper(regexp_replace(trim(p_handle), '[^A-Za-z0-9_-]+', '-', 'g'));
    v_handle := left(v_handle, 18);
  END IF;

  v_signet := v_profile.signet;
  IF p_signet IS NOT NULL THEN
    IF p_signet IN ('◈', '#', 'A', 'K', '*', '8', 'O', '+', '6') THEN
      v_signet := p_signet;
    ELSIF v_is_founder AND p_signet IN ('♔', '♛', '✦', '»') THEN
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
    ELSIF v_is_founder AND p_felt ~ '^[a-z0-9_]{2,32}$' THEN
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
    ELSIF v_is_founder AND p_fx ~ '^[a-z0-9_]{2,32}$' THEN
      v_fx := p_fx;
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
    ELSIF v_is_founder AND (p_frame = 'founder_crest' OR p_frame ~ '^[a-z0-9_]{2,32}$') THEN
      v_frame := p_frame;
    ELSIF p_frame IN ('double_gold', 'crown_sigil', 'arcade_crt')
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
    ELSIF v_is_founder AND (p_title = 'FOUNDER' OR p_title ~ '^[A-Za-z0-9 _-]{2,24}$') THEN
      v_title := p_title;
    ELSIF p_title = 'PARLOR SHARK' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'title_parlor_shark') THEN
      v_title := p_title;
    ELSIF p_title = 'THE ARCHITECT' AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = 'title_architect') THEN
      v_title := p_title;
    ELSE
      RAISE EXCEPTION 'COSMETIC_NOT_OWNED';
    END IF;
  END IF;

  v_sound_pack := COALESCE(v_profile.equipped_sound_pack, 'standard');
  IF p_sound_pack IS NOT NULL THEN
    IF p_sound_pack = 'standard' THEN
      v_sound_pack := 'standard';
    ELSIF v_is_founder AND p_sound_pack ~ '^[a-z0-9_]{2,32}$' THEN
      v_sound_pack := p_sound_pack;
    ELSIF p_sound_pack IN ('mechanical', 'parlor_wood', 'chiptune_8bit')
      AND EXISTS (SELECT 1 FROM public.user_inventory WHERE user_id = v_uid AND sku = ('sound_' || p_sound_pack)) THEN
      v_sound_pack := p_sound_pack;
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
      equipped_sound_pack = v_sound_pack,
      is_founder = v_is_founder,
      updated_at = now()
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'handle', v_handle,
    'signet', v_signet,
    'felt', v_felt,
    'fx', v_fx,
    'frame', v_frame,
    'title', v_title,
    'soundPack', v_sound_pack,
    'isFounder', v_is_founder
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text, text) TO authenticated, service_role;

-- 7. Founder-safe match settlement (real gems/XP/ELO earn normally + unlimited Streak Shield protection)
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
  v_is_founder boolean := false;
  v_reason text := CASE WHEN p_mode = 'daily' THEN 'daily_clear' ELSE 'match_win' END;
BEGIN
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

  v_is_founder := COALESCE(v_profile.is_founder, false) OR public.is_founder_user(p_user_id);

  IF v_effective_gems > 0 THEN
    SELECT COALESCE(SUM(delta), 0) INTO v_daily_gems_today
    FROM public.gem_ledger
    WHERE user_id = p_user_id
      AND delta > 0
      AND reason IN ('match_win', 'daily_clear')
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    v_effective_gems := LEAST(v_effective_gems, GREATEST(0, 250 - v_daily_gems_today));
  END IF;

  v_new_balance := LEAST(2000000000, v_profile.gems_balance + v_effective_gems);
  v_streak := v_profile.daily_streak;
  v_best_streak := v_profile.best_daily_streak;
  v_last_daily := v_profile.last_daily_date;
  v_last_shield := v_profile.last_shield_date;
  v_shields := v_profile.extra_shields;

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
          ELSIF v_is_founder THEN
            v_streak := v_streak + 1;
            v_last_shield := p_daily_date;
          ELSIF v_shields > 0 THEN
            v_streak := v_streak + 1;
            v_shields := v_shields - 1;
            v_last_shield := p_daily_date;
          ELSE
            v_streak := 1;
          END IF;
        ELSIF v_is_founder AND v_streak > 0 THEN
          -- Unlimited Founder Streak Shield preserves streak across longer gaps too
          v_streak := v_streak + 1;
          v_last_shield := p_daily_date;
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
      is_founder = v_is_founder,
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
    'extraShields', v_shields,
    'isFounder', v_is_founder
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) TO service_role;

NOTIFY pgrst, 'reload schema';
