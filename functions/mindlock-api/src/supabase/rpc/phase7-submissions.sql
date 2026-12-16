-- MINDLOCK Phase 7: Atomic Submissions & Scoring RPC
-- Execute this file once in Supabase SQL Editor.
-- Safe: does not alter tables, drop data, or weaken RLS.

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
      v_team.id, 'session_expired_lockout', 'Session expired on submission; team locked', v_now, p_ip_address, p_user_agent
    );

    RETURN jsonb_build_object('ok', false, 'code', 'SESSION_EXPIRED');
  END IF;

  -- 4. Validate level ID and read level settings.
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

  -- 5. Load protected correct answer server-side.
  SELECT correct_answer
  INTO v_question
  FROM public.level_questions
  WHERE level_id = p_level_id
  FOR SHARE;

  IF NOT FOUND OR v_question.correct_answer IS NULL OR btrim(v_question.correct_answer) = '' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'QUESTION_NOT_CONFIGURED');
  END IF;

  -- 6. Serialize concurrent attempts for this (team_id, level_id).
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

  -- Enforce strict maximum of 5 attempts per team per level.
  v_max_attempts := LEAST(GREATEST(COALESCE(v_level.max_attempts, 5), 1), 5);
  IF v_attempt_count >= v_max_attempts THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_ATTEMPTS_REACHED');
  END IF;

  v_attempt_number := v_attempt_count + 1;
  v_is_correct := lower(btrim(p_answer)) = lower(btrim(v_question.correct_answer));

  -- All-or-nothing scoring: L1 = 30, L2 = 40, L3 = 30.
  v_level_marks := CASE p_level_id
    WHEN 'L1' THEN 30
    WHEN 'L2' THEN 40
    WHEN 'L3' THEN 30
    ELSE 0
  END;
  v_marks_awarded := CASE WHEN v_is_correct THEN v_level_marks ELSE 0 END;

  INSERT INTO public.submissions (
    team_id,
    level_id,
    answer,
    is_correct,
    marks_awarded,
    attempt_number,
    submitted_at
  ) VALUES (
    v_team.id,
    p_level_id,
    btrim(p_answer),
    v_is_correct,
    v_marks_awarded,
    v_attempt_number,
    v_now
  );

  -- Audit log (never logs raw tokens or correct answers).
  INSERT INTO public.session_logs (
    team_id,
    event_type,
    description,
    created_at,
    ip_address,
    user_agent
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

-- Lock down execution strictly to the backend service role.
REVOKE ALL ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.submit_answer_atomic(text, text, text, text, text) TO service_role;

