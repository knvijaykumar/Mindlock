-- MINDLOCK Phase 2: Atomic Team Login & Single Active Session RPC
-- Execute this file once in Supabase SQL Editor.
-- Safe: does not alter tables, drop data, or weaken RLS.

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
  -- 1. Lock the team row to serialize concurrent login attempts for this team.
  SELECT id, team_code, team_name, status
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'TEAM_NOT_FOUND'
    );
  END IF;

  -- 2. Recheck eligibility while holding the row lock.
  IF v_team.status NOT IN ('registered', 'active') THEN
    INSERT INTO public.session_logs (
      team_id,
      event_type,
      description,
      created_at,
      ip_address,
      user_agent
    ) VALUES (
      v_team.id,
      'login_blocked',
      'Login blocked: team status is ' || v_team.status,
      v_now,
      p_ip_address,
      p_user_agent
    );

    RETURN jsonb_build_object(
      'ok', false,
      'code', 'TEAM_NOT_ELIGIBLE'
    );
  END IF;

  -- 3. Check for an existing session row for this team.
  SELECT id, expires_at
  INTO v_session
  FROM public.sessions
  WHERE team_id = v_team.id
  FOR UPDATE;

  IF FOUND THEN
    IF v_session.expires_at > v_now THEN
      INSERT INTO public.session_logs (
        team_id,
        event_type,
        description,
        created_at,
        ip_address,
        user_agent
      ) VALUES (
        v_team.id,
        'login_blocked_active_session',
        'Login blocked: team already has an active session',
        v_now,
        p_ip_address,
        p_user_agent
      );

      RETURN jsonb_build_object(
        'ok', false,
        'code', 'ACTIVE_SESSION_EXISTS'
      );
    END IF;

    -- Existing session is expired: remove it safely before inserting the new one.
    DELETE FROM public.sessions WHERE id = v_session.id;
  END IF;

  -- 4. Insert the new session (only the SHA-256 hash is stored).
  INSERT INTO public.sessions (
    team_id,
    session_token_hash,
    expires_at,
    last_heartbeat_at,
    created_at
  ) VALUES (
    v_team.id,
    p_session_token_hash,
    p_expires_at,
    v_now,
    v_now
  );

  -- 5. Transition registered -> active inside the same transaction.
  IF v_team.status = 'registered' THEN
    UPDATE public.teams
    SET status = 'active'
    WHERE id = v_team.id;
  END IF;

  -- 6. Audit successful login (never logs access codes or raw tokens).
  INSERT INTO public.session_logs (
    team_id,
    event_type,
    description,
    created_at,
    ip_address,
    user_agent
  ) VALUES (
    v_team.id,
    'login_success',
    'Team logged in successfully',
    v_now,
    p_ip_address,
    p_user_agent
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

-- Lock down execution strictly to the backend service role.
REVOKE ALL ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.create_team_session_atomic(uuid, text, timestamptz, text, text) TO service_role;

