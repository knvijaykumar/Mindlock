-- MINDLOCK Read-Only Supabase Schema Audit Script
-- Safe to run in Supabase SQL Editor: contains SELECT statements only.

-- 1. Table columns, data types, nullability, and defaults
SELECT
  table_name,
  column_name,
  data_type,
  udt_name,
  character_maximum_length,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  )
ORDER BY table_name, ordinal_position;

-- 2. Primary keys, foreign keys, unique, and check constraints
SELECT
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  kcu.column_name,
  ccu.table_name AS foreign_table_name,
  ccu.column_name AS foreign_column_name,
  cc.check_clause
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema = kcu.table_schema
LEFT JOIN information_schema.constraint_column_usage ccu
  ON tc.constraint_name = ccu.constraint_name
  AND tc.table_schema = ccu.table_schema
LEFT JOIN information_schema.check_constraints cc
  ON tc.constraint_name = cc.constraint_name
  AND tc.constraint_schema = cc.constraint_schema
WHERE tc.table_schema = 'public'
  AND tc.table_name IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  )
ORDER BY tc.table_name, tc.constraint_type, tc.constraint_name;

-- 3. Indexes
SELECT
  tablename AS table_name,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  )
ORDER BY tablename, indexname;

-- 4. Triggers on MINDLOCK tables
SELECT
  event_object_table AS table_name,
  trigger_name,
  action_timing,
  event_manipulation,
  action_statement
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  )
ORDER BY event_object_table, trigger_name, event_manipulation;

-- 5. RLS enabled status (public tables)
SELECT
  relname AS table_name,
  relrowsecurity AS rls_enabled,
  relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  )
ORDER BY c.relname;

-- 6. Existing RLS policies (public tables + storage.objects)
SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE (schemaname = 'public' AND tablename IN (
    'teams',
    'team_members',
    'sessions',
    'admin_users',
    'level_settings',
    'level_questions',
    'submissions',
    'session_logs',
    'team_screenshots'
  ))
  OR (schemaname = 'storage' AND tablename = 'objects')
ORDER BY schemaname, tablename, policyname;

-- 7. Storage bucket limits for mindlock-screenshots
SELECT
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
FROM storage.buckets
WHERE id = 'mindlock-screenshots';

