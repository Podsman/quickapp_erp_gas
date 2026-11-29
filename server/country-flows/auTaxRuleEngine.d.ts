export type Direction = "AR" | "AP";
export type DocumentCategory =
  | "REGULAR_INVOICE"
  | "TAX_INVOICE"
  | "RCTI"
  | "ADJUSTMENT_NOTE";

export type PeppolTaxCategoryCode = "S" | "Z" | "E" | "O";

export interface Address {
  streetName?: string;
  cityName?: string;
  postalZone?: string;
  stateCode?: string;
  countrySubentity?: string;
  countryCode: string;
}

export interface PartyInfo {
  legalName: string;
  tradingName?: string;
  abn?: string;
  isGstRegistered?: boolean;
  peppolEndpointId?: string;
  address: Address;
}

export interface SupplierComplianceMeta {
  noAbnExemptionReason?:
    | "STATEMENT_BY_SUPPLIER"
    | "PRIVATE_RECREATIONAL"
    | "UNDER_THRESHOLD"
    | null;
  rctiAgreementActive?: boolean;
}

export interface InvoiceLineInput {
  lineNumber?: number;
  itemCode?: string;
  description: string;
  quantity: number;
  unitCode?: string;
  unitPriceExclTax: number;
  discountExclTax?: number;
  taxCode: string;
  taxRate: number;
  peppolTaxCategory: PeppolTaxCategoryCode;
  glAccountCode?: string;
}

export interface ComputedInvoiceLine extends InvoiceLineInput {
  lineNumber: number;
  unitCode: string;
  lineSubtotalExclTax: number;
  lineTaxAmount: number;
  lineTotalInclTax: number;
}

export interface EvaluateInvoiceInput {
  direction: Direction;
  requestedCategory?: DocumentCategory;
  adjustmentDirection?: "CREDIT" | "DEBIT";
  invoiceNumber: string;
  referenceInvoiceId?: string;
  referenceInvoiceNumber?: string;
  adjustmentReason?: string;
  issueDate: string;
  dueDate?: string;
  currency: string;
  fxRate?: number;
  entityTaxProfile: {
    isGstRegistered: boolean;
    gstRate?: number;
    noAbnWithholdingRate?: number;
    noAbnThresholdAud?: number;
    buyerInfoThresholdAud?: number;
  };
  seller: PartyInfo;
  buyer: PartyInfo;
  supplierMeta?: SupplierComplianceMeta;
  lines: InvoiceLineInput[];
}

export interface EvaluatedInvoiceResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  documentCategory: DocumentCategory;
  peppolDocTypeCode: "380" | "381" | "383" | "389";
  subtotalExclTax: number;
  totalTaxAmount: number;
  totalInclTax: number;
  withholdingTaxRate: number;
  withholdingTaxAmount: number;
  netPayableAmount: number;
  lines: ComputedInvoiceLine[];
}

export function roundMoney(value: number): number;
export function normalizeAustralianABN(abn?: string | null): string;
export function formatAustralianABN(abn?: string | null): string;
export function isValidAustralianABN(abn?: string | null): boolean;
export function isValidAustralianACN(acn?: string | null): boolean;
export function evaluateAustralianTaxRules(input: EvaluateInvoiceInput): EvaluatedInvoiceResult;
