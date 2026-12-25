-- Inkwell Wave 7: Web Audio Sound Packs, Arcade CRT Frame & Instant Loadout RPC
SET statement_timeout = '30s';

-- 1. Add equipped_sound_pack to profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS equipped_sound_pack text NOT NULL DEFAULT 'standard';

-- 2. Extend shop_catalog category check to allow 'sound'
ALTER TABLE public.shop_catalog
  DROP CONSTRAINT IF EXISTS shop_catalog_category_check;

ALTER TABLE public.shop_catalog
  ADD CONSTRAINT shop_catalog_category_check
  CHECK (category IN ('felt', 'fx', 'frame', 'signet', 'title', 'sound', 'utility', 'gem_pack'));

-- 3. Seed new collectible Sound Packs & Phosphor CRT Frame (strictly zero emojis)
INSERT INTO public.shop_catalog (
  sku, category, title, description, gem_price, fiat_usd_cents, gem_grant, is_coming_soon, is_active, sort_order, meta
) VALUES
  (
    'sound_mechanical',
    'sound',
    'TACTILE KEYSWITCH SFX',
    'Crisp dual-click mechanical switches, PBT keycap thocks, and spring chimes across all 59 games.',
    130, NULL, NULL, false, true, 75, '{"soundPack":"mechanical"}'::jsonb
  ),
  (
    'sound_parlor_wood',
    'sound',
    'PARLOR WOOD & IVORY SFX',
    'Warm mahogany piece knocks, domino ivory clacks, and acoustic marimba fanfares.',
    150, NULL, NULL, false, true, 76, '{"soundPack":"parlor_wood"}'::jsonb
  ),
  (
    'sound_chiptune_8bit',
    'sound',
    '8-BIT FAMICOM CHIP SFX',
    'Retro 25% pulse-wave arpeggios, crisp hardware noise bursts, and classic coin fanfares.',
    170, NULL, NULL, false, true, 77, '{"soundPack":"chiptune_8bit"}'::jsonb
  ),
  (
    'frame_arcade_crt',
    'frame',
    '░[ PHOSPHOR CRT ]░',
    'Retro arcade marquee bracket frame displayed on receipts, lobbies & global boards.',
    140, NULL, NULL, false, true, 46, '{"frame":"arcade_crt"}'::jsonb
  )
ON CONFLICT (sku) DO UPDATE
SET category = EXCLUDED.category,
    title = EXCLUDED.title,
    description = EXCLUDED.description,
    gem_price = EXCLUDED.gem_price,
    is_coming_soon = EXCLUDED.is_coming_soon,
    is_active = EXCLUDED.is_active,
    sort_order = EXCLUDED.sort_order,
    meta = EXCLUDED.meta;

-- 4. Drop previous 6-arg overload so PostgREST sees one clean 7-arg signature
DROP FUNCTION IF EXISTS public.rpc_update_passport_loadout(text, text, text, text, text, text);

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
    'soundPack', v_sound_pack
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_passport_loadout(text, text, text, text, text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
