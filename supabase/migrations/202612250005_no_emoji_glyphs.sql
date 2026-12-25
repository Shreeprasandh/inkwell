-- Replace emoji glyph on signet_bolt with crisp monochrome ASCII twin-chevron (»)
SET statement_timeout = '30s';

UPDATE public.shop_catalog
SET title = '» VOLT SIGNET',
    description = 'Equippable twin-chevron glyph for 60fps arcade regulars.',
    meta = '{"glyph":"»"}'::jsonb
WHERE sku = 'signet_bolt';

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

REVOKE ALL ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
