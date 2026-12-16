-- MINDLOCK Phase 8: Atomic Screenshot Registration RPC
-- Execute this file once in Supabase SQL Editor.
-- Safe: does not alter tables, drop data, or weaken RLS.

CREATE OR REPLACE FUNCTION public.register_screenshot_atomic(
  p_session_token_hash text,
  p_storage_path text,
  p_file_size_bytes int,
  p_mime_type text,
  p_ip_address text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session record;
  v_team record;
  v_count int;
  v_row record;
  v_now timestamptz := now();
BEGIN
  -- 1. Lock session row and verify token hash.
  SELECT id, team_id, expires_at
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SESSION');
  END IF;

  -- 2. Lock owning team row and check active status.
  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  IF NOT FOUND OR v_team.status <> 'active' THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_ACTIVE');
  END IF;

  -- 3. Check session expiry; if expired, lock team atomically.
  IF v_session.expires_at <= v_now THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    UPDATE public.teams SET status = 'locked' WHERE id = v_team.id;

    INSERT INTO public.session_logs (
      team_id, event_type, description, created_at, ip_address, user_agent
    ) VALUES (
      v_team.id, 'session_expired_lockout', 'Session expired during screenshot upload; team locked', v_now, p_ip_address, p_user_agent
    );

    RETURN jsonb_build_object('ok', false, 'code', 'SESSION_EXPIRED');
  END IF;

  -- 4. Validate file size and MIME type limits.
  IF p_file_size_bytes < 1 OR p_file_size_bytes > 512000 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_FILE_SIZE');
  END IF;

  IF p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_MIME_TYPE');
  END IF;

  -- 5. Serialize concurrent screenshot registrations per team.
  PERFORM pg_advisory_xact_lock(hashtext(v_team.id::text || ':screenshots'));

  SELECT count(*)::int
  INTO v_count
  FROM public.team_screenshots
  WHERE team_id = v_team.id;

  IF v_count >= 2 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_SCREENSHOTS_REACHED');
  END IF;

  INSERT INTO public.team_screenshots (
    team_id,
    storage_path,
    file_size_bytes,
    mime_type,
    created_at
  ) VALUES (
    v_team.id,
    p_storage_path,
    p_file_size_bytes,
    p_mime_type,
    v_now
  )
  RETURNING id, team_id, storage_path, file_size_bytes, mime_type, created_at
  INTO v_row;

  INSERT INTO public.session_logs (
    team_id,
    event_type,
    description,
    created_at,
    ip_address,
    user_agent
  ) VALUES (
    v_team.id,
    'screenshot_uploaded',
    'Uploaded screenshot (' || p_mime_type || ', ' || p_file_size_bytes::text || ' bytes)',
    v_now,
    p_ip_address,
    p_user_agent
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'id', v_row.id,
    'team_id', v_row.team_id,
    'storage_path', v_row.storage_path,
    'file_size_bytes', v_row.file_size_bytes,
    'mime_type', v_row.mime_type,
    'created_at', v_row.created_at,
    'screenshots_remaining', GREATEST(2 - (v_count + 1), 0)
  );
END;
$$;

-- Lock down execution strictly to the backend service role.
REVOKE ALL ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) TO service_role;

