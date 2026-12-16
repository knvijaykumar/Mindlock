-- MINDLOCK Phase 10: Updated Session Policy RPCs
-- Execute this file once in Supabase SQL Editor.
-- Policy:
--   1. Never automatically replace an existing team session on login.
--   2. Network outages (> 2 min) never destroy or lock an active team's session.
--   3. Only tab-switch/manual lockout or organiser recovery releases a session.
--   4. Preserves all validation, scoring, attempt limits, screenshot limits, and permissions.

-- 1. create_team_session_atomic: never replace an existing session row
CREATE OR REPLACE FUNCTION public.create_team_session_atomic(
  p_team_id uuid,
  p_session_token_hash text,
  p_expires_at timestamptz,
  p_ip_address text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team record;
  v_session record;
  v_now timestamptz := now();
BEGIN
  SELECT id, team_code, team_name, status
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_FOUND');
  END IF;

  IF v_team.status NOT IN ('registered', 'active') THEN
    INSERT INTO public.session_logs (
      team_id, event_type, description, created_at, ip_address, user_agent
    ) VALUES (
      v_team.id, 'login_blocked', 'Login blocked: team status is ' || v_team.status, v_now, p_ip_address, p_user_agent
    );

    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_ELIGIBLE');
  END IF;

  SELECT id
  INTO v_session
  FROM public.sessions
  WHERE team_id = v_team.id
  FOR UPDATE;

  -- Never auto-replace an existing session; require organiser unlock to release it.
  IF FOUND THEN
    INSERT INTO public.session_logs (
      team_id, event_type, description, created_at, ip_address, user_agent
    ) VALUES (
      v_team.id, 'login_blocked_active_session', 'Login blocked: team already has an active session', v_now, p_ip_address, p_user_agent
    );

    RETURN jsonb_build_object('ok', false, 'code', 'ACTIVE_SESSION_EXISTS');
  END IF;

  INSERT INTO public.sessions (
    team_id, session_token_hash, expires_at, last_heartbeat_at, created_at
  ) VALUES (
    v_team.id, p_session_token_hash, p_expires_at, v_now, v_now
  );

  IF v_team.status = 'registered' THEN
    UPDATE public.teams SET status = 'active' WHERE id = v_team.id;
  END IF;

  INSERT INTO public.session_logs (
    team_id, event_type, description, created_at, ip_address, user_agent
  ) VALUES (
    v_team.id, 'login_success', 'Team logged in successfully', v_now, p_ip_address, p_user_agent
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'team_code', v_team.team_code,
    'team_name', v_team.team_name,
    'expires_at', p_expires_at
  );
END;
$$;

-- 2. heartbeat_session_atomic: never auto-lock on network outage
CREATE OR REPLACE FUNCTION public.heartbeat_session_atomic(
  p_session_token_hash text,
  p_new_expires_at timestamptz,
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
  v_now timestamptz := now();
BEGIN
  SELECT id, team_id
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SESSION');
  END IF;

  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  IF NOT FOUND OR v_team.status <> 'active' THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_ACTIVE');
  END IF;

  UPDATE public.sessions
  SET
    last_heartbeat_at = v_now,
    expires_at = p_new_expires_at
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'last_heartbeat_at', v_now,
    'expires_at', p_new_expires_at
  );
END;
$$;

-- 3. submit_answer_atomic: preserve active session across network reconnects
CREATE OR REPLACE FUNCTION public.submit_answer_atomic(
  p_session_token_hash text,
  p_level_id text,
  p_answer text,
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
  v_level record;
  v_question record;
  v_attempt_count int;
  v_already_solved boolean;
  v_max_attempts int;
  v_attempt_number int;
  v_is_correct boolean;
  v_level_marks int;
  v_marks_awarded int;
  v_now timestamptz := now();
BEGIN
  SELECT id, team_id
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SESSION');
  END IF;

  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  IF NOT FOUND OR v_team.status <> 'active' THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_ACTIVE');
  END IF;

  IF p_level_id NOT IN ('L1', 'L2', 'L3') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_LEVEL');
  END IF;

  SELECT level_id, start_time, end_time, is_active, max_attempts
  INTO v_level
  FROM public.level_settings
  WHERE level_id = p_level_id
  FOR SHARE;

  IF NOT FOUND OR v_level.is_active IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LEVEL_NOT_ACTIVE');
  END IF;

  IF v_now < v_level.start_time THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LEVEL_NOT_OPEN');
  END IF;

  IF v_now > v_level.end_time THEN
    RETURN jsonb_build_object('ok', false, 'code', 'LEVEL_CLOSED');
  END IF;

  SELECT correct_answer
  INTO v_question
  FROM public.level_questions
  WHERE level_id = p_level_id
  FOR SHARE;

  IF NOT FOUND OR v_question.correct_answer IS NULL OR btrim(v_question.correct_answer) = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'QUESTION_NOT_CONFIGURED');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_team.id::text || ':' || p_level_id));

  SELECT
    count(*)::int,
    COALESCE(bool_or(is_correct), false)
  INTO v_attempt_count, v_already_solved
  FROM public.submissions
  WHERE team_id = v_team.id
    AND level_id = p_level_id;

  IF v_already_solved THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_SOLVED');
  END IF;

  v_max_attempts := LEAST(GREATEST(COALESCE(v_level.max_attempts, 5), 1), 5);
  IF v_attempt_count >= v_max_attempts THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_ATTEMPTS_REACHED');
  END IF;

  v_attempt_number := v_attempt_count + 1;
  v_is_correct := lower(btrim(p_answer)) = lower(btrim(v_question.correct_answer));

  v_level_marks := CASE p_level_id
    WHEN 'L1' THEN 30
    WHEN 'L2' THEN 40
    WHEN 'L3' THEN 30
    ELSE 0
  END;
  v_marks_awarded := CASE WHEN v_is_correct THEN v_level_marks ELSE 0 END;

  INSERT INTO public.submissions (
    team_id, level_id, answer, is_correct, marks_awarded, attempt_number, submitted_at
  ) VALUES (
    v_team.id, p_level_id, btrim(p_answer), v_is_correct, v_marks_awarded, v_attempt_number, v_now
  );

  INSERT INTO public.session_logs (
    team_id, event_type, description, created_at, ip_address, user_agent
  ) VALUES (
    v_team.id,
    'submission_recorded',
    'Submission for ' || p_level_id || ' attempt ' || v_attempt_number || ' (correct=' || v_is_correct::text || ')',
    v_now,
    p_ip_address,
    p_user_agent
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'level_id', p_level_id,
    'attempt_number', v_attempt_number,
    'attempts_remaining', GREATEST(v_max_attempts - v_attempt_number, 0),
    'is_correct', v_is_correct,
    'marks_awarded', v_marks_awarded
  );
END;
$$;

-- 4. register_screenshot_atomic: preserve active session across network reconnects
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
  SELECT id, team_id
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_SESSION');
  END IF;

  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  IF NOT FOUND OR v_team.status <> 'active' THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_ACTIVE');
  END IF;

  IF p_file_size_bytes < 1 OR p_file_size_bytes > 512000 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_FILE_SIZE');
  END IF;

  IF p_mime_type NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_MIME_TYPE');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_team.id::text || ':screenshots'));

  SELECT count(*)::int
  INTO v_count
  FROM public.team_screenshots
  WHERE team_id = v_team.id;

  IF v_count >= 2 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_SCREENSHOTS_REACHED');
  END IF;

  INSERT INTO public.team_screenshots (
    team_id, storage_path, file_size_bytes, mime_type, created_at
  ) VALUES (
    v_team.id, p_storage_path, p_file_size_bytes, p_mime_type, v_now
  )
  RETURNING id, team_id, storage_path, file_size_bytes, mime_type, created_at
  INTO v_row;

  INSERT INTO public.session_logs (
    team_id, event_type, description, created_at, ip_address, user_agent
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

-- Re-affirm service_role-only execution on all 4 RPCs
REVOKE ALL ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_screenshot_atomic(text, text, int, text, text, text) TO service_role;

