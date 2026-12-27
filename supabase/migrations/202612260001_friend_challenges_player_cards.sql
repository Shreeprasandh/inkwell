-- Inkwell Phase 7: Direct Friend Challenges, Rivalry Card & Match History
SET statement_timeout = '30s';

-- 1. Live 1v1 Friend Duel Challenges (strictly mutual friends, 15m TTL)
CREATE TABLE IF NOT EXISTS public.friend_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_code text NOT NULL CHECK (room_code ~ '^[A-Z0-9-]{4,16}$'),
  game_id text NOT NULL CHECK (game_id ~ '^[a-z0-9-]{2,32}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sender_id, recipient_id),
  CHECK (sender_id <> recipient_id)
);

ALTER TABLE public.friend_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_challenges FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "friend_challenges_select_own" ON public.friend_challenges;
CREATE POLICY "friend_challenges_select_own"
  ON public.friend_challenges FOR SELECT TO authenticated
  USING (sender_id = (select auth.uid()) OR recipient_id = (select auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.friend_challenges FROM anon, authenticated;

-- 2. Send or replace a live friend challenge (must already be accepted mutual friends)
CREATE OR REPLACE FUNCTION public.rpc_send_friend_challenge(
  p_user_id uuid,
  p_recipient_id uuid,
  p_room_code text,
  p_game_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_room text := upper(regexp_replace(trim(COALESCE(p_room_code, '')), '[^A-Za-z0-9-]', '', 'g'));
  v_game text := lower(regexp_replace(trim(COALESCE(p_game_id, '')), '[^a-z0-9-]', '', 'g'));
  v_target public.profiles%ROWTYPE;
  v_id uuid;
  v_expires timestamptz := now() + interval '15 minutes';
BEGIN
  IF p_user_id IS NULL OR p_recipient_id IS NULL OR p_user_id = p_recipient_id THEN
    RAISE EXCEPTION 'INVALID_CHALLENGE_TARGET';
  END IF;
  IF char_length(v_room) < 4 OR char_length(v_room) > 16 THEN
    RAISE EXCEPTION 'INVALID_ROOM_CODE';
  END IF;
  IF char_length(v_game) < 2 OR char_length(v_game) > 32 THEN
    RAISE EXCEPTION 'INVALID_GAME_ID';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.friendships
    WHERE user_id = p_user_id AND friend_id = p_recipient_id AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION 'NOT_MUTUAL_FRIENDS';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_recipient_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  DELETE FROM public.friend_challenges
  WHERE expires_at <= now()
     OR (sender_id = p_user_id AND recipient_id = p_recipient_id);

  INSERT INTO public.friend_challenges (sender_id, recipient_id, room_code, game_id, status, expires_at)
  VALUES (p_user_id, p_recipient_id, v_room, v_game, 'pending', v_expires)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'ok', true,
    'challengeId', v_id,
    'roomCode', v_room,
    'gameId', v_game,
    'recipientHandle', v_target.handle,
    'expiresAt', v_expires
  );
END;
$$;

-- 3. Accept, decline, or cancel a friend challenge
CREATE OR REPLACE FUNCTION public.rpc_respond_friend_challenge(
  p_user_id uuid,
  p_challenge_id uuid,
  p_accept boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.friend_challenges%ROWTYPE;
BEGIN
  IF p_user_id IS NULL OR p_challenge_id IS NULL THEN
    RAISE EXCEPTION 'INVALID_CHALLENGE';
  END IF;

  SELECT * INTO v_row
  FROM public.friend_challenges
  WHERE id = p_challenge_id
    AND (recipient_id = p_user_id OR sender_id = p_user_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CHALLENGE_NOT_FOUND';
  END IF;

  IF v_row.status <> 'pending' OR v_row.expires_at <= now() THEN
    DELETE FROM public.friend_challenges WHERE id = v_row.id;
    RAISE EXCEPTION 'CHALLENGE_EXPIRED';
  END IF;

  IF p_accept THEN
    IF v_row.recipient_id <> p_user_id THEN
      RAISE EXCEPTION 'ONLY_RECIPIENT_CAN_ACCEPT';
    END IF;
    UPDATE public.friend_challenges SET status = 'accepted' WHERE id = v_row.id;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'accepted',
      'challengeId', v_row.id,
      'roomCode', v_row.room_code,
      'gameId', v_row.game_id
    );
  END IF;

  DELETE FROM public.friend_challenges WHERE id = v_row.id;
  RETURN jsonb_build_object('ok', true, 'status', 'declined', 'challengeId', v_row.id);
END;
$$;

-- 4. List active incoming & outgoing challenges for Passport
CREATE OR REPLACE FUNCTION public.rpc_list_challenges(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'incoming',
    COALESCE((
      SELECT jsonb_agg(row_to_json(inc))
      FROM (
        SELECT
          c.id AS "challengeId",
          c.sender_id AS "friendId",
          p.handle,
          p.public_code AS "publicCode",
          p.signet,
          p.equipped_frame AS "equippedFrame",
          p.is_founder AS "isFounder",
          p.elo_rating AS "eloRating",
          c.room_code AS "roomCode",
          c.game_id AS "gameId",
          c.expires_at AS "expiresAt",
          c.created_at AS "createdAt"
        FROM public.friend_challenges c
        JOIN public.profiles p ON p.id = c.sender_id
        WHERE c.recipient_id = p_user_id
          AND c.status = 'pending'
          AND c.expires_at > now()
        ORDER BY c.created_at DESC
        LIMIT 20
      ) inc
    ), '[]'::jsonb),
    'outgoing',
    COALESCE((
      SELECT jsonb_agg(row_to_json(outc))
      FROM (
        SELECT
          c.id AS "challengeId",
          c.recipient_id AS "friendId",
          p.handle,
          p.public_code AS "publicCode",
          p.signet,
          p.equipped_frame AS "equippedFrame",
          p.is_founder AS "isFounder",
          p.elo_rating AS "eloRating",
          c.room_code AS "roomCode",
          c.game_id AS "gameId",
          c.expires_at AS "expiresAt",
          c.created_at AS "createdAt"
        FROM public.friend_challenges c
        JOIN public.profiles p ON p.id = c.recipient_id
        WHERE c.sender_id = p_user_id
          AND c.status = 'pending'
          AND c.expires_at > now()
        ORDER BY c.created_at DESC
        LIMIT 20
      ) outc
    ), '[]'::jsonb)
  );
$$;

-- 5. Zero-PII Public Player Profile & Rivalry Card
CREATE OR REPLACE FUNCTION public.rpc_get_player_card(p_viewer_id uuid, p_target_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := regexp_replace(upper(trim(COALESCE(p_target_code, ''))), '^@+', '');
  v_target public.profiles%ROWTYPE;
  v_rel text := 'none';
  v_top_games jsonb;
  v_recent jsonb;
  v_h2h jsonb;
BEGIN
  IF char_length(v_clean) < 3 THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  SELECT * INTO v_target
  FROM public.profiles
  WHERE public_code = v_clean OR upper(handle) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;

  IF p_viewer_id IS NOT NULL THEN
    IF p_viewer_id = v_target.id THEN
      v_rel := 'self';
    ELSIF EXISTS (
      SELECT 1 FROM public.friendships
      WHERE user_id = p_viewer_id AND friend_id = v_target.id AND status = 'accepted'
    ) THEN
      v_rel := 'accepted';
    ELSIF EXISTS (
      SELECT 1 FROM public.friendships
      WHERE user_id = p_viewer_id AND friend_id = v_target.id AND status = 'pending'
    ) THEN
      v_rel := 'pending_out';
    ELSIF EXISTS (
      SELECT 1 FROM public.friendships
      WHERE user_id = v_target.id AND friend_id = p_viewer_id AND status = 'pending'
    ) THEN
      v_rel := 'pending_in';
    END IF;
  END IF;

  SELECT COALESCE((
    SELECT jsonb_agg(row_to_json(g))
    FROM (
      SELECT
        game_id AS "gameId",
        wins,
        losses,
        draws,
        played,
        best_streak AS "bestStreak",
        best_score AS "bestScore"
      FROM public.user_game_stats
      WHERE user_id = v_target.id
      ORDER BY played DESC, wins DESC, game_id ASC
      LIMIT 4
    ) g
  ), '[]'::jsonb) INTO v_top_games;

  SELECT COALESCE((
    SELECT jsonb_agg(row_to_json(m))
    FROM (
      SELECT
        match_id AS "matchId",
        game_id AS "gameId",
        mode,
        outcome,
        score,
        duration_sec AS "durationSec",
        elo_delta AS "eloDelta",
        settled_at AS "settledAt"
      FROM public.match_receipts
      WHERE user_id = v_target.id
      ORDER BY settled_at DESC
      LIMIT 8
    ) m
  ), '[]'::jsonb) INTO v_recent;

  IF p_viewer_id IS NOT NULL AND p_viewer_id <> v_target.id THEN
    SELECT jsonb_build_object(
      'wins', COUNT(*) FILTER (WHERE outcome = 'win'),
      'losses', COUNT(*) FILTER (WHERE outcome = 'loss'),
      'draws', COUNT(*) FILTER (WHERE outcome = 'draw'),
      'played', COUNT(*)
    )
    INTO v_h2h
    FROM public.match_receipts
    WHERE user_id = p_viewer_id AND opponent_id = v_target.id;
  ELSE
    v_h2h := jsonb_build_object('wins', 0, 'losses', 0, 'draws', 0, 'played', 0);
  END IF;

  RETURN jsonb_build_object(
    'profile', jsonb_build_object(
      'friendId', v_target.id,
      'handle', v_target.handle,
      'publicCode', v_target.public_code,
      'signet', v_target.signet,
      'equippedFrame', v_target.equipped_frame,
      'equippedTitle', v_target.equipped_title,
      'isFounder', v_target.is_founder,
      'gemsBalance', v_target.gems_balance,
      'eloRating', v_target.elo_rating,
      'rankedWins', v_target.ranked_wins,
      'rankedLosses', v_target.ranked_losses,
      'rankedDraws', v_target.ranked_draws,
      'totalWins', v_target.total_wins,
      'totalPlayed', v_target.total_played,
      'dailyStreak', v_target.daily_streak,
      'bestDailyStreak', v_target.best_daily_streak
    ),
    'friendshipStatus', v_rel,
    'topGames', v_top_games,
    'recentMatches', v_recent,
    'headToHead', v_h2h
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_send_friend_challenge(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_send_friend_challenge(uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_respond_friend_challenge(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_respond_friend_challenge(uuid, uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_list_challenges(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_list_challenges(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_get_player_card(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_get_player_card(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
