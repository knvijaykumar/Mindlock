-- MINDLOCK Phase 11: Server-Only Encrypted OAuth Token Storage
-- Execute this file once in Supabase SQL Editor.
-- Safe: RLS enabled with zero public policies; accessible only via service_role.

CREATE TABLE IF NOT EXISTS public.oauth_tokens (
  provider text PRIMARY KEY,
  encrypted_refresh_token text NOT NULL,
  updated_by uuid NULL REFERENCES public.admin_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.oauth_tokens ENABLE ROW LEVEL SECURITY;

