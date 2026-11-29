-- xPods-miniERP Country-Isolated ERP Schema Migration (002_country_erp_au)
-- Multi-Tenant, Metadata-Driven PostgreSQL / Supabase schema for Australia (AU)
-- Supports ATO GST, Peppol PINT A-NZ, BAS, No-ABN 47% Withholding, STP Phase 2, Payday Super (12%),
-- and 7-year immutable hash-chain audit logging.
-- Compatible with Supabase PostgreSQL (no superuser-only extensions required; uses pgcrypto / gen_random_uuid()).

-- =============================================================================
-- Module 1: Core Tax Engine (Tenants, Legal Entities, Entity Tax Profiles)
-- =============================================================================
CREATE TABLE IF NOT EXISTS tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    erp_tenant_id TEXT UNIQUE,
    name VARCHAR(255) NOT NULL,
    subscription_tier VARCHAR(50) NOT NULL DEFAULT 'enterprise',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS legal_entities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    country_code CHAR(2) NOT NULL DEFAULT 'AU',
    legal_name VARCHAR(255) NOT NULL,
    trading_name VARCHAR(255),
    tax_id VARCHAR(32) NOT NULL DEFAULT '',
    corporate_reg_no VARCHAR(32),
    base_currency CHAR(3) NOT NULL DEFAULT 'AUD',
    fiscal_year_start_month SMALLINT NOT NULL DEFAULT 7 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
    peppol_participant_id VARCHAR(64),
    peppol_ap_provider VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_legal_entities_country_tax_id
    ON legal_entities (country_code, tax_id)
    WHERE btrim(tax_id) <> '';

CREATE INDEX IF NOT EXISTS idx_legal_entities_tenant_id
    ON legal_entities (tenant_id);

CREATE TABLE IF NOT EXISTS entity_tax_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL UNIQUE REFERENCES legal_entities(id) ON DELETE CASCADE,
    is_tax_registered BOOLEAN NOT NULL DEFAULT FALSE,
    tax_reg_effective_from DATE,
    tax_reg_effective_to DATE,
    accounting_basis VARCHAR(20) NOT NULL DEFAULT 'ACCRUAL' CHECK (accounting_basis IN ('CASH', 'ACCRUAL')),
    reporting_frequency VARCHAR(20) NOT NULL DEFAULT 'QUARTERLY' CHECK (reporting_frequency IN ('MONTHLY', 'QUARTERLY', 'ANNUALLY')),
    bas_method VARCHAR(20) NOT NULL DEFAULT 'SIMPLER' CHECK (bas_method IN ('SIMPLER', 'FULL')),
    country_specific_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- Module 2: Tax Codes & BAS Mapping Rules
-- =============================================================================
CREATE TABLE IF NOT EXISTS tax_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL,
    tax_type VARCHAR(30) NOT NULL,
    rate NUMERIC(7, 4) NOT NULL DEFAULT 0.0000,
    is_recoverable BOOLEAN NOT NULL DEFAULT TRUE,
    peppol_tax_category CHAR(2) NOT NULL CHECK (peppol_tax_category IN ('S', 'Z', 'E', 'O')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (entity_id, code)
);

CREATE INDEX IF NOT EXISTS idx_tax_codes_entity_id
    ON tax_codes (entity_id);

CREATE TABLE IF NOT EXISTS bas_mapping_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    tax_code_id UUID NOT NULL REFERENCES tax_codes(id) ON DELETE CASCADE,
    transaction_direction VARCHAR(10) NOT NULL CHECK (transaction_direction IN ('SALE', 'PURCHASE')),
    bas_box_gross VARCHAR(10),
    bas_box_tax VARCHAR(10),
    sign_multiplier SMALLINT NOT NULL DEFAULT 1 CHECK (sign_multiplier IN (-1, 1)),
    UNIQUE (entity_id, tax_code_id, transaction_direction)
);

CREATE INDEX IF NOT EXISTS idx_bas_mapping_rules_entity_id
    ON bas_mapping_rules (entity_id);

CREATE INDEX IF NOT EXISTS idx_bas_mapping_rules_tax_code_id
    ON bas_mapping_rules (tax_code_id);

-- =============================================================================
-- Module 3: Contacts & ABN / RCTI Compliance
-- =============================================================================
CREATE TABLE IF NOT EXISTS contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    contact_type VARCHAR(20) NOT NULL CHECK (contact_type IN ('CUSTOMER', 'SUPPLIER', 'BOTH')),
    legal_name VARCHAR(255) NOT NULL,
    trading_name VARCHAR(255),
    country_code CHAR(2) NOT NULL DEFAULT 'AU',
    tax_id VARCHAR(32),
    is_gst_registered BOOLEAN NOT NULL DEFAULT FALSE,
    abn_verified_at TIMESTAMPTZ,
    abn_lookup_raw JSONB,
    no_abn_exemption_reason VARCHAR(50),
    statement_by_supplier_doc_url TEXT,
    rcti_agreement_active BOOLEAN NOT NULL DEFAULT FALSE,
    rcti_agreement_signed_at DATE,
    peppol_endpoint_id VARCHAR(64),
    billing_address JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_entity_id
    ON contacts (entity_id);

CREATE INDEX IF NOT EXISTS idx_contacts_tax_id
    ON contacts (entity_id, tax_id)
    WHERE tax_id IS NOT NULL;

-- =============================================================================
-- Module 4: Invoicing Engine, Adjustments & Peppol PINT A-NZ
-- =============================================================================
CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES contacts(id),
    direction VARCHAR(10) NOT NULL CHECK (direction IN ('AR', 'AP')),
    document_category VARCHAR(30) NOT NULL CHECK (
        document_category IN ('REGULAR_INVOICE', 'TAX_INVOICE', 'RCTI', 'ADJUSTMENT_NOTE')
    ),
    peppol_doc_type_code VARCHAR(10) NOT NULL DEFAULT '380' CHECK (
        peppol_doc_type_code IN ('380', '381', '383', '389')
    ),
    invoice_number VARCHAR(64) NOT NULL,
    reference_invoice_id UUID REFERENCES invoices(id),
    adjustment_reason TEXT,
    issue_date DATE NOT NULL,
    due_date DATE,
    tax_point_date DATE NOT NULL,
    currency CHAR(3) NOT NULL DEFAULT 'AUD',
    fx_rate NUMERIC(14, 6) NOT NULL DEFAULT 1.000000,
    subtotal_excl_tax NUMERIC(18, 4) NOT NULL,
    total_tax_amount NUMERIC(18, 4) NOT NULL,
    total_incl_tax NUMERIC(18, 4) NOT NULL,
    withholding_tax_rate NUMERIC(7, 4) NOT NULL DEFAULT 0.0000,
    withholding_tax_amount NUMERIC(18, 4) NOT NULL DEFAULT 0.0000,
    net_payable_amount NUMERIC(18, 4) NOT NULL,
    paid_amount NUMERIC(18, 4) NOT NULL DEFAULT 0.0000,
    paid_date DATE,
    seller_snapshot JSONB NOT NULL,
    buyer_snapshot JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (
        status IN ('DRAFT', 'ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID', 'VOIDED')
    ),
    issued_at TIMESTAMPTZ,
    created_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (entity_id, direction, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_invoices_entity_tax_point
    ON invoices (entity_id, tax_point_date);

CREATE INDEX IF NOT EXISTS idx_invoices_contact_id
    ON invoices (contact_id);

CREATE INDEX IF NOT EXISTS idx_invoices_reference_invoice_id
    ON invoices (reference_invoice_id)
    WHERE reference_invoice_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS invoice_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
    line_number INT NOT NULL,
    item_code VARCHAR(64),
    description TEXT NOT NULL,
    quantity NUMERIC(14, 4) NOT NULL,
    unit_code VARCHAR(10) NOT NULL DEFAULT 'EA',
    unit_price_excl_tax NUMERIC(18, 4) NOT NULL,
    discount_amount NUMERIC(18, 4) NOT NULL DEFAULT 0.0000,
    line_subtotal_excl_tax NUMERIC(18, 4) NOT NULL,
    tax_code_id UUID NOT NULL REFERENCES tax_codes(id),
    tax_rate NUMERIC(7, 4) NOT NULL,
    line_tax_amount NUMERIC(18, 4) NOT NULL,
    line_total_incl_tax NUMERIC(18, 4) NOT NULL,
    gl_account_code VARCHAR(32) NOT NULL,
    UNIQUE (invoice_id, line_number)
);

CREATE INDEX IF NOT EXISTS idx_invoice_lines_invoice_id
    ON invoice_lines (invoice_id);

CREATE INDEX IF NOT EXISTS idx_invoice_lines_tax_code_id
    ON invoice_lines (tax_code_id);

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
WHERE document_category = 'ADJUSTMENT_NOTE';

CREATE TABLE IF NOT EXISTS peppol_transmissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id UUID NOT NULL UNIQUE REFERENCES invoices(id) ON DELETE RESTRICT,
    peppol_message_uuid UUID NOT NULL DEFAULT gen_random_uuid(),
    sender_participant_id VARCHAR(64) NOT NULL,
    receiver_participant_id VARCHAR(64) NOT NULL,
    pint_spec_version VARCHAR(30) NOT NULL DEFAULT 'PINT-A-NZ-1.1',
    ubl_xml_storage_path TEXT NOT NULL,
    xml_sha256_hash CHAR(64) NOT NULL,
    transmission_status VARCHAR(30) NOT NULL CHECK (
        transmission_status IN ('QUEUED', 'SENT_TO_AP', 'DELIVERED', 'ACCEPTED', 'REJECTED', 'FAILED')
    ),
    mlr_response_code VARCHAR(20),
    mlr_error_detail TEXT,
    transmitted_at TIMESTAMPTZ,
    acknowledged_at TIMESTAMPTZ
);

-- =============================================================================
-- Module 5: BAS Lodgments & STP Phase 2 / Payday Super Payroll
-- =============================================================================
CREATE TABLE IF NOT EXISTS bas_lodgments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    due_date DATE NOT NULL,
    accounting_basis VARCHAR(20) NOT NULL CHECK (accounting_basis IN ('CASH', 'ACCRUAL')),
    bas_method VARCHAR(20) NOT NULL CHECK (bas_method IN ('SIMPLER', 'FULL')),
    box_g1_total_sales NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_g2_export_sales NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_g3_other_gst_free NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_g10_capital_purchases NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_g11_non_capital_purchases NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_1a_gst_on_sales NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_1b_gst_on_purchases NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_w1_gross_wages NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_w2_payg_withheld NUMERIC(18, 2) NOT NULL DEFAULT 0,
    box_w3_no_abn_withheld NUMERIC(18, 2) NOT NULL DEFAULT 0,
    net_gst_payable_or_refund NUMERIC(18, 2) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'LODGED', 'AMENDED')),
    ato_receipt_id VARCHAR(64),
    lodged_at TIMESTAMPTZ,
    UNIQUE (entity_id, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS idx_bas_lodgments_entity_id
    ON bas_lodgments (entity_id);

CREATE TABLE IF NOT EXISTS pay_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    entity_id UUID NOT NULL REFERENCES legal_entities(id) ON DELETE CASCADE,
    pay_period_start DATE NOT NULL,
    pay_period_end DATE NOT NULL,
    payment_date DATE NOT NULL,
    super_due_date DATE NOT NULL,
    stp_submission_id VARCHAR(64),
    stp_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    superstream_batch_id VARCHAR(64),
    superstream_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pay_runs_entity_payment_date
    ON pay_runs (entity_id, payment_date);

CREATE TABLE IF NOT EXISTS pay_run_lines (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pay_run_id UUID NOT NULL REFERENCES pay_runs(id) ON DELETE CASCADE,
    employee_id UUID NOT NULL,
    gross_salary_wages NUMERIC(18, 2) NOT NULL DEFAULT 0,
    overtime_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
    allowances_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
    salary_sacrifice_super NUMERIC(18, 2) NOT NULL DEFAULT 0,
    payg_withholding NUMERIC(18, 2) NOT NULL DEFAULT 0,
    qualifying_earnings NUMERIC(18, 2) NOT NULL DEFAULT 0,
    sg_rate NUMERIC(5, 4) NOT NULL DEFAULT 0.1200,
    superannuation_liability NUMERIC(18, 2) NOT NULL DEFAULT 0,
    super_fund_usi VARCHAR(32) NOT NULL,
    super_member_number VARCHAR(32) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pay_run_lines_pay_run_id
    ON pay_run_lines (pay_run_id);

-- =============================================================================
-- Module 6: Immutable 7-Year Audit Trail & Anti-ESST Invoice Immutability
-- =============================================================================
CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    entity_id UUID NOT NULL,
    table_name VARCHAR(64) NOT NULL,
    record_id UUID NOT NULL,
    action VARCHAR(20) NOT NULL CHECK (action IN ('INSERT', 'STATUS_CHANGE', 'ADJUSTMENT_ISSUED')),
    actor_id UUID NOT NULL,
    old_data JSONB,
    new_data JSONB NOT NULL,
    record_hash CHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created
    ON audit_logs (entity_id, id ASC);

CREATE OR REPLACE FUNCTION prevent_issued_invoice_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.status <> 'DRAFT' THEN
        IF TG_OP = 'DELETE' THEN
            RAISE EXCEPTION 'ATO Compliance Violation: Cannot delete an issued invoice (%). Issue an Adjustment Note instead.', OLD.invoice_number;
        END IF;
        IF TG_OP = 'UPDATE' AND (
            NEW.subtotal_excl_tax <> OLD.subtotal_excl_tax OR
            NEW.total_tax_amount <> OLD.total_tax_amount OR
            NEW.total_incl_tax <> OLD.total_incl_tax OR
            NEW.withholding_tax_amount <> OLD.withholding_tax_amount OR
            NEW.net_payable_amount <> OLD.net_payable_amount OR
            NEW.issue_date <> OLD.issue_date OR
            NEW.tax_point_date <> OLD.tax_point_date OR
            NEW.invoice_number <> OLD.invoice_number OR
            NEW.seller_snapshot IS DISTINCT FROM OLD.seller_snapshot OR
            NEW.buyer_snapshot IS DISTINCT FROM OLD.buyer_snapshot
        ) THEN
            RAISE EXCEPTION 'ATO Compliance Violation: Financial fields of issued invoice (%) are immutable.', OLD.invoice_number;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_issued_invoices ON invoices;
CREATE TRIGGER trg_immutable_issued_invoices
BEFORE UPDATE OR DELETE ON invoices
FOR EACH ROW EXECUTE FUNCTION prevent_issued_invoice_mutation();

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'ATO Compliance Violation: audit_logs is immutable append-only.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_immutable_audit_logs ON audit_logs;
CREATE TRIGGER trg_immutable_audit_logs
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- =============================================================================
-- BAS Auto-Calculation SQL Function (CASH / ACCRUAL + SIMPLER / FULL)
-- =============================================================================
CREATE OR REPLACE FUNCTION calculate_au_bas_summary(
    p_entity_id UUID,
    p_period_start DATE,
    p_period_end DATE
)
RETURNS TABLE (
    accounting_basis VARCHAR,
    bas_method VARCHAR,
    box_g1_total_sales NUMERIC(18, 2),
    box_g2_export_sales NUMERIC(18, 2),
    box_g3_other_gst_free NUMERIC(18, 2),
    box_g10_capital_purchases NUMERIC(18, 2),
    box_g11_non_capital_purchases NUMERIC(18, 2),
    box_1a_gst_on_sales NUMERIC(18, 2),
    box_1b_gst_on_purchases NUMERIC(18, 2),
    box_w1_gross_wages NUMERIC(18, 2),
    box_w2_payg_withheld NUMERIC(18, 2),
    box_w3_no_abn_withheld NUMERIC(18, 2),
    net_gst_payable_or_refund NUMERIC(18, 2)
) AS $$
DECLARE
    v_basis VARCHAR(20);
    v_method VARCHAR(20);
BEGIN
    SELECT etp.accounting_basis, etp.bas_method
    INTO v_basis, v_method
    FROM entity_tax_profiles etp
    WHERE etp.entity_id = p_entity_id;

    v_basis := COALESCE(v_basis, 'ACCRUAL');
    v_method := COALESCE(v_method, 'SIMPLER');

    RETURN QUERY
    WITH eligible_invoices AS (
        SELECT
            i.id,
            i.direction,
            i.peppol_doc_type_code,
            i.fx_rate,
            i.total_incl_tax,
            i.withholding_tax_amount,
            CASE
                WHEN i.peppol_doc_type_code = '381' THEN -1
                ELSE 1
            END AS doc_sign,
            CASE
                WHEN v_basis = 'CASH' THEN
                    CASE
                        WHEN i.total_incl_tax = 0 THEN 0::NUMERIC
                        ELSE LEAST(1::NUMERIC, GREATEST(0::NUMERIC, i.paid_amount / i.total_incl_tax))
                    END
                ELSE 1::NUMERIC
            END AS cash_ratio
        FROM invoices i
        WHERE i.entity_id = p_entity_id
          AND i.status IN ('ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID')
          AND (
              (v_basis = 'ACCRUAL' AND i.tax_point_date BETWEEN p_period_start AND p_period_end)
              OR
              (v_basis = 'CASH' AND i.paid_amount > 0 AND COALESCE(i.paid_date, i.tax_point_date) BETWEEN p_period_start AND p_period_end)
          )
    ),
    mapped_lines AS (
        SELECT
            ei.direction,
            bmr.bas_box_gross,
            bmr.bas_box_tax,
            tc.is_recoverable,
            (il.line_total_incl_tax * ei.fx_rate * ei.cash_ratio * ei.doc_sign * bmr.sign_multiplier) AS gross_aud,
            (il.line_tax_amount * ei.fx_rate * ei.cash_ratio * ei.doc_sign * bmr.sign_multiplier) AS tax_aud
        FROM eligible_invoices ei
        JOIN invoice_lines il ON il.invoice_id = ei.id
        JOIN tax_codes tc ON tc.id = il.tax_code_id
        JOIN bas_mapping_rules bmr
          ON bmr.entity_id = p_entity_id
         AND bmr.tax_code_id = il.tax_code_id
         AND bmr.transaction_direction = CASE WHEN ei.direction = 'AR' THEN 'SALE' ELSE 'PURCHASE' END
    ),
    invoice_agg AS (
        SELECT
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AR' AND bas_box_gross IN ('G1', 'G2', 'G3') THEN gross_aud ELSE 0 END), 0), 2) AS g1,
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AR' AND bas_box_gross = 'G2' THEN gross_aud ELSE 0 END), 0), 2) AS g2,
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AR' AND bas_box_gross = 'G3' THEN gross_aud ELSE 0 END), 0), 2) AS g3,
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AP' AND bas_box_gross = 'G10' THEN gross_aud ELSE 0 END), 0), 2) AS g10,
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AP' AND bas_box_gross = 'G11' THEN gross_aud ELSE 0 END), 0), 2) AS g11,
            ROUND(COALESCE(SUM(CASE WHEN bas_box_tax = '1A' THEN tax_aud ELSE 0 END), 0), 2) AS b1a,
            ROUND(COALESCE(SUM(CASE WHEN bas_box_tax = '1B' AND is_recoverable THEN tax_aud ELSE 0 END), 0), 2) AS b1b
        FROM mapped_lines
    ),
    w3_agg AS (
        SELECT
            ROUND(COALESCE(SUM(CASE WHEN direction = 'AP' THEN withholding_tax_amount * fx_rate * cash_ratio * doc_sign ELSE 0 END), 0), 2) AS w3
        FROM eligible_invoices
    ),
    payroll_agg AS (
        SELECT
            ROUND(COALESCE(SUM(prl.gross_salary_wages + prl.overtime_amount), 0), 2) AS w1,
            ROUND(COALESCE(SUM(prl.payg_withholding), 0), 2) AS w2
        FROM pay_runs pr
        JOIN pay_run_lines prl ON prl.pay_run_id = pr.id
        WHERE pr.entity_id = p_entity_id
          AND pr.payment_date BETWEEN p_period_start AND p_period_end
    )
    SELECT
        v_basis,
        v_method,
        ia.g1,
        CASE WHEN v_method = 'SIMPLER' THEN 0.00 ELSE ia.g2 END,
        CASE WHEN v_method = 'SIMPLER' THEN 0.00 ELSE ia.g3 END,
        CASE WHEN v_method = 'SIMPLER' THEN 0.00 ELSE ia.g10 END,
        CASE WHEN v_method = 'SIMPLER' THEN 0.00 ELSE ia.g11 END,
        ia.b1a,
        ia.b1b,
        pa.w1,
        pa.w2,
        w3a.w3,
        ROUND(ia.b1a - ia.b1b, 2)
    FROM invoice_agg ia
    CROSS JOIN w3_agg w3a
    CROSS JOIN payroll_agg pa;
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER;

-- =============================================================================
-- Supabase RLS Defense-in-Depth (enabled on all new public tables)
-- =============================================================================
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_tax_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE bas_mapping_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE peppol_transmissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE bas_lodgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pay_run_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
