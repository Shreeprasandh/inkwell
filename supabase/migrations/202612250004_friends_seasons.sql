-- Inkwell Phase 6 Wave 6D: Friends / Rivals Roster (strictly private read + service_role RPC mutations)
SET statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.friendships (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, friend_id),
  CHECK (user_id <> friend_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_friend_id
  ON public.friendships (friend_id);

ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friendships FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "friendships_select_own" ON public.friendships;
CREATE POLICY "friendships_select_own"
  ON public.friendships FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE INSERT, UPDATE, DELETE ON public.friendships FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.rpc_list_friends(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((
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
        p.daily_streak AS "dailyStreak"
      FROM public.friendships f
      JOIN public.profiles p ON p.id = f.friend_id
      WHERE f.user_id = p_user_id
      ORDER BY p.elo_rating DESC, f.created_at DESC
      LIMIT 50
    ) t
  ), '[]'::jsonb);
$$;

CREATE OR REPLACE FUNCTION public.rpc_add_friend_by_code(p_user_id uuid, p_public_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := upper(trim(COALESCE(p_public_code, '')));
  v_target public.profiles%ROWTYPE;
  v_count integer;
BEGIN
  IF char_length(v_clean) < 4 THEN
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

  INSERT INTO public.friendships (user_id, friend_id)
  VALUES (p_user_id, v_target.id)
  ON CONFLICT (user_id, friend_id) DO NOTHING;

  RETURN jsonb_build_object(
    'ok', true,
    'friend', jsonb_build_object(
      'friendId', v_target.id,
      'handle', v_target.handle,
      'publicCode', v_target.public_code,
      'signet', v_target.signet,
      'equippedFrame', v_target.equipped_frame,
      'equippedTitle', v_target.equipped_title,
      'eloRating', v_target.elo_rating,
      'rankedWins', v_target.ranked_wins,
      'dailyStreak', v_target.daily_streak
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_remove_friend(p_user_id uuid, p_friend_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.friendships WHERE user_id = p_user_id AND friend_id = p_friend_id;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_list_friends(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_list_friends(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_add_friend_by_code(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_add_friend_by_code(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_remove_friend(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_remove_friend(uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
