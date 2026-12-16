-- MINDLOCK Phase 9B: Hall & Event Operations Schema & Atomic RPCs
-- Execute this file once in Supabase SQL Editor.
-- Safe: additive changes only, preserves all existing data and Phase 1-9A functionality.

-- 1. Halls table (server-only, RLS enabled, no public policies)
CREATE TABLE IF NOT EXISTS public.halls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hall_name text NOT NULL UNIQUE,
  capacity int4 NULL CHECK (capacity IS NULL OR capacity >= 1),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.halls ENABLE ROW LEVEL SECURITY;

-- 2. Additive columns on teams
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS hall_id uuid NULL REFERENCES public.halls(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS checked_in boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS checked_in_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS qualification_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS final_rank int4 NULL,
  ADD COLUMN IF NOT EXISTS winner_declared_at timestamptz NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teams_qualification_status_check'
  ) THEN
    ALTER TABLE public.teams
      ADD CONSTRAINT teams_qualification_status_check
      CHECK (qualification_status IN ('pending', 'qualified', 'eliminated'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'teams_final_rank_check'
  ) THEN
    ALTER TABLE public.teams
      ADD CONSTRAINT teams_final_rank_check
      CHECK (final_rank IS NULL OR final_rank >= 1);
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS teams_final_rank_unique_idx
  ON public.teams (final_rank)
  WHERE final_rank IS NOT NULL;

-- 3. Additive columns on team_members
ALTER TABLE public.team_members
  ADD COLUMN IF NOT EXISTS present boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attendance_updated_at timestamptz NULL;

-- 4. Atomic Hall Assignment RPC
CREATE OR REPLACE FUNCTION public.assign_team_hall_atomic(
  p_team_id uuid,
  p_hall_id uuid,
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
  v_hall record;
  v_assigned_count int;
  v_prev_hall_id uuid;
  v_now timestamptz := now();
BEGIN
  -- Lock target hall first (if assigning) to serialize concurrent capacity checks.
  IF p_hall_id IS NOT NULL THEN
    SELECT id, hall_name, capacity, is_active
    INTO v_hall
    FROM public.halls
    WHERE id = p_hall_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'code', 'HALL_NOT_FOUND');
    END IF;

    IF v_hall.is_active IS NOT TRUE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'HALL_INACTIVE');
    END IF;
  END IF;

  SELECT id, team_code, hall_id
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_FOUND');
  END IF;

  v_prev_hall_id := v_team.hall_id;

  IF p_hall_id IS NOT NULL AND v_hall.capacity IS NOT NULL THEN
    SELECT count(*)::int
    INTO v_assigned_count
    FROM public.teams
    WHERE hall_id = p_hall_id
      AND id <> p_team_id;

    IF v_assigned_count >= v_hall.capacity THEN
      RETURN jsonb_build_object('ok', false, 'code', 'HALL_FULL');
    END IF;
  END IF;

  UPDATE public.teams
  SET hall_id = p_hall_id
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
    'hall_assigned',
    'Hall changed for ' || COALESCE(v_team.team_code, v_team.id::text)
      || ' from ' || COALESCE(v_prev_hall_id::text, 'none')
      || ' to ' || COALESCE(p_hall_id::text, 'none'),
    v_now,
    p_ip_address,
    p_user_agent,
    'assign_hall',
    p_admin_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'team_id', v_team.id,
    'hall_id', p_hall_id,
    'previous_hall_id', v_prev_hall_id
  );
END;
$$;

-- 5. Atomic Member Attendance Update RPC
CREATE OR REPLACE FUNCTION public.update_member_attendance_atomic(
  p_team_id uuid,
  p_member_id uuid,
  p_present boolean,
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
  v_member record;
  v_present_count int;
  v_total_count int;
  v_checked_in boolean;
  v_checked_in_at timestamptz;
  v_now timestamptz := now();
BEGIN
  SELECT id, team_code, checked_in, checked_in_at
  INTO v_team
  FROM public.teams
  WHERE id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_FOUND');
  END IF;

  SELECT id, member_name, present
  INTO v_member
  FROM public.team_members
  WHERE id = p_member_id
    AND team_id = p_team_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'MEMBER_NOT_FOUND');
  END IF;

  UPDATE public.team_members
  SET
    present = p_present,
    attendance_updated_at = v_now
  WHERE id = v_member.id;

  SELECT
    count(*)::int,
    count(*) FILTER (WHERE present = true)::int
  INTO v_total_count, v_present_count
  FROM public.team_members
  WHERE team_id = p_team_id;

  v_checked_in := v_present_count > 0;
  v_checked_in_at := CASE
    WHEN v_checked_in THEN COALESCE(v_team.checked_in_at, v_now)
    ELSE NULL
  END;

  UPDATE public.teams
  SET
    checked_in = v_checked_in,
    checked_in_at = v_checked_in_at
  WHERE id = p_team_id;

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
    p_team_id,
    'attendance_updated',
    'Attendance for ' || v_member.member_name || ': '
      || CASE WHEN v_member.present THEN 'present' ELSE 'absent' END
      || ' -> '
      || CASE WHEN p_present THEN 'present' ELSE 'absent' END,
    v_now,
    p_ip_address,
    p_user_agent,
    'update_attendance',
    p_admin_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'team_id', p_team_id,
    'member_id', v_member.id,
    'present', p_present,
    'checked_in', v_checked_in,
    'checked_in_at', v_checked_in_at,
    'present_count', v_present_count,
    'total_members', v_total_count
  );
END;
$$;

-- 6. Atomic Winner Declaration / Override RPC
CREATE OR REPLACE FUNCTION public.declare_winners_atomic(
  p_winners jsonb,
  p_confirm boolean,
  p_override boolean,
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
  v_existing_winners int;
  v_entry jsonb;
  v_team_id uuid;
  v_rank int;
  v_team record;
  v_seen_teams uuid[] := ARRAY[]::uuid[];
  v_seen_ranks int[] := ARRAY[]::int[];
  v_now timestamptz := now();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('mindlock_declare_winners'));

  IF p_confirm IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CONFIRMATION_REQUIRED');
  END IF;

  IF p_winners IS NULL OR jsonb_typeof(p_winners) <> 'array' OR jsonb_array_length(p_winners) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_WINNERS');
  END IF;

  SELECT count(*)::int INTO v_existing_winners
  FROM public.teams
  WHERE final_rank IS NOT NULL;

  IF v_existing_winners > 0 AND p_override IS NOT TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'WINNERS_ALREADY_DECLARED');
  END IF;

  -- Validate every entry before mutating anything.
  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_winners)
  LOOP
    v_team_id := (v_entry->>'teamId')::uuid;
    v_rank := (v_entry->>'rank')::int;

    IF v_team_id IS NULL OR v_rank IS NULL OR v_rank < 1 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'INVALID_WINNERS');
    END IF;

    IF v_team_id = ANY(v_seen_teams) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_TEAM');
    END IF;

    IF v_rank = ANY(v_seen_ranks) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'DUPLICATE_RANK');
    END IF;

    SELECT id, qualification_status
    INTO v_team
    FROM public.teams
    WHERE id = v_team_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_FOUND');
    END IF;

    IF v_team.qualification_status <> 'qualified' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'TEAM_NOT_QUALIFIED');
    END IF;

    v_seen_teams := array_append(v_seen_teams, v_team_id);
    v_seen_ranks := array_append(v_seen_ranks, v_rank);
  END LOOP;

  -- Clear previous ranks atomically before assigning new ranks.
  UPDATE public.teams
  SET final_rank = NULL, winner_declared_at = NULL
  WHERE final_rank IS NOT NULL;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_winners)
  LOOP
    v_team_id := (v_entry->>'teamId')::uuid;
    v_rank := (v_entry->>'rank')::int;

    UPDATE public.teams
    SET
      final_rank = v_rank,
      winner_declared_at = v_now
    WHERE id = v_team_id;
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
    NULL,
    CASE WHEN v_existing_winners > 0 THEN 'winners_overridden' ELSE 'winners_declared' END,
    'Declared ' || jsonb_array_length(p_winners)::text || ' winner position(s)',
    v_now,
    p_ip_address,
    p_user_agent,
    CASE WHEN v_existing_winners > 0 THEN 'override_winners' ELSE 'declare_winners' END,
    p_admin_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'code', 'OK',
    'overridden', v_existing_winners > 0,
    'count', jsonb_array_length(p_winners),
    'declared_at', v_now
  );
END;
$$;

-- Restrict RPC execution strictly to service_role.
REVOKE ALL ON FUNCTION public.assign_team_hall_atomic(uuid, uuid, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assign_team_hall_atomic(uuid, uuid, uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.assign_team_hall_atomic(uuid, uuid, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.assign_team_hall_atomic(uuid, uuid, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.update_member_attendance_atomic(uuid, uuid, boolean, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_member_attendance_atomic(uuid, uuid, boolean, uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.update_member_attendance_atomic(uuid, uuid, boolean, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.update_member_attendance_atomic(uuid, uuid, boolean, uuid, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.declare_winners_atomic(jsonb, boolean, boolean, uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.declare_winners_atomic(jsonb, boolean, boolean, uuid, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.declare_winners_atomic(jsonb, boolean, boolean, uuid, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.declare_winners_atomic(jsonb, boolean, boolean, uuid, text, text) TO service_role;

