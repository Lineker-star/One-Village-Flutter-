-- Security hardening: chat photos are visible to the two people in the chat only.
--
-- Before (20260730000000_chat_images_bucket.sql): the bucket was public (files served by URL to
-- anyone, bypassing RLS), "Anyone can view chat images" let anonymous callers list and read every
-- object, and any signed-in user could upload anywhere in the bucket.
--
-- Now:
--   * the bucket is private — files are only reachable through short-lived signed URLs, which the
--     app creates for the viewer (signing requires SELECT under RLS);
--   * a RESTRICTIVE policy limits every operation on chat-images objects to participants of the
--     chat whose id is the first path segment (uploads are stored as <chat_id>/<file>). Restrictive
--     policies are AND-ed with the existing permissive ones, so nothing needs to be dropped.
--
-- Old messages keep working: their media_url holds the former public URL, which the app converts
-- back to the object path and signs.

UPDATE storage.buckets
SET public = false,
    file_size_limit = 10485760,           -- 10 MB; the app compresses photos well below this
    allowed_mime_types = ARRAY['image/*']
WHERE id = 'chat-images';

CREATE OR REPLACE FUNCTION public.is_chat_participant(p_chat_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chats c
    WHERE c.id::text = p_chat_id
      AND (SELECT auth.uid()) IS NOT NULL
      AND (SELECT auth.uid()) IN (c.participant_one_id, c.participant_two_id)
  );
$$;

REVOKE ALL ON FUNCTION public.is_chat_participant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_chat_participant(text) TO anon, authenticated, service_role;

CREATE POLICY "Chat images are limited to chat participants" ON storage.objects
  AS RESTRICTIVE
  FOR ALL
  USING (bucket_id <> 'chat-images' OR public.is_chat_participant((storage.foldername(name))[1]))
  WITH CHECK (bucket_id <> 'chat-images' OR public.is_chat_participant((storage.foldername(name))[1]));
