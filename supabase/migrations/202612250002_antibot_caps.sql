-- Inkwell Phase 6 Incremental Migration: Anti-Bot Win-Count Daily Cap (12 Gem Wins / UTC Day)
SET statement_timeout = '30s';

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
  v_daily_reward_count integer;
  v_effective_gems integer := GREATEST(0, COALESCE(p_gems_reward, 0));
  v_streak integer;
  v_best_streak integer;
  v_last_daily date;
  v_last_shield date;
  v_shields integer;
  v_gap integer;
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

  -- Enforce BOTH daily Gem cap (250/day) AND max 12 rewarded match entries/UTC day to neutralize bot grinding
  IF v_effective_gems > 0 THEN
    SELECT COALESCE(SUM(delta), 0), COUNT(*)
    INTO v_daily_gems_today, v_daily_reward_count
    FROM public.gem_ledger
    WHERE user_id = p_user_id
      AND delta > 0
      AND reason IN ('match_win', 'daily_clear')
      AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';

    IF v_daily_reward_count >= 12 THEN
      v_effective_gems := 0;
    ELSE
      v_effective_gems := LEAST(v_effective_gems, GREATEST(0, 250 - v_daily_gems_today));
    END IF;
  END IF;

  v_new_balance := v_profile.gems_balance + v_effective_gems;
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

REVOKE ALL ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_settle_verified_match(uuid, uuid, text, text, text, bigint, text, integer, integer, integer, date) TO service_role;
