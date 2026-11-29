/**
 * Australia (AU) BAS Aggregation Engine (CASH / ACCRUAL + SIMPLER / FULL)
 * & STP Phase 2 / Payday Super (12% SG, +7 business days due date).
 */

const { roundMoney } = require('./auTaxRuleEngine.cjs');

const AU_PAYDAY_SUPER_RATE = 0.12; // 12% SG effective 01/07/2026
const AU_SUPER_MAX_CONTRIB_BASE_ANNUAL = 270830; // Annual qualifying earnings cap (AUD)

/**
 * Add N Australian business days (Mon-Fri) to YYYY-MM-DD date string.
 */
function addAustralianBusinessDays(dateStr, businessDays = 7) {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) {
    throw new Error('Ngày trả lương (paymentDate) phải đúng định dạng YYYY-MM-DD.');
  }
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  let remaining = Math.max(0, Number(businessDays) || 0);
  while (remaining > 0) {
    dt.setUTCDate(dt.getUTCDate() + 1);
    const day = dt.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining--;
    }
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Evaluate STP Phase 2 & Payday Super (12% SG) pay run lines.
 */
function evaluateAuPayRun(input = {}) {
  const payPeriodStart = String(input.payPeriodStart || '').trim();
  const payPeriodEnd = String(input.payPeriodEnd || '').trim();
  const paymentDate = String(input.paymentDate || '').trim();
  if (!payPeriodStart || !payPeriodEnd || !paymentDate) {
    throw new Error('payPeriodStart, payPeriodEnd và paymentDate là bắt buộc.');
  }
  const superDueDate = addAustralianBusinessDays(paymentDate, 7);
  const sgRate = input.sgRate !== undefined ? Number(input.sgRate) : AU_PAYDAY_SUPER_RATE;
  const periodsPerYear = Number(input.periodsPerYear || 26); // Default fortnightly (26) or 12 monthly / 52 weekly
  const periodCap = roundMoney(AU_SUPER_MAX_CONTRIB_BASE_ANNUAL / Math.max(1, periodsPerYear));

  const lines = (Array.isArray(input.lines) ? input.lines : []).map((line, idx) => {
    const grossSalaryWages = roundMoney(line.grossSalaryWages || 0);
    const overtimeAmount = roundMoney(line.overtimeAmount || 0);
    const salarySacrificeSuper = roundMoney(line.salarySacrificeSuper || 0);
    const paygWithholding = roundMoney(line.paygWithholding || 0);

    // Ordinary Time Earnings (qualifying earnings) capped at per-period annual cap equivalent
    const rawQualifying = line.qualifyingEarnings !== undefined
      ? roundMoney(line.qualifyingEarnings)
      : grossSalaryWages;
    const qualifyingEarnings = roundMoney(Math.min(Math.max(0, rawQualifying), periodCap));
    const superannuationLiability = roundMoney(qualifyingEarnings * sgRate);

    return {
      employeeId: String(line.employeeId || `emp-${idx + 1}`),
      grossSalaryWages,
      overtimeAmount,
      allowancesBreakdown: line.allowancesBreakdown && typeof line.allowancesBreakdown === 'object'
        ? line.allowancesBreakdown
        : {},
      salarySacrificeSuper,
      paygWithholding,
      qualifyingEarnings,
      sgRate,
      superannuationLiability,
      superFundUsi: String(line.superFundUsi || '').trim(),
      superMemberNumber: String(line.superMemberNumber || '').trim()
    };
  });

  const totals = lines.reduce(
    (acc, l) => {
      acc.totalGrossWages = roundMoney(acc.totalGrossWages + l.grossSalaryWages + l.overtimeAmount);
      acc.totalPaygWithholding = roundMoney(acc.totalPaygWithholding + l.paygWithholding);
      acc.totalSuperannuation = roundMoney(acc.totalSuperannuation + l.superannuationLiability);
      return acc;
    },
    { totalGrossWages: 0, totalPaygWithholding: 0, totalSuperannuation: 0 }
  );

  return {
    payPeriodStart,
    payPeriodEnd,
    paymentDate,
    superDueDate,
    sgRate,
    periodCapAud: periodCap,
    ...totals,
    lines
  };
}

/**
 * Compute BAS summary boxes (G1, G2, G3, G10, G11, 1A, 1B, W1, W2, W3, netGstPayableOrRefund)
 * supporting ACCRUAL vs CASH basis, SIMPLER vs FULL BAS, Credit/Adjustment notes (-1),
 * non-recoverable INP, and 47% No-ABN withholding (W3).
 */
function calculateAuBasStatement({
  entityTaxProfile = {},
  taxCodes = [],
  basMappingRules = [],
  invoices = [],
  payRuns = [],
  periodStart,
  periodEnd
}) {
  const accountingBasis = String(entityTaxProfile.accountingBasis || 'ACCRUAL').toUpperCase() === 'CASH'
    ? 'CASH'
    : 'ACCRUAL';
  const basMethod = String(entityTaxProfile.basMethod || 'SIMPLER').toUpperCase() === 'FULL'
    ? 'FULL'
    : 'SIMPLER';

  const taxCodeById = new Map();
  const taxCodeByCode = new Map();
  for (const tc of taxCodes) {
    if (tc.id) taxCodeById.set(tc.id, tc);
    if (tc.code) taxCodeByCode.set(String(tc.code).toUpperCase(), tc);
  }

  const ruleMap = new Map();
  for (const rule of basMappingRules) {
    const key = `${rule.taxCodeId || rule.taxCode}::${String(rule.transactionDirection).toUpperCase()}`;
    ruleMap.set(key, rule);
  }

  let g1 = 0;
  let g2 = 0;
  let g3 = 0;
  let g10 = 0;
  let g11 = 0;
  let box1a = 0;
  let box1b = 0;
  let w3 = 0;
  let w1 = 0;
  let w2 = 0;

  const eligibleStatuses = new Set(['ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID']);

  for (const inv of invoices) {
    if (!eligibleStatuses.has(String(inv.status || '').toUpperCase())) continue;

    const effectiveDate = accountingBasis === 'CASH'
      ? String(inv.paidDate || inv.taxPointDate || inv.issueDate || '')
      : String(inv.taxPointDate || inv.issueDate || '');

    if (!effectiveDate || effectiveDate < periodStart || effectiveDate > periodEnd) continue;

    let cashRatio = 1;
    if (accountingBasis === 'CASH') {
      const paid = Number(inv.paidAmount || 0);
      const total = Number(inv.totalInclTax || 0);
      if (paid <= 0 || total <= 0) continue;
      cashRatio = Math.min(1, Math.max(0, paid / total));
    }

    const docSign = inv.peppolDocTypeCode === '381' ? -1 : 1;
    const fxRate = Number(inv.fxRate || 1);
    const txDir = inv.direction === 'AR' ? 'SALE' : 'PURCHASE';

    if (inv.direction === 'AP' && Number(inv.withholdingTaxAmount || 0) > 0) {
      w3 = roundMoney(w3 + Number(inv.withholdingTaxAmount) * fxRate * cashRatio * docSign);
    }

    for (const line of inv.lines || []) {
      const tc = taxCodeById.get(line.taxCodeId) || taxCodeByCode.get(String(line.taxCode || '').toUpperCase());
      const rule = (tc && ruleMap.get(`${tc.id}::${txDir}`)) ||
        ruleMap.get(`${line.taxCodeId || line.taxCode}::${txDir}`);
      if (!rule) continue;

      const signMult = Number(rule.signMultiplier || 1) * docSign;
      const grossAud = Number(line.lineTotalInclTax || 0) * fxRate * cashRatio * signMult;
      const taxAud = Number(line.lineTaxAmount || 0) * fxRate * cashRatio * signMult;

      if (inv.direction === 'AR') {
        if (rule.basBoxGross === 'G1' || rule.basBoxGross === 'G2' || rule.basBoxGross === 'G3') {
          g1 = roundMoney(g1 + grossAud);
        }
        if (rule.basBoxGross === 'G2') g2 = roundMoney(g2 + grossAud);
        if (rule.basBoxGross === 'G3') g3 = roundMoney(g3 + grossAud);
        if (rule.basBoxTax === '1A') box1a = roundMoney(box1a + taxAud);
      } else {
        if (rule.basBoxGross === 'G10') g10 = roundMoney(g10 + grossAud);
        if (rule.basBoxGross === 'G11') g11 = roundMoney(g11 + grossAud);
        const isRecoverable = tc ? tc.isRecoverable !== false : true;
        if (rule.basBoxTax === '1B' && isRecoverable) {
          box1b = roundMoney(box1b + taxAud);
        }
      }
    }
  }

  for (const run of payRuns) {
    const payDate = String(run.paymentDate || '');
    if (!payDate || payDate < periodStart || payDate > periodEnd) continue;
    for (const line of run.lines || []) {
      w1 = roundMoney(w1 + Number(line.grossSalaryWages || 0) + Number(line.overtimeAmount || 0));
      w2 = roundMoney(w2 + Number(line.paygWithholding || 0));
    }
  }

  return {
    periodStart,
    periodEnd,
    accountingBasis,
    basMethod,
    boxG1TotalSales: g1,
    boxG2ExportSales: basMethod === 'SIMPLER' ? 0 : g2,
    boxG3OtherGstFree: basMethod === 'SIMPLER' ? 0 : g3,
    boxG10CapitalPurchases: basMethod === 'SIMPLER' ? 0 : g10,
    boxG11NonCapitalPurchases: basMethod === 'SIMPLER' ? 0 : g11,
    box1aGstOnSales: box1a,
    box1bGstOnPurchases: box1b,
    boxW1GrossWages: w1,
    boxW2PaygWithheld: w2,
    boxW3NoAbnWithheld: w3,
    netGstPayableOrRefund: roundMoney(box1a - box1b)
  };
}

module.exports = {
  AU_PAYDAY_SUPER_RATE,
  AU_SUPER_MAX_CONTRIB_BASE_ANNUAL,
  addAustralianBusinessDays,
  calculateAuBasStatement,
  evaluateAuPayRun
};
