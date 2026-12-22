-- ClueMatch Initial Schema: Security-First & Storage-Optimized
-- Enables RLS on all tables, enforces least-privilege access, and avoids duplicate data.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Organizations
CREATE TABLE public.organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;

-- 2. Organization Members
CREATE TABLE public.organization_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);

CREATE INDEX idx_org_members_user_id ON public.organization_members(user_id);
ALTER TABLE public.organization_members ENABLE ROW LEVEL SECURITY;

-- Secure membership helper (restricted search_path, explicit execute grant)
CREATE OR REPLACE FUNCTION public.is_org_member(
  target_org_id UUID,
  min_role TEXT DEFAULT 'member'
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_members m
    WHERE m.org_id = target_org_id
      AND m.user_id = auth.uid()
      AND (
        min_role = 'member'
        OR (min_role = 'admin' AND m.role IN ('admin', 'owner'))
        OR (min_role = 'owner' AND m.role = 'owner')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.is_org_member(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_org_member(UUID, TEXT) TO authenticated;

-- 3. Uploads (metadata + SHA-256 deduplication + retention)
CREATE TABLE public.uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  original_filename TEXT NOT NULL CHECK (char_length(original_filename) <= 255),
  storage_path TEXT NOT NULL UNIQUE,
  file_hash TEXT NOT NULL CHECK (char_length(file_hash) = 64),
  mime_type TEXT NOT NULL CHECK (mime_type IN (
    'text/csv',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )),
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 10485760),
  row_count INTEGER NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '30 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, file_hash)
);

CREATE INDEX idx_uploads_org_created ON public.uploads(org_id, created_at DESC);
ALTER TABLE public.uploads ENABLE ROW LEVEL SECURITY;

-- 4. Businesses (canonical normalized records, no bloated raw payloads)
CREATE TABLE public.businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 255),
  normalized_name TEXT NOT NULL,
  domain TEXT,
  normalized_domain TEXT,
  industry TEXT,
  country_code CHAR(2),
  source_attribution TEXT NOT NULL DEFAULT 'upload',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, normalized_domain),
  UNIQUE (org_id, normalized_name)
);

CREATE INDEX idx_businesses_org_name ON public.businesses(org_id, normalized_name);
ALTER TABLE public.businesses ENABLE ROW LEVEL SECURITY;

-- 5. Upload Matches (links uploads to canonical businesses without duplicating columns)
CREATE TABLE public.upload_matches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  upload_id UUID NOT NULL REFERENCES public.uploads(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  row_index INTEGER NOT NULL CHECK (row_index >= 0),
  match_confidence NUMERIC(4, 3) NOT NULL CHECK (match_confidence >= 0 AND match_confidence <= 1),
  match_status TEXT NOT NULL CHECK (match_status IN ('matched', 'new', 'conflict')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (upload_id, row_index)
);

CREATE INDEX idx_upload_matches_upload ON public.upload_matches(upload_id);
ALTER TABLE public.upload_matches ENABLE ROW LEVEL SECURITY;

-- 6. Enrichment Jobs (idempotency prevents duplicate external provider calls)
CREATE TABLE public.enrichment_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (char_length(provider) BETWEEN 2 AND 50),
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed')),
  error_code TEXT,
  created_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_enrichment_jobs_org_biz ON public.enrichment_jobs(org_id, business_id);
ALTER TABLE public.enrichment_jobs ENABLE ROW LEVEL SECURITY;

-- 7. Audit Logs (structured, no secrets/PII, configurable retention)
CREATE TABLE public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL CHECK (char_length(event_type) <= 80),
  resource_type TEXT NOT NULL CHECK (char_length(resource_type) <= 50),
  resource_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '90 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_org_created ON public.audit_logs(org_id, created_at DESC);
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- ============================================================================
-- EXPLICIT RLS POLICIES (SELECT, INSERT, UPDATE, DELETE)
-- ============================================================================

-- Organizations
CREATE POLICY org_select ON public.organizations FOR SELECT
  USING (public.is_org_member(id, 'member'));
CREATE POLICY org_insert ON public.organizations FOR INSERT
  WITH CHECK (auth.uid() = created_by);
CREATE POLICY org_update ON public.organizations FOR UPDATE
  USING (public.is_org_member(id, 'admin'))
  WITH CHECK (public.is_org_member(id, 'admin'));
CREATE POLICY org_delete ON public.organizations FOR DELETE
  USING (public.is_org_member(id, 'owner'));

-- Organization Members
CREATE POLICY org_members_select ON public.organization_members FOR SELECT
  USING (public.is_org_member(org_id, 'member'));
CREATE POLICY org_members_insert ON public.organization_members FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'admin'));
CREATE POLICY org_members_update ON public.organization_members FOR UPDATE
  USING (public.is_org_member(org_id, 'owner'))
  WITH CHECK (public.is_org_member(org_id, 'owner'));
CREATE POLICY org_members_delete ON public.organization_members FOR DELETE
  USING (public.is_org_member(org_id, 'admin') OR user_id = auth.uid());

-- Uploads
CREATE POLICY uploads_select ON public.uploads FOR SELECT
  USING (public.is_org_member(org_id, 'member'));
CREATE POLICY uploads_insert ON public.uploads FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'member') AND auth.uid() = uploaded_by);
CREATE POLICY uploads_update ON public.uploads FOR UPDATE
  USING (public.is_org_member(org_id, 'member'))
  WITH CHECK (public.is_org_member(org_id, 'member'));
CREATE POLICY uploads_delete ON public.uploads FOR DELETE
  USING (public.is_org_member(org_id, 'admin') OR uploaded_by = auth.uid());

-- Businesses
CREATE POLICY businesses_select ON public.businesses FOR SELECT
  USING (public.is_org_member(org_id, 'member'));
CREATE POLICY businesses_insert ON public.businesses FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'member'));
CREATE POLICY businesses_update ON public.businesses FOR UPDATE
  USING (public.is_org_member(org_id, 'member'))
  WITH CHECK (public.is_org_member(org_id, 'member'));
CREATE POLICY businesses_delete ON public.businesses FOR DELETE
  USING (public.is_org_member(org_id, 'admin'));

-- Upload Matches
CREATE POLICY upload_matches_select ON public.upload_matches FOR SELECT
  USING (public.is_org_member(org_id, 'member'));
CREATE POLICY upload_matches_insert ON public.upload_matches FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'member'));
CREATE POLICY upload_matches_update ON public.upload_matches FOR UPDATE
  USING (public.is_org_member(org_id, 'member'))
  WITH CHECK (public.is_org_member(org_id, 'member'));
CREATE POLICY upload_matches_delete ON public.upload_matches FOR DELETE
  USING (public.is_org_member(org_id, 'admin'));

-- Enrichment Jobs
CREATE POLICY enrichment_jobs_select ON public.enrichment_jobs FOR SELECT
  USING (public.is_org_member(org_id, 'member'));
CREATE POLICY enrichment_jobs_insert ON public.enrichment_jobs FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'member') AND auth.uid() = created_by);
CREATE POLICY enrichment_jobs_update ON public.enrichment_jobs FOR UPDATE
  USING (public.is_org_member(org_id, 'admin'))
  WITH CHECK (public.is_org_member(org_id, 'admin'));
CREATE POLICY enrichment_jobs_delete ON public.enrichment_jobs FOR DELETE
  USING (public.is_org_member(org_id, 'admin'));

-- Audit Logs (append-only for members, readable by admins/owners)
CREATE POLICY audit_logs_select ON public.audit_logs FOR SELECT
  USING (public.is_org_member(org_id, 'admin'));
CREATE POLICY audit_logs_insert ON public.audit_logs FOR INSERT
  WITH CHECK (public.is_org_member(org_id, 'member') AND auth.uid() = actor_id);

-- ============================================================================
-- PRIVATE STORAGE BUCKET & RLS
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'uploads',
  'uploads',
  false,
  10485760,
  ARRAY['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_uploads_select ON storage.objects FOR SELECT
  USING (
    bucket_id = 'uploads'
    AND public.is_org_member((storage.foldername(name))[1]::uuid, 'member')
  );

CREATE POLICY storage_uploads_insert ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'uploads'
    AND public.is_org_member((storage.foldername(name))[1]::uuid, 'member')
  );

CREATE POLICY storage_uploads_delete ON storage.objects FOR DELETE
  USING (
    bucket_id = 'uploads'
    AND public.is_org_member((storage.foldername(name))[1]::uuid, 'admin')
  );
