-- Add a fixed, server-enforced quota for repeat AI photo moderation.
-- The generic helper remains unavailable to API roles; only this narrow wrapper
-- is callable with an authenticated user's JWT.

CREATE OR REPLACE FUNCTION public.check_user_action_limit(
  p_action_type text,
  p_max_actions integer,
  p_window_seconds integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_user_id uuid;
  v_action_count integer;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_action_type IS NULL
     OR p_action_type NOT IN (
       'listing',
       'message',
       'report',
       'photo_moderation',
       'photo_moderation_mod'
     )
     OR p_max_actions IS NULL
     OR p_max_actions < 1
     OR p_window_seconds IS NULL
     OR p_window_seconds < 1 THEN
    RAISE EXCEPTION 'Invalid rate limit parameters';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(v_user_id::text || ':' || p_action_type, 0)
  );

  SELECT count(*)::integer
    INTO v_action_count
    FROM public.user_action_limits
   WHERE user_id = v_user_id
     AND action_type = p_action_type
     AND created_at > now() - make_interval(secs => p_window_seconds);

  IF v_action_count >= p_max_actions THEN
    RETURN false;
  END IF;

  INSERT INTO public.user_action_limits (user_id, action_type)
  VALUES (v_user_id, p_action_type);

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_photo_moderation_limit()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF public.is_current_user_moderator() THEN
    RETURN public.check_user_action_limit('photo_moderation_mod', 30, 3600);
  END IF;

  RETURN public.check_user_action_limit('photo_moderation', 5, 3600);
END;
$function$;

REVOKE ALL ON FUNCTION public.consume_photo_moderation_limit() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_photo_moderation_limit() FROM anon;
REVOKE ALL ON FUNCTION public.consume_photo_moderation_limit() FROM service_role;
GRANT EXECUTE ON FUNCTION public.consume_photo_moderation_limit() TO authenticated;
