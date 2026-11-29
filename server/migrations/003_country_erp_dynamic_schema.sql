-- xPods-miniERP Multi-Country Metadata-Driven Schema Migration (003_country_erp_dynamic_schema)
-- Generalizes the Cloud PostgreSQL / Supabase tables so any country (VN, AU, SG, US, GB, custom...)
-- operates cleanly from per-country schema metadata without hardcoded country DDL constraints.

-- =============================================================================
-- 1. Country ERP Schema Registry Table (Metadata-Driven UI, Tables & Tax Rules)
-- =============================================================================
CREATE TABLE IF NOT EXISTS country_erp_schemas (
    country_code VARCHAR(10) PRIMARY KEY,
    country_name VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING_CONFIGURATION',
    functional_currency VARCHAR(10) NOT NULL DEFAULT '',
    fiscal_year_start_month SMALLINT NOT NULL DEFAULT 1 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
    ui_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
    table_schemas JSONB NOT NULL DEFAULT '{}'::jsonb,
    statutory_defaults JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- 2. Generalize Existing Legal Entity, Tax Profile, Tax Code, Contact, Invoice, Payroll Tables
-- =============================================================================
ALTER TABLE legal_entities
    ALTER COLUMN country_code TYPE VARCHAR(10),
    ALTER COLUMN country_code SET DEFAULT 'VN',
    ALTER COLUMN base_currency TYPE VARCHAR(10),
    ALTER COLUMN base_currency SET DEFAULT '',
    ALTER COLUMN fiscal_year_start_month SET DEFAULT 1;

ALTER TABLE legal_entities
    ADD COLUMN IF NOT EXISTS accounting_standard VARCHAR(32),
    ADD COLUMN IF NOT EXISTS einvoice_standard VARCHAR(50),
    ADD COLUMN IF NOT EXISTS einvoice_provider VARCHAR(50),
    ADD COLUMN IF NOT EXISTS einvoice_endpoint_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS custom_attributes JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE entity_tax_profiles
    DROP CONSTRAINT IF EXISTS entity_tax_profiles_bas_method_check;

ALTER TABLE entity_tax_profiles
    ADD COLUMN IF NOT EXISTS return_type VARCHAR(32) NOT NULL DEFAULT 'STATUTORY_RETURN',
    ADD COLUMN IF NOT EXISTS return_method VARCHAR(32) NOT NULL DEFAULT 'STANDARD',
    ADD COLUMN IF NOT EXISTS einvoice_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE tax_codes
    DROP CONSTRAINT IF EXISTS tax_codes_peppol_tax_category_check;

ALTER TABLE tax_codes
    ALTER COLUMN peppol_tax_category TYPE VARCHAR(16),
    ALTER COLUMN peppol_tax_category SET DEFAULT '';

ALTER TABLE tax_codes
    ADD COLUMN IF NOT EXISTS tax_group VARCHAR(40),
    ADD COLUMN IF NOT EXISTS gl_account_code VARCHAR(32),
    ADD COLUMN IF NOT EXISTS account_nature VARCHAR(32),
    ADD COLUMN IF NOT EXISTS sub_item_code VARCHAR(32),
    ADD COLUMN IF NOT EXISTS authority_code VARCHAR(32),
    ADD COLUMN IF NOT EXISTS legal_basis TEXT,
    ADD COLUMN IF NOT EXISTS attributes JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE contacts
    ALTER COLUMN country_code TYPE VARCHAR(10),
    ALTER COLUMN country_code SET DEFAULT '';

ALTER TABLE contacts
    ADD COLUMN IF NOT EXISTS tax_id_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS tax_lookup_raw JSONB,
    ADD COLUMN IF NOT EXISTS withholding_exemption_reason VARCHAR(64),
    ADD COLUMN IF NOT EXISTS self_billing_agreement_active BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS einvoice_endpoint_id VARCHAR(128),
    ADD COLUMN IF NOT EXISTS compliance_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Drop dependent view before altering column types on invoices
DROP VIEW IF EXISTS invoice_adjustments;

ALTER TABLE invoices
    DROP CONSTRAINT IF EXISTS invoices_document_category_check,
    DROP CONSTRAINT IF EXISTS invoices_peppol_doc_type_code_check;

ALTER TABLE invoices
    ALTER COLUMN currency TYPE VARCHAR(10),
    ALTER COLUMN currency SET DEFAULT '';

ALTER TABLE invoices
    ADD COLUMN IF NOT EXISTS einvoice_doc_type VARCHAR(32),
    ADD COLUMN IF NOT EXISTS invoice_form_code VARCHAR(32),
    ADD COLUMN IF NOT EXISTS invoice_series VARCHAR(32),
    ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE VIEW invoice_adjustments
WITH (security_invoker = true) AS
SELECT
    id,
    entity_id,
    contact_id,
    direction,
    peppol_doc_type_code,
    invoice_number,
    reference_invoice_id,
    adjustment_reason,
    issue_date,
    tax_point_date,
    currency,
    fx_rate,
    subtotal_excl_tax,
    total_tax_amount,
    total_incl_tax,
    net_payable_amount,
    status,
    issued_at,
    created_by,
    created_at
FROM invoices
WHERE document_category IN ('ADJUSTMENT_NOTE', 'CREDIT_NOTE', 'DEBIT_NOTE');

ALTER TABLE pay_runs
    ALTER COLUMN super_due_date DROP NOT NULL;

ALTER TABLE pay_runs
    ADD COLUMN IF NOT EXISTS country_code VARCHAR(10),
    ADD COLUMN IF NOT EXISTS contribution_due_date DATE,
    ADD COLUMN IF NOT EXISTS filing_standard VARCHAR(32),
    ADD COLUMN IF NOT EXISTS filing_submission_id VARCHAR(64),
    ADD COLUMN IF NOT EXISTS filing_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS run_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE pay_run_lines
    ALTER COLUMN super_fund_usi DROP NOT NULL,
    ALTER COLUMN super_member_number DROP NOT NULL;

ALTER TABLE pay_run_lines
    ADD COLUMN IF NOT EXISTS income_tax_withheld NUMERIC(18, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS employee_contributions JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS employer_contributions JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS line_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- =============================================================================
-- 3. Generic Multi-Country Tax Return Mapping, Statutory Tax Returns & E-Invoices
-- =============================================================================
CREATE TABLE IF NOT EXISTS tax_return_mapping_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    country_code VARCHAR(10) NOT NULL,
    return_type VARCHAR(32) NOT NULL,
    tax_code_id UUID NOT NULL REFERENCES tax_codes(id) ON DELETE CASCADE,
    transaction_direction VARCHAR(10) NOT NULL CHECK (transaction_direction IN ('SALE', 'PURCHASE')),
    gross_box_code VARCHAR(32),
    tax_box_code VARCHAR(32),
    box_label VARCHAR(120),
    sign_multiplier SMALLINT NOT NULL DEFAULT 1 CHECK (sign_multiplier IN (-1, 1)),
    rule_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    UNIQUE (entity_id, return_type, tax_code_id, transaction_direction)
);

CREATE INDEX IF NOT EXISTS idx_tax_return_mapping_entity
    ON tax_return_mapping_rules (entity_id, return_type);

CREATE INDEX IF NOT EXISTS idx_tax_return_mapping_tax_code
    ON tax_return_mapping_rules (tax_code_id);

CREATE TABLE IF NOT EXISTS statutory_tax_returns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    country_code VARCHAR(10) NOT NULL,
    return_type VARCHAR(32) NOT NULL,
    return_method VARCHAR(32) NOT NULL DEFAULT 'STANDARD',
    accounting_basis VARCHAR(20) NOT NULL DEFAULT 'ACCRUAL',
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    due_date DATE,
    currency VARCHAR(10) NOT NULL DEFAULT '',
    boxes JSONB NOT NULL DEFAULT '{}'::jsonb,
    summary_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    net_tax_payable NUMERIC(18, 2) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'LODGED', 'AMENDED')),
    authority_receipt_id VARCHAR(64),
    lodged_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_id, return_type, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS idx_statutory_tax_returns_entity
    ON statutory_tax_returns (entity_id, period_start, period_end);

CREATE TABLE IF NOT EXISTS einvoice_transmissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL UNIQUE REFERENCES invoices(id) ON DELETE RESTRICT,
    country_code VARCHAR(10) NOT NULL,
    standard_code VARCHAR(40) NOT NULL,
    provider_code VARCHAR(50),
    message_uuid UUID NOT NULL DEFAULT gen_random_uuid(),
    sender_id VARCHAR(128) NOT NULL DEFAULT '',
    receiver_id VARCHAR(128) NOT NULL DEFAULT '',
    payload_format VARCHAR(20) NOT NULL DEFAULT 'XML',
    payload_storage_path TEXT NOT NULL,
    payload_sha256_hash CHAR(64) NOT NULL,
    transmission_status VARCHAR(30) NOT NULL CHECK (
        transmission_status IN ('QUEUED', 'SENT_TO_AP', 'DELIVERED', 'ACCEPTED', 'REJECTED', 'FAILED')
    ),
    authority_response_code VARCHAR(32),
    error_detail TEXT,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    transmitted_at TIMESTAMPTZ,
    acknowledged_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_einvoice_transmissions_country
    ON einvoice_transmissions (country_code, transmission_status);

-- =============================================================================
-- 4. Supabase RLS Defense-in-Depth on All New Tables
-- =============================================================================
ALTER TABLE country_erp_schemas ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_return_mapping_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE statutory_tax_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE einvoice_transmissions ENABLE ROW LEVEL SECURITY;
