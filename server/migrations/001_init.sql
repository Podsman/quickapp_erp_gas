-- xPods-miniERP Cloud PostgreSQL / Supabase Schema Migration (001_init)
-- Compatible with Supabase PostgreSQL (standard SQL, no superuser-only extensions).

CREATE TABLE IF NOT EXISTS erp_tenants (
  tenant_id TEXT PRIMARY KEY,
  tenant_code TEXT UNIQUE NOT NULL,
  owner_email TEXT UNIQUE NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  brand_short_name TEXT NOT NULL DEFAULT '',
  brand_logo_data_url TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'initializing',
  schema_version TEXT NOT NULL DEFAULT '1',
  join_secret_hash TEXT NOT NULL DEFAULT '',
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT NOT NULL DEFAULT ''
);

ALTER TABLE erp_tenants ADD COLUMN IF NOT EXISTS brand_short_name TEXT NOT NULL DEFAULT '';
ALTER TABLE erp_tenants ADD COLUMN IF NOT EXISTS brand_logo_data_url TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS erp_sheets (
  tenant_id TEXT NOT NULL,
  sheet_name TEXT NOT NULL,
  sheet_order INTEGER NOT NULL DEFAULT 0,
  rows JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, sheet_name)
);

CREATE INDEX IF NOT EXISTS idx_erp_sheets_tenant_order
  ON erp_sheets (tenant_id, sheet_order);

CREATE TABLE IF NOT EXISTS erp_properties (
  scope TEXT NOT NULL,
  prop_key TEXT NOT NULL,
  prop_value TEXT NOT NULL,
  is_encrypted BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope, prop_key)
);

CREATE TABLE IF NOT EXISTS erp_cache (
  cache_key TEXT PRIMARY KEY,
  cache_value TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_erp_cache_expires_at
  ON erp_cache (expires_at);

CREATE TABLE IF NOT EXISTS erp_files (
  file_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  content BYTEA NOT NULL,
  trashed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_files_tenant
  ON erp_files (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS erp_backups (
  backup_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  backup_name TEXT NOT NULL,
  sheets_count INTEGER NOT NULL DEFAULT 0,
  total_rows INTEGER NOT NULL DEFAULT 0,
  snapshot_gz BYTEA NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erp_backups_tenant
  ON erp_backups (tenant_id, created_at DESC);
