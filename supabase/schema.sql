-- ============================================================================
-- Medical Home Assistant (المساعد الطبي المنزلي) — Supabase PostgreSQL Schema
-- Version: v2.8.0-schema
-- Developer: Eng. Omar Al-Tabouni (المهندس عمر الطابوني)
-- Date: 2026-12-24
--
-- Scope:
--   1. User profiles & explicit cloud-sync consent
--   2. Family health profiles (multi-member conditions & allergies)
--   3. Scan history (idempotent migration from localStorage) & lab trends
--   4. Privacy-preserving visitor analytics (replaces visitors_log.json)
--   5. Strict Row-Level Security (RLS) policies & atomic RPC helpers
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared helper trigger: automatically update updated_at timestamps
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 1. USER PROFILES & CONSENT (auth.users 1:1)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id                     UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name              TEXT,
  elderly_mode           BOOLEAN NOT NULL DEFAULT FALSE,
  disclaimer_accepted_at TIMESTAMPTZ,
  cloud_sync_consent     BOOLEAN NOT NULL DEFAULT FALSE,
  consent_updated_at     TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Auto-create profile row when a new Supabase Auth user signs up
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data ->> 'full_name', ''))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 2. FAMILY HEALTH PROFILES (replaces localStorage user_patient_health_conditions)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.family_members (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name      TEXT NOT NULL CHECK (char_length(trim(display_name)) BETWEEN 1 AND 100),
  relation          TEXT NOT NULL DEFAULT 'self'
                    CHECK (relation IN ('self', 'parent', 'spouse', 'child', 'other')),
  birth_year        SMALLINT CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100),
  gender            TEXT NOT NULL DEFAULT 'unspecified'
                    CHECK (gender IN ('male', 'female', 'unspecified')),
  health_conditions TEXT[] NOT NULL DEFAULT '{}'
                    CHECK (
                      health_conditions <@ ARRAY[
                        'hypertension',
                        'diabetes',
                        'kidney',
                        'pregnancy',
                        'penicillin_allergy',
                        'nsaid_allergy',
                        'heart_disease'
                      ]::TEXT[]
                    ),
  allergies_notes   TEXT,
  is_default        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_family_members_owner
  ON public.family_members (owner_user_id);

-- Guarantee at most one default family member per user
CREATE UNIQUE INDEX IF NOT EXISTS uq_family_members_single_default
  ON public.family_members (owner_user_id)
  WHERE is_default = TRUE;

DROP TRIGGER IF EXISTS trg_family_members_updated_at ON public.family_members;
CREATE TRIGGER trg_family_members_updated_at
  BEFORE UPDATE ON public.family_members
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 3. SCAN HISTORY (replaces localStorage medical_scan_history)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.scan_history (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  family_member_id      UUID REFERENCES public.family_members(id) ON DELETE SET NULL,
  client_local_id       TEXT, -- Idempotency key for safe migration from localStorage
  scan_type             TEXT NOT NULL
                        CHECK (scan_type IN ('medicine', 'lab', 'interaction', 'prescription')),
  title                 TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  summary               TEXT,
  payload               JSONB NOT NULL,
  confidence_score      SMALLINT CHECK (confidence_score IS NULL OR confidence_score BETWEEN 0 AND 100),
  requires_confirmation BOOLEAN NOT NULL DEFAULT FALSE,
  scanned_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_scan_history_owner_scanned_at
  ON public.scan_history (owner_user_id, scanned_at DESC);

CREATE INDEX IF NOT EXISTS idx_scan_history_member_type
  ON public.scan_history (family_member_id, scan_type, scanned_at DESC);

-- Prevent duplicate imports when migrating localStorage history
CREATE UNIQUE INDEX IF NOT EXISTS uq_scan_history_local_migration
  ON public.scan_history (owner_user_id, client_local_id)
  WHERE client_local_id IS NOT NULL;

-- ============================================================================
-- 4. LAB METRIC TRENDS (normalized lab biomarkers for longitudinal charts)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.lab_metric_trends (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  family_member_id UUID REFERENCES public.family_members(id) ON DELETE SET NULL,
  scan_history_id  UUID REFERENCES public.scan_history(id) ON DELETE CASCADE,
  test_code        TEXT NOT NULL CHECK (char_length(trim(test_code)) BETWEEN 1 AND 40),
  test_name        TEXT NOT NULL,
  numeric_value    NUMERIC,
  raw_value        TEXT,
  unit             TEXT,
  reference_range  TEXT,
  status           TEXT NOT NULL DEFAULT 'UNKNOWN'
                   CHECK (status IN ('NORMAL', 'HIGH', 'LOW', 'CRITICAL_HIGH', 'CRITICAL_LOW', 'ABNORMAL', 'UNKNOWN')),
  measured_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lab_trends_member_code_date
  ON public.lab_metric_trends (owner_user_id, family_member_id, test_code, measured_at DESC);

-- ============================================================================
-- 5. VISITOR ANALYTICS (replaces ephemeral visitors_log.json on Render)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.visitor_stats_aggregate (
  id                 SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  total_visits       BIGINT NOT NULL DEFAULT 0,
  unique_visitors    BIGINT NOT NULL DEFAULT 0,
  total_scans        BIGINT NOT NULL DEFAULT 0,
  medicine_scans     BIGINT NOT NULL DEFAULT 0,
  lab_scans          BIGINT NOT NULL DEFAULT 0,
  prescription_scans BIGINT NOT NULL DEFAULT 0,
  interaction_scans  BIGINT NOT NULL DEFAULT 0,
  barcode_scans      BIGINT NOT NULL DEFAULT 0,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.visitor_stats_aggregate (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- Stores ONLY salted/hashed IPs (no raw IPs) for unique counts & 15-min online window
CREATE TABLE IF NOT EXISTS public.visitor_unique_hashes (
  ip_hash       TEXT PRIMARY KEY,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_visitor_hashes_last_seen
  ON public.visitor_unique_hashes (last_seen_at DESC);

-- Stores recent visitor events with MASKED IPs only (e.g. 102.38.x.x)
CREATE TABLE IF NOT EXISTS public.visitor_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash      TEXT NOT NULL,
  ip_masked    TEXT NOT NULL,
  country      TEXT NOT NULL DEFAULT 'ليبيا',
  device       TEXT NOT NULL,
  browser      TEXT NOT NULL,
  action_code  TEXT NOT NULL,
  action_label TEXT NOT NULL,
  details      TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_visitor_events_created_at
  ON public.visitor_events (created_at DESC);

-- ============================================================================
-- 6. ATOMIC RPC FUNCTIONS (called by Express backend with service_role)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_visitor_event(
  p_ip_hash      TEXT,
  p_ip_masked    TEXT,
  p_country      TEXT,
  p_device       TEXT,
  p_browser      TEXT,
  p_action_code  TEXT,
  p_action_label TEXT,
  p_details      TEXT DEFAULT ''
)
RETURNS TABLE (
  total_visits    BIGINT,
  unique_visitors BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_new_visitor BOOLEAN := FALSE;
  v_is_scan        BOOLEAN := FALSE;
BEGIN
  INSERT INTO public.visitor_unique_hashes (ip_hash, first_seen_at, last_seen_at)
  VALUES (p_ip_hash, now(), now())
  ON CONFLICT (ip_hash)
  DO UPDATE SET last_seen_at = now();

  -- Detect if this row was just created
  SELECT (first_seen_at = last_seen_at)
    INTO v_is_new_visitor
    FROM public.visitor_unique_hashes
   WHERE ip_hash = p_ip_hash;

  v_is_scan := (p_action_code LIKE 'scan_%' OR p_action_code = 'barcode_search');

  UPDATE public.visitor_stats_aggregate
     SET total_visits       = visitor_stats_aggregate.total_visits + 1,
         unique_visitors    = visitor_stats_aggregate.unique_visitors + CASE WHEN v_is_new_visitor THEN 1 ELSE 0 END,
         total_scans        = visitor_stats_aggregate.total_scans + CASE WHEN v_is_scan THEN 1 ELSE 0 END,
         medicine_scans     = visitor_stats_aggregate.medicine_scans + CASE WHEN p_action_code = 'scan_medicine' THEN 1 ELSE 0 END,
         lab_scans          = visitor_stats_aggregate.lab_scans + CASE WHEN p_action_code = 'scan_lab' THEN 1 ELSE 0 END,
         prescription_scans = visitor_stats_aggregate.prescription_scans + CASE WHEN p_action_code = 'scan_prescription' THEN 1 ELSE 0 END,
         interaction_scans  = visitor_stats_aggregate.interaction_scans + CASE WHEN p_action_code = 'scan_interaction' THEN 1 ELSE 0 END,
         barcode_scans      = visitor_stats_aggregate.barcode_scans + CASE WHEN p_action_code IN ('scan_barcode', 'barcode_search') THEN 1 ELSE 0 END,
         updated_at         = now()
   WHERE id = 1;

  INSERT INTO public.visitor_events (
    ip_hash, ip_masked, country, device, browser, action_code, action_label, details
  )
  VALUES (
    p_ip_hash,
    left(COALESCE(p_ip_masked, 'hidden'), 40),
    left(COALESCE(p_country, 'ليبيا'), 60),
    left(COALESCE(p_device, 'غير محدد'), 40),
    left(COALESCE(p_browser, 'متصفح ويب'), 40),
    left(COALESCE(p_action_code, 'visit'), 60),
    left(COALESCE(p_action_label, 'زيارة تصفح'), 80),
    left(COALESCE(p_details, ''), 160)
  );

  RETURN QUERY
  SELECT a.total_visits, a.unique_visitors
    FROM public.visitor_stats_aggregate a
   WHERE a.id = 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_public_visitor_stats()
RETURNS TABLE (
  total_visits       BIGINT,
  unique_visitors    BIGINT,
  online_now         BIGINT,
  total_scans        BIGINT,
  medicine_scans     BIGINT,
  lab_scans          BIGINT,
  prescription_scans BIGINT,
  interaction_scans  BIGINT,
  barcode_scans      BIGINT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    a.total_visits,
    a.unique_visitors,
    (SELECT count(*) FROM public.visitor_unique_hashes h WHERE h.last_seen_at >= now() - INTERVAL '15 minutes') AS online_now,
    a.total_scans,
    a.medicine_scans,
    a.lab_scans,
    a.prescription_scans,
    a.interaction_scans,
    a.barcode_scans
  FROM public.visitor_stats_aggregate a
  WHERE a.id = 1;
$$;

-- Retention cleanup function (schedule via Supabase pg_cron daily)
CREATE OR REPLACE FUNCTION public.prune_old_visitor_events(retention_days INTEGER DEFAULT 90)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  DELETE FROM public.visitor_events
   WHERE created_at < now() - make_interval(days => GREATEST(retention_days, 7));
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Lock down RPC execution privileges (only service_role invokes analytics writes & pruning)
REVOKE ALL ON FUNCTION public.record_visitor_event(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_visitor_event(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.prune_old_visitor_events(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_old_visitor_events(INTEGER) TO service_role;

REVOKE ALL ON FUNCTION public.get_public_visitor_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_visitor_stats() TO anon, authenticated, service_role;

-- ============================================================================
-- 7. ROW-LEVEL SECURITY (RLS) POLICIES
-- ============================================================================
ALTER TABLE public.profiles                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_history            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_metric_trends       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_stats_aggregate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_unique_hashes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visitor_events          ENABLE ROW LEVEL SECURITY;

-- ---- profiles ----
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

-- ---- family_members ----
DROP POLICY IF EXISTS "family_members_select_own" ON public.family_members;
CREATE POLICY "family_members_select_own"
  ON public.family_members FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "family_members_insert_own" ON public.family_members;
CREATE POLICY "family_members_insert_own"
  ON public.family_members FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "family_members_update_own" ON public.family_members;
CREATE POLICY "family_members_update_own"
  ON public.family_members FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "family_members_delete_own" ON public.family_members;
CREATE POLICY "family_members_delete_own"
  ON public.family_members FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_user_id);

-- ---- scan_history (also enforces cross-tenant integrity on family_member_id) ----
DROP POLICY IF EXISTS "scan_history_select_own" ON public.scan_history;
CREATE POLICY "scan_history_select_own"
  ON public.scan_history FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "scan_history_insert_own" ON public.scan_history;
CREATE POLICY "scan_history_insert_own"
  ON public.scan_history FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = owner_user_id
    AND (
      family_member_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.id = family_member_id AND fm.owner_user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "scan_history_update_own" ON public.scan_history;
CREATE POLICY "scan_history_update_own"
  ON public.scan_history FOR UPDATE
  TO authenticated
  USING (auth.uid() = owner_user_id)
  WITH CHECK (
    auth.uid() = owner_user_id
    AND (
      family_member_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.id = family_member_id AND fm.owner_user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "scan_history_delete_own" ON public.scan_history;
CREATE POLICY "scan_history_delete_own"
  ON public.scan_history FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_user_id);

-- ---- lab_metric_trends ----
DROP POLICY IF EXISTS "lab_trends_select_own" ON public.lab_metric_trends;
CREATE POLICY "lab_trends_select_own"
  ON public.lab_metric_trends FOR SELECT
  TO authenticated
  USING (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "lab_trends_insert_own" ON public.lab_metric_trends;
CREATE POLICY "lab_trends_insert_own"
  ON public.lab_metric_trends FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = owner_user_id
    AND (
      family_member_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.family_members fm
        WHERE fm.id = family_member_id AND fm.owner_user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "lab_trends_delete_own" ON public.lab_metric_trends;
CREATE POLICY "lab_trends_delete_own"
  ON public.lab_metric_trends FOR DELETE
  TO authenticated
  USING (auth.uid() = owner_user_id);

-- ---- visitor analytics tables ----
-- Zero client policies on visitor_events and visitor_unique_hashes:
-- Only the Express backend (using SUPABASE_SERVICE_ROLE_KEY) can read/write them.
DROP POLICY IF EXISTS "visitor_aggregate_public_read" ON public.visitor_stats_aggregate;
CREATE POLICY "visitor_aggregate_public_read"
  ON public.visitor_stats_aggregate FOR SELECT
  TO anon, authenticated
  USING (id = 1);