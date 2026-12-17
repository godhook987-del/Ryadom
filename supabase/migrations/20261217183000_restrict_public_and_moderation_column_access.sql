-- Restrict public and ordinary authenticated reads to fields used by the site UI.
-- Moderation-only and conversation-link fields are served through narrowly scoped RPCs.

BEGIN;

REVOKE SELECT ON TABLE public.listings FROM anon, authenticated;
REVOKE SELECT (
  moderation_flags,
  moderation_level,
  moderation_checked_at,
  photo_review_status,
  photo_moderation_result,
  photo_moderation_checked_at
) ON TABLE public.listings FROM anon, authenticated;

GRANT SELECT (
  id,
  owner_id,
  category,
  subcategory,
  title,
  description,
  price,
  city,
  status,
  created_at,
  updated_at,
  bumped_at,
  photo_url,
  photo_urls
) ON TABLE public.listings TO anon, authenticated;

REVOKE SELECT ON TABLE public.reviews FROM anon, authenticated;
REVOKE SELECT (
  conversation_id,
  deal_status_reason,
  photo_paths
) ON TABLE public.reviews FROM anon, authenticated;

GRANT SELECT (
  id,
  listing_id,
  reviewer_id,
  reviewed_user_id,
  rating,
  comment,
  deal_status,
  seller_response,
  seller_response_at,
  created_at
) ON TABLE public.reviews TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_listing_moderation_details(p_listing_ids uuid[])
RETURNS TABLE (
  listing_id uuid,
  moderation_flags text[],
  moderation_level text,
  moderation_checked_at timestamptz,
  photo_review_status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_current_user_moderator() THEN
    RAISE EXCEPTION 'Доступ разрешён только модераторам';
  END IF;

  IF p_listing_ids IS NULL OR cardinality(p_listing_ids) > 100 THEN
    RAISE EXCEPTION 'Недопустимый список объявлений';
  END IF;

  RETURN QUERY
  SELECT l.id, l.moderation_flags, l.moderation_level,
         l.moderation_checked_at, l.photo_review_status
    FROM public.listings AS l
   WHERE l.id = ANY (p_listing_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.get_listing_moderation_details(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_listing_moderation_details(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_review_moderation_details(p_review_ids uuid[])
RETURNS TABLE (
  review_id uuid,
  conversation_id uuid,
  listing_id uuid,
  reviewer_id uuid,
  reviewed_user_id uuid,
  rating smallint,
  comment text,
  deal_status text,
  deal_status_reason text,
  photo_paths text[],
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth, private
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_current_user_moderator() THEN
    RAISE EXCEPTION 'Доступ разрешён только модераторам';
  END IF;

  IF p_review_ids IS NULL OR cardinality(p_review_ids) > 100 THEN
    RAISE EXCEPTION 'Недопустимый список отзывов';
  END IF;

  RETURN QUERY
  SELECT r.id, r.conversation_id, r.listing_id, r.reviewer_id,
         r.reviewed_user_id, r.rating, r.comment, r.deal_status,
         r.deal_status_reason, r.photo_paths, r.created_at
    FROM public.reviews AS r
    JOIN private.review_risk_flags AS f
      ON f.review_id = r.id
     AND f.status = 'pending'
   WHERE r.id = ANY (p_review_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.get_review_moderation_details(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_review_moderation_details(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.has_review_for_conversation(p_conversation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Необходимо войти в аккаунт.';
  END IF;

  RETURN EXISTS (
    SELECT 1
      FROM public.reviews AS r
     WHERE r.conversation_id = p_conversation_id
       AND r.reviewer_id = auth.uid()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.has_review_for_conversation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_review_for_conversation(uuid) TO authenticated;

COMMIT;
