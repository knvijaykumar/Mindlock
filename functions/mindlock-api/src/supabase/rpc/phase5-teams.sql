-- MINDLOCK Phase 5: Atomic Team Registration & Credential Assignment RPCs
-- Execute this file once in Supabase SQL Editor.
-- Safe: does not alter tables, drop data, or weaken RLS.

CREATE OR REPLACE FUNCTION public.register_team_atomic(
  p_team_name text,
  p_leader_name text,
  p_leader_email text,
  p_member_count int,
  p_members jsonb,
  p_admin_id uuid,
  p_ip_address text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_team_count int;
  v_max_num int;
  v_next_num int;
  v_team_code text;
  v_team_id uuid;
  v_member jsonb;
  v_idx int := 0;
  v_now timestamptz := now();
BEGIN
  -- Serialize concurrent registrations to enforce the 120-team cap and unique sequential IDs.
  PERFORM pg_advisory_xact_lock(hashtext('mindlock_register_team'));

  IF p_member_count < 1 OR p_member_count > 4 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_MEMBER_COUNT');
  END IF;

  IF p_members IS NULL OR jsonb_typeof(p_members) <> 'array' OR jsonb_array_length(p_members) <> p_member_count THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_MEMBERS');
  END IF;

  SELECT count(*) INTO v_team_count FROM public.teams;
  IF v_team_count >= 120 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_TEAMS_REACHED');
  END IF;

  -- Generate next sequential Team ID (MIND-001 .. MIND-120) without reusing existing IDs.
  SELECT COALESCE(
    MAX(
      CASE
        WHEN team_code ~ '^MIND-[0-9]+$'
          THEN substring(team_code from '^MIND-([0-9]+)$')::int
        ELSE 0
      END
    ),
    0
  )
  INTO v_max_num
  FROM public.teams;

  v_next_num := v_max_num + 1;
  IF v_next_num > 120 THEN
    -- Fallback only if deleted gaps exist below 120 while total count < 120.
    SELECT s.num INTO v_next_num
    FROM generate_series(1, 120) AS s(num)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.teams t
      WHERE t.team_code = 'MIND-' || lpad(s.num::text, 3, '0')
    )
    ORDER BY s.num
    LIMIT 1;
  END IF;

  IF v_next_num IS NULL OR v_next_num > 120 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MAX_TEAMS_REACHED');
  END IF;

  v_team_code := 'MIND-' || lpad(v_next_num::text, 3, '0');

  INSERT INTO public.teams (
    team_name,
    team_code,
    access_code_hash,
    leader_name,
    leader_email,
    member_count,
    status,
    created_at
  ) VALUES (
    p_team_name,
    v_team_code,
    NULL,
    p_leader_name,
    p_leader_email,
    p_member_count,
    'registered',
    v_now
  )
  RETURNING id INTO v_team_id;

  FOR v_member IN SELECT value FROM jsonb_array_elements(p_members)
  LOOP
    v_idx := v_idx + 1;
    INSERT INTO public.team_members (
      team_id,
      member_name,
      member_email,
      role,
      created_at
    ) VALUES (
      v_team_id,
      btrim(COALESCE(v_member->>'member_name', v_member->>'name', '')),
      lower(btrim(COALESCE(v_member->>'member_email', v_member->>'email', ''))),
      CASE
        WHEN v_idx = 1 THEN 'leader'
        ELSE 'member'
      END,
      v_now
    );
  END LOOP;

  INSERT INTO public.session_logs (
    team_id,
    event_type,
    description,
    created_at,
    ip_address,
    user_agent,
    admin_action,
    admin_id
  ) VALUES (
    v_team_id,
    'team_registered',
    'Registered team ' || v_team_code,
    v_now,
    p_ip_address,
    p_user_agent,
    'register_team',
    p_admin_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'team', jsonb_build_object(
      'id', v_team_id,
      'team_code', v_team_code,
      'team_name', p_team_name,
      'leader_name', p_leader_name,
      'leader_email', p_leader_email,
      'member_count', p_member_count,
      'status', 'registered',
      'created_at', v_now
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_team_credentials_atomic(
  p_team_id uuid,
  p_access_code_hash text,
  p_reissue boolean,
  p_admin_id uuid,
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
  v_already_assigned boolean;
  v_now timestamptz := now();
BEGIN
  SELECT id, team_code, access_code_hash, status
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_FOUND');
  END IF;

  v_already_assigned := v_team.access_code_hash IS NOT NULL AND btrim(v_team.access_code_hash) <> '';

  IF v_already_assigned AND NOT COALESCE(p_reissue, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CREDENTIALS_ALREADY_ASSIGNED');
  END IF;

  UPDATE public.teams
  SET access_code_hash = p_access_code_hash
  WHERE id = v_team.id;

  INSERT INTO public.session_logs (
    team_id,
    event_type,
    description,
    created_at,
    ip_address,
    user_agent,
    admin_action,
    admin_id
  ) VALUES (
    v_team.id,
    CASE WHEN v_already_assigned THEN 'credentials_reissued' ELSE 'credentials_assigned' END,
    CASE
      WHEN v_already_assigned THEN 'Reissued access credentials for ' || COALESCE(v_team.team_code, v_team.id::text)
      ELSE 'Assigned access credentials for ' || COALESCE(v_team.team_code, v_team.id::text)
    END,
    v_now,
    p_ip_address,
    p_user_agent,
    CASE WHEN v_already_assigned THEN 'reissue_credentials' ELSE 'assign_credentials' END,
    p_admin_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'team_id', v_team.id,
    'team_code', v_team.team_code,
    'reissued', v_already_assigned
  );
END;
$$;

-- Lock down execution strictly to the backend service role.
REVOKE ALL ON FUNCTION public.register_team_atomic(text, text, text, int, jsonb, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.register_team_atomic(text, text, text, int, jsonb, uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.register_team_atomic(text, text, text, int, jsonb, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.register_team_atomic(text, text, text, int, jsonb, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.assign_team_credentials_atomic(uuid, text, boolean, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_team_credentials_atomic(uuid, text, boolean, uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.assign_team_credentials_atomic(uuid, text, boolean, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.assign_team_credentials_atomic(uuid, text, boolean, uuid, text, text) TO service_role;

