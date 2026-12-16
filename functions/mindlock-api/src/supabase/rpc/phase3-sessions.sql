-- MINDLOCK Phase 3: Atomic Session Heartbeat & Lockout RPCs
-- Execute this file once in Supabase SQL Editor.
-- Safe: does not alter tables, drop data, or weaken RLS.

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
  -- 1. Lock the session row matching this token hash.
  SELECT id, team_id, expires_at
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_SESSION'
    );
  END IF;

  -- 2. Lock the owning team row.
  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  IF NOT FOUND OR v_team.status <> 'active' THEN
    DELETE FROM public.sessions WHERE id = v_session.id;
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'TEAM_NOT_ACTIVE'
    );
  END IF;

  -- 3. Check expiry: if expired, invalidate session and lock team atomically.
  IF v_session.expires_at <= v_now THEN
    DELETE FROM public.sessions WHERE id = v_session.id;

    UPDATE public.teams
    SET status = 'locked'
    WHERE id = v_team.id;

    INSERT INTO public.session_logs (
      team_id,
      event_type,
      description,
      created_at,
      ip_address,
      user_agent
    ) VALUES (
      v_team.id,
      'session_expired_lockout',
      'Session expired before heartbeat; team locked',
      v_now,
      p_ip_address,
      p_user_agent
    );

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'SESSION_EXPIRED'
    );
  END IF;

  -- 4. Renew heartbeat and expiry.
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

CREATE OR REPLACE FUNCTION public.lockout_session_atomic(
  p_session_token_hash text,
  p_reason text DEFAULT 'session_lockout',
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
  v_safe_reason text;
BEGIN
  -- 1. Lock the session row matching this token hash.
  SELECT id, team_id
  INTO v_session
  FROM public.sessions
  WHERE session_token_hash = p_session_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INVALID_SESSION'
    );
  END IF;

  -- 2. Lock the owning team row.
  SELECT id, status
  INTO v_team
  FROM public.teams
  WHERE id = v_session.team_id
  FOR UPDATE;

  -- 3. Invalidate the session immediately.
  DELETE FROM public.sessions WHERE id = v_session.id;

  -- 4. Lock the team unless it is already completed.
  IF FOUND AND v_team.status <> 'completed' THEN
    UPDATE public.teams
    SET status = 'locked'
    WHERE id = v_team.id;
  END IF;

  v_safe_reason := CASE
    WHEN p_reason IN ('tab_switch', 'refresh', 'pagehide', 'browser_close', 'manual_lockout')
      THEN p_reason
    ELSE 'session_lockout'
  END;

  -- 5. Record audit event (never stores raw tokens or hashes).
  IF FOUND THEN
    INSERT INTO public.session_logs (
      team_id,
      event_type,
      description,
      created_at,
      ip_address,
      user_agent
    ) VALUES (
      v_team.id,
      'session_lockout',
      'Session locked out: reason=' || v_safe_reason,
      v_now,
      p_ip_address,
      p_user_agent
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'reason', v_safe_reason
  );
END;
$$;

-- Lock down execution strictly to the backend service role.
REVOKE ALL ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.heartbeat_session_atomic(text, timestamptz, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.lockout_session_atomic(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lockout_session_atomic(text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.lockout_session_atomic(text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.lockout_session_atomic(text, text, text, text) TO service_role;

