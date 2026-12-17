-- Serialize account restoration against irreversible final deletion.
-- Once a due request is claimed, restoration is no longer offered; failed cleanup
-- remains retryable because "deleting" rows can be claimed again by the cron worker.

ALTER TABLE public.account_deletions
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'account_deletions_status_check'
      AND conrelid = 'public.account_deletions'::regclass
  ) THEN
    ALTER TABLE public.account_deletions
      ADD CONSTRAINT account_deletions_status_check
      CHECK (status IN ('pending', 'deleting'));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_account_deletion(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.account_deletions
     SET status = 'deleting'
   WHERE user_id = p_user_id
     AND scheduled_for <= now()
     AND status IN ('pending', 'deleting');

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid) FROM anon;
REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid) FROM authenticated;
REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid) FROM service_role;
GRANT EXECUTE ON FUNCTION public.claim_account_deletion(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.cancel_my_account_deletion()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_status text;
  v_scheduled_for timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN 'unauthenticated';
  END IF;

  DELETE FROM public.account_deletions
   WHERE user_id = auth.uid()
     AND status = 'pending'
     AND scheduled_for > now();

  IF FOUND THEN
    RETURN 'restored';
  END IF;

  SELECT status, scheduled_for
    INTO v_status, v_scheduled_for
    FROM public.account_deletions
   WHERE user_id = auth.uid();

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF v_status = 'deleting' THEN
    RETURN 'finalizing';
  END IF;

  IF v_scheduled_for <= now() THEN
    RETURN 'expired';
  END IF;

  RETURN 'not_restored';
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_my_account_deletion() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_my_account_deletion() FROM anon;
REVOKE ALL ON FUNCTION public.cancel_my_account_deletion() FROM service_role;
GRANT EXECUTE ON FUNCTION public.cancel_my_account_deletion() TO authenticated;

COMMENT ON COLUMN public.account_deletions.status IS
  'pending can be restored; deleting is an irreversible finalizer claim and remains retryable after partial failure.';


CREATE OR REPLACE FUNCTION public.schedule_my_account_deletion()
RETURNS TABLE(scheduled_for timestamptz, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
DECLARE
  v_scheduled_for timestamptz := now() + interval '30 days';
  v_status text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  INSERT INTO public.account_deletions(user_id, requested_at, scheduled_for, status)
  VALUES (auth.uid(), now(), v_scheduled_for, 'pending')
  ON CONFLICT (user_id) DO UPDATE
    SET requested_at = EXCLUDED.requested_at,
        scheduled_for = EXCLUDED.scheduled_for
    WHERE public.account_deletions.status = 'pending'
  RETURNING public.account_deletions.scheduled_for, public.account_deletions.status
       INTO v_scheduled_for, v_status;

  IF NOT FOUND THEN
    SELECT d.scheduled_for, d.status
      INTO v_scheduled_for, v_status
      FROM public.account_deletions AS d
     WHERE d.user_id = auth.uid();
  END IF;

  RETURN QUERY SELECT v_scheduled_for, v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.schedule_my_account_deletion() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.schedule_my_account_deletion() FROM anon;
REVOKE ALL ON FUNCTION public.schedule_my_account_deletion() FROM service_role;
GRANT EXECUTE ON FUNCTION public.schedule_my_account_deletion() TO authenticated;
