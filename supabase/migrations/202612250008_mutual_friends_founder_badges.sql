-- Inkwell Phase 6 Wave 8: Mutual Friend Requests + Founder Badges & Balances on Friends/Leaderboards
SET statement_timeout = '30s';

-- 1. Add consent status to friendships ('pending' -> 'accepted')
ALTER TABLE public.friendships
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'friendships_status_check'
  ) THEN
    ALTER TABLE public.friendships
      ADD CONSTRAINT friendships_status_check CHECK (status IN ('pending', 'accepted'));
  END IF;
END $$;

-- Convert legacy unilateral rows to 'pending' requests; keep mutual pairs as 'accepted'
UPDATE public.friendships f
SET status = CASE
  WHEN EXISTS (
    SELECT 1
    FROM public.friendships rev
    WHERE rev.user_id = f.friend_id
      AND rev.friend_id = f.user_id
  ) THEN 'accepted'
  ELSE 'pending'
END;

DROP POLICY IF EXISTS "friendships_select_own" ON public.friendships;
CREATE POLICY "friendships_select_own"
  ON public.friendships FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) OR friend_id = (select auth.uid()));

-- 2. Return accepted mutual friends, incoming pending requests, and outgoing pending requests
CREATE OR REPLACE FUNCTION public.rpc_list_friends(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'friends',
    COALESCE((
      SELECT jsonb_agg(row_to_json(t))
      FROM (
        SELECT
          p.id AS "friendId",
          p.handle,
          p.public_code AS "publicCode",
          p.signet,
          p.equipped_frame AS "equippedFrame",
          p.equipped_title AS "equippedTitle",
          p.elo_rating AS "eloRating",
          p.ranked_wins AS "rankedWins",
          p.total_wins AS "totalWins",
          p.daily_streak AS "dailyStreak",
          p.is_founder AS "isFounder",
          p.gems_balance AS "gemsBalance",
          f.created_at AS "createdAt"
        FROM public.friendships f
        JOIN public.profiles p ON p.id = f.friend_id
        WHERE f.user_id = p_user_id
          AND f.status = 'accepted'
        ORDER BY p.is_founder DESC, p.elo_rating DESC, f.created_at DESC
        LIMIT 50
      ) t
    ), '[]'::jsonb),
    'incomingRequests',
    COALESCE((
      SELECT jsonb_agg(row_to_json(req_in))
      FROM (
        SELECT
          p.id AS "friendId",
          p.handle,
          p.public_code AS "publicCode",
          p.signet,
          p.equipped_frame AS "equippedFrame",
          p.equipped_title AS "equippedTitle",
          p.elo_rating AS "eloRating",
          p.ranked_wins AS "rankedWins",
          p.total_wins AS "totalWins",
          p.daily_streak AS "dailyStreak",
          p.is_founder AS "isFounder",
          p.gems_balance AS "gemsBalance",
          f.created_at AS "createdAt"
        FROM public.friendships f
        JOIN public.profiles p ON p.id = f.user_id
        WHERE f.friend_id = p_user_id
          AND f.status = 'pending'
        ORDER BY f.created_at DESC
        LIMIT 50
      ) req_in
    ), '[]'::jsonb),
    'outgoingRequests',
    COALESCE((
      SELECT jsonb_agg(row_to_json(req_out))
      FROM (
        SELECT
          p.id AS "friendId",
          p.handle,
          p.public_code AS "publicCode",
          p.signet,
          p.equipped_frame AS "equippedFrame",
          p.equipped_title AS "equippedTitle",
          p.elo_rating AS "eloRating",
          p.ranked_wins AS "rankedWins",
          p.total_wins AS "totalWins",
          p.daily_streak AS "dailyStreak",
          p.is_founder AS "isFounder",
          p.gems_balance AS "gemsBalance",
          f.created_at AS "createdAt"
        FROM public.friendships f
        JOIN public.profiles p ON p.id = f.friend_id
        WHERE f.user_id = p_user_id
          AND f.status = 'pending'
        ORDER BY f.created_at DESC
        LIMIT 50
      ) req_out
    ), '[]'::jsonb)
  );
$$;

-- 3. Send a friend request (auto-accepts if target already requested sender)
CREATE OR REPLACE FUNCTION public.rpc_add_friend_by_code(p_user_id uuid, p_public_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := regexp_replace(upper(trim(COALESCE(p_public_code, ''))), '^@+', '');
  v_target public.profiles%ROWTYPE;
  v_count integer;
  v_existing_status text;
  v_reverse_status text;
BEGIN
  IF char_length(v_clean) < 3 THEN
    RAISE EXCEPTION 'INVALID_CODE';
  END IF;

  SELECT COUNT(*) INTO v_count FROM public.friendships WHERE user_id = p_user_id;
  IF v_count >= 50 THEN
    RAISE EXCEPTION 'FRIEND_LIMIT_REACHED';
  END IF;

  SELECT * INTO v_target
  FROM public.profiles
  WHERE public_code = v_clean OR upper(handle) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PLAYER_NOT_FOUND';
  END IF;
  IF v_target.id = p_user_id THEN
    RAISE EXCEPTION 'CANNOT_ADD_SELF';
  END IF;

  SELECT status INTO v_existing_status
  FROM public.friendships
  WHERE user_id = p_user_id AND friend_id = v_target.id;

  IF v_existing_status = 'accepted' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'already_friends', 'handle', v_target.handle);
  END IF;
  IF v_existing_status = 'pending' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'already_pending', 'handle', v_target.handle);
  END IF;

  SELECT status INTO v_reverse_status
  FROM public.friendships
  WHERE user_id = v_target.id AND friend_id = p_user_id;

  IF v_reverse_status = 'pending' THEN
    UPDATE public.friendships
    SET status = 'accepted'
    WHERE user_id = v_target.id AND friend_id = p_user_id;

    INSERT INTO public.friendships (user_id, friend_id, status)
    VALUES (p_user_id, v_target.id, 'accepted')
    ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted';

    RETURN jsonb_build_object('ok', true, 'status', 'accepted', 'mutual', true, 'handle', v_target.handle);
  END IF;

  INSERT INTO public.friendships (user_id, friend_id, status)
  VALUES (p_user_id, v_target.id, 'pending')
  ON CONFLICT (user_id, friend_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'pending',
    'handle', v_target.handle,
    'publicCode', v_target.public_code
  );
END;
$$;

-- 4. Accept or decline an incoming pending friend request
CREATE OR REPLACE FUNCTION public.rpc_respond_friend_request(
  p_user_id uuid,
  p_requester_id uuid,
  p_accept boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF p_user_id IS NULL OR p_requester_id IS NULL OR p_user_id = p_requester_id THEN
    RAISE EXCEPTION 'INVALID_FRIEND_REQUEST';
  END IF;

  PERFORM 1
  FROM public.friendships
  WHERE user_id = p_requester_id
    AND friend_id = p_user_id
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REQUEST_NOT_FOUND';
  END IF;

  IF p_accept THEN
    SELECT COUNT(*) INTO v_count
    FROM public.friendships
    WHERE user_id = p_user_id AND status = 'accepted';
    IF v_count >= 50 THEN
      RAISE EXCEPTION 'FRIEND_LIMIT_REACHED';
    END IF;

    UPDATE public.friendships
    SET status = 'accepted'
    WHERE user_id = p_requester_id AND friend_id = p_user_id;

    INSERT INTO public.friendships (user_id, friend_id, status)
    VALUES (p_user_id, p_requester_id, 'accepted')
    ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted';

    RETURN jsonb_build_object('ok', true, 'status', 'accepted', 'requesterId', p_requester_id);
  END IF;

  DELETE FROM public.friendships
  WHERE user_id = p_requester_id
    AND friend_id = p_user_id
    AND status = 'pending';

  RETURN jsonb_build_object('ok', true, 'status', 'declined', 'requesterId', p_requester_id);
END;
$$;

-- 5. Remove friendship or cancel pending request mutually on both sides
CREATE OR REPLACE FUNCTION public.rpc_remove_friend(p_user_id uuid, p_friend_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.friendships
  WHERE (user_id = p_user_id AND friend_id = p_friend_id)
     OR (user_id = p_friend_id AND friend_id = p_user_id);
  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 6. Include is_founder & total_wins on public leaderboard payload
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
        SELECT handle, public_code, signet, equipped_frame, equipped_title, elo_rating, ranked_wins, total_wins, daily_streak, is_founder
        FROM public.profiles
        WHERE total_played > 0
        ORDER BY elo_rating DESC, ranked_wins DESC, total_wins DESC, created_at ASC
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

REVOKE ALL ON FUNCTION public.rpc_list_friends(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_list_friends(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_add_friend_by_code(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_add_friend_by_code(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_respond_friend_request(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_respond_friend_request(uuid, uuid, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_remove_friend(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_remove_friend(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_get_leaderboards(date, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_leaderboards(date, text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
