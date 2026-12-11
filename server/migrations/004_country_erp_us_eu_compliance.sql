-- Annam Gourmet Distribution System — Multi-Country US & EU Statutory Tax, SaaS, E-Invoicing & Fiscal POS Migration (004_country_erp_us_eu_compliance)
-- Covers US (IRS EIN, Wayfair Economic Nexus, State/Local Sales & Use Tax, SaaS Taxability,
-- Resale Exemptions, § 3406 24% Backup Withholding, ASC 606 Deferred Revenue, DBNA UBL 2.3,
-- IRS Form 941/FUTA Payroll, Anti-Zapper & FACTA POS) and EU (VAT Directive 2006/112/EC, ViDA,
-- Intra-EU B2B Reverse Charge, Union OSS B2C SaaS, EN 16931 / XRechnung / Factur-X / Veri*factu / KassenSichV TSE / NF525).

-- =============================================================================
-- 1. US State/Local Economic Nexus & EU Union OSS Registrations
-- =============================================================================
CREATE TABLE IF NOT EXISTS tax_nexus_registrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    country_code VARCHAR(10) NOT NULL,
    jurisdiction_code VARCHAR(32) NOT NULL,    -- US: 'NY', 'TX', 'CA', 'WA' | EU: 'DE', 'FR', 'IT', 'ES', 'NL', 'EU_OSS'
    jurisdiction_name VARCHAR(128) NOT NULL DEFAULT '',
    registration_type VARCHAR(32) NOT NULL DEFAULT 'SALES_TAX_PERMIT', -- 'SALES_TAX_PERMIT', 'WAYFAIR_NEXUS', 'EU_OSS', 'EU_IOSS', 'DOMESTIC_VAT'
    permit_number VARCHAR(64),
    sourcing_rule VARCHAR(20) NOT NULL DEFAULT 'DESTINATION' CHECK (sourcing_rule IN ('DESTINATION', 'ORIGIN')),
    economic_nexus_threshold NUMERIC(18, 2) NOT NULL DEFAULT 100000.00,
    ytd_gross_sales NUMERIC(18, 2) NOT NULL DEFAULT 0.00,
    ytd_tx_count INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    effective_from DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_id, country_code, jurisdiction_code)
);

CREATE INDEX IF NOT EXISTS idx_tax_nexus_registrations_entity
    ON tax_nexus_registrations (entity_id, country_code, is_active);

-- =============================================================================
-- 2. US Resale/Exemption Certificates (MTC / SST) & EU VIES Verification Records
-- =============================================================================
CREATE TABLE IF NOT EXISTS tax_exemption_certificates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    country_code VARCHAR(10) NOT NULL DEFAULT 'US',
    certificate_type VARCHAR(40) NOT NULL DEFAULT 'RESALE', -- 'RESALE', 'GOVERNMENT', 'NON_PROFIT', 'MANUFACTURING', 'W9', 'W8BEN', 'VIES_VAT'
    certificate_number VARCHAR(100) NOT NULL,
    issuing_jurisdiction VARCHAR(32) NOT NULL DEFAULT '',
    exempt_reason TEXT NOT NULL DEFAULT '',
    issue_date DATE,
    expiry_date DATE,
    vies_verified_at TIMESTAMPTZ,
    verification_raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'REVOKED')),
    document_url TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tax_exemption_certs_entity
    ON tax_exemption_certificates (entity_id, contact_id, status);

-- =============================================================================
-- 3. Immutable Fiscal POS Receipt Ledger (US Anti-Zapper + FACTA & EU KassenSichV TSE / NF525 / Veri*factu)
-- =============================================================================
CREATE TABLE IF NOT EXISTS pos_fiscal_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    country_code VARCHAR(10) NOT NULL,
    fiscal_regime VARCHAR(40) NOT NULL,        -- 'US_ANTI_ZAPPER_FACTA', 'KASSENSICHV_TSE', 'NF525_ISCA', 'VERIFACTU', 'RT_SDI', 'GENERIC_POS_CHAIN'
    store_code VARCHAR(64) NOT NULL DEFAULT 'MAIN',
    terminal_id VARCHAR(64) NOT NULL DEFAULT 'POS-01',
    sequence_number BIGINT NOT NULL,
    receipt_number VARCHAR(80) NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    currency CHAR(3) NOT NULL DEFAULT 'USD',
    subtotal_excl_tax NUMERIC(18, 4) NOT NULL DEFAULT 0,
    total_tax_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
    total_incl_tax NUMERIC(18, 4) NOT NULL DEFAULT 0,
    tax_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    payment_method VARCHAR(32) NOT NULL DEFAULT 'CARD',
    masked_card_pan VARCHAR(32),               -- FACTA compliance: max last 4 digits e.g. '****1234'
    tse_serial_number VARCHAR(128),
    signature_counter BIGINT,
    prev_receipt_hash CHAR(64) NOT NULL DEFAULT '',
    receipt_hash CHAR(64) NOT NULL,
    fiscal_signature TEXT NOT NULL DEFAULT '',
    qr_verification_payload TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_id, terminal_id, sequence_number)
);

CREATE INDEX IF NOT EXISTS idx_pos_fiscal_receipts_entity_seq
    ON pos_fiscal_receipts (entity_id, terminal_id, sequence_number DESC);

CREATE OR REPLACE FUNCTION prevent_fiscal_receipt_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'POS Fiscal Compliance Violation: pos_fiscal_receipts is immutable append-only (anti-zapper & fiscal archive integrity).';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_pos_fiscal_receipts ON pos_fiscal_receipts;
CREATE TRIGGER trg_immutable_pos_fiscal_receipts
BEFORE UPDATE OR DELETE ON pos_fiscal_receipts
FOR EACH ROW EXECUTE FUNCTION prevent_fiscal_receipt_mutation();

-- =============================================================================
-- 4. ASC 606 / IFRS 15 SaaS & Subscription Deferred Revenue Schedules
-- =============================================================================
CREATE TABLE IF NOT EXISTS saas_revenue_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
    accounting_standard VARCHAR(32) NOT NULL DEFAULT 'ASC_606', -- 'ASC_606', 'IFRS_15'
    contract_start_date DATE NOT NULL,
    contract_end_date DATE NOT NULL,
    service_months INTEGER NOT NULL CHECK (service_months >= 1),
    deferred_account_code VARCHAR(32) NOT NULL DEFAULT '2400',
    recognized_account_code VARCHAR(32) NOT NULL DEFAULT '4100',
    total_contract_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
    recognized_amount NUMERIC(18, 4) NOT NULL DEFAULT 0,
    deferred_balance NUMERIC(18, 4) NOT NULL DEFAULT 0,
    schedule_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_saas_revenue_schedules_entity
    ON saas_revenue_schedules (entity_id, contract_start_date);

-- =============================================================================
-- 5. Seed US & EU Metadata Schemas into country_erp_schemas
-- =============================================================================
INSERT INTO country_erp_schemas (
    country_code, country_name, status, functional_currency, fiscal_year_start_month,
    ui_schema, table_schemas, statutory_defaults
) VALUES
(
    'US',
    'United States (US)',
    'READY',
    'USD',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"USA_GAAP_SALES_TAX_DBNA","einvoiceStandard":"DBNA-UBL-2.3","posCompliance":"US_ANTI_ZAPPER_FACTA"}'::jsonb,
    '{"tax_returns":{"returnType":"US_SALES_USE_TAX_RETURN","boxes":["G1_GROSS_SALES","E1_EXEMPT_RESALE","T1_TAXABLE_SALES","T2_SAAS_TAXABLE","S1_STATE_TAX_COLLECTED","L1_LOCAL_TAX_COLLECTED","U1_USE_TAX_SELF_ASSESSED","W1_PAYROLL_GROSS","W2_FICA_MED_FIT","W3_BACKUP_WITHHOLDING_24"]}}'::jsonb,
    '{"ein_digits":9,"backup_withholding_rate":0.24,"form_1099_threshold_usd":600,"wayfair_nexus_sales_usd":100000,"wayfair_nexus_tx_count":200,"social_security_rate":0.062,"medicare_rate":0.0145,"futa_rate":0.006}'::jsonb
),
(
    'EU',
    'European Union (EU VAT / ViDA / EN 16931)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"PEPPOL-BIS-3.0","posCompliance":"EU_FISCAL_CHAIN"}'::jsonb,
    '{"tax_returns":{"returnType":"EU_VAT_OSS_RETURN","boxes":["S1_DOMESTIC_NET","S2_DOMESTIC_VAT","B2B_IC_ESL","OSS_B2C_VAT","EXP_NON_EU","P1_INPUT_VAT_DEDUCTIBLE","R1_REVERSE_CHARGE_ACQ"]}}'::jsonb,
    '{"standard_vat_rate":0.20,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":400}'::jsonb
),
(
    'DE',
    'Germany (DE — HGB / XRechnung / KassenSichV TSE)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"XRECHNUNG-3.0","posCompliance":"KASSENSICHV_TSE"}'::jsonb,
    '{"tax_returns":{"returnType":"DE_USTVA_OSS_RETURN","boxes":["KZ81_19_NET","KZ81_19_VAT","KZ86_7_NET","KZ86_7_VAT","KZ41_IC_B2B_ESL","OSS_B2C_VAT","KZ66_INPUT_VAT","KZ46_REVERSE_CHARGE"]}}'::jsonb,
    '{"standard_vat_rate":0.19,"reduced_vat_rate":0.07,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":250}'::jsonb
),
(
    'FR',
    'France (FR — PCG / Factur-X / NF525 ISCA)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"FACTUR-X-1.0","posCompliance":"NF525_ISCA"}'::jsonb,
    '{"tax_returns":{"returnType":"FR_CA3_OSS_RETURN","boxes":["CA3_01_TAXABLE","CA3_08_VAT_20","CA3_09_VAT_10","CA3_06_IC_ESL","OSS_B2C_VAT","CA3_20_INPUT_VAT"]}}'::jsonb,
    '{"standard_vat_rate":0.20,"reduced_vat_rate":0.10,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":150}'::jsonb
),
(
    'IT',
    'Italy (IT — IVA 22% / FatturaPA EN 16931)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"FATTURAPA-EN16931","posCompliance":"RT_SDI"}'::jsonb,
    '{"tax_returns":{"returnType":"IT_LIPE_OSS_RETURN","boxes":["VP2_TOTAL_SUPPLIES","VP4_VAT_DUE","VP5_INPUT_VAT","B2B_IC_ESL","OSS_B2C_VAT"]}}'::jsonb,
    '{"standard_vat_rate":0.22,"reduced_vat_rate":0.10,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":400}'::jsonb
),
(
    'ES',
    'Spain (ES — IVA 21% / Veri*factu)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"FACTURAE-EN16931","posCompliance":"VERIFACTU"}'::jsonb,
    '{"tax_returns":{"returnType":"ES_MOD303_OSS_RETURN","boxes":["M303_09_TAX_DUE","M303_29_INPUT_VAT","B2B_IC_ESL","OSS_B2C_VAT"]}}'::jsonb,
    '{"standard_vat_rate":0.21,"reduced_vat_rate":0.10,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":400}'::jsonb
),
(
    'NL',
    'Netherlands (NL — BTW 21% / Peppol BIS 3.0)',
    'READY',
    'EUR',
    1,
    '{"brand":"Annam Gourmet Distribution System","taxEngine":"EU_VAT_VIDA_EN16931","einvoiceStandard":"PEPPOL-BIS-3.0","posCompliance":"EU_FISCAL_CHAIN"}'::jsonb,
    '{"tax_returns":{"returnType":"NL_BTW_OSS_RETURN","boxes":["BTW_1A_NET","BTW_1A_VAT","BTW_3B_IC_ESL","OSS_B2C_VAT","BTW_5B_INPUT_VAT"]}}'::jsonb,
    '{"standard_vat_rate":0.21,"reduced_vat_rate":0.09,"oss_distance_selling_threshold_eur":10000,"simplified_invoice_limit_eur":400}'::jsonb
)
ON CONFLICT (country_code) DO UPDATE
SET country_name = EXCLUDED.country_name,
    status = EXCLUDED.status,
    functional_currency = EXCLUDED.functional_currency,
    fiscal_year_start_month = EXCLUDED.fiscal_year_start_month,
    ui_schema = EXCLUDED.ui_schema,
    table_schemas = EXCLUDED.table_schemas,
    statutory_defaults = EXCLUDED.statutory_defaults,
    updated_at = NOW();

-- =============================================================================
-- 6. Supabase RLS Defense-in-Depth on New Compliance Tables
-- =============================================================================
ALTER TABLE tax_nexus_registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_exemption_certificates ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_fiscal_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE saas_revenue_schedules ENABLE ROW LEVEL SECURITY;
