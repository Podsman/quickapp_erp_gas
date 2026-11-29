import { EvaluatedInvoiceResult, PartyInfo } from "./auTaxRuleEngine";

export interface PeppolPaymentInfo {
  paymentMeansCode?: string;
  bsb?: string;
  accountNumber?: string;
  accountName?: string;
}

export interface GeneratePintAnzXmlInput {
  invoiceId: string;
  invoiceNumber: string;
  referenceInvoiceId?: string;
  referenceInvoiceNumber?: string;
  issueDate: string;
  dueDate?: string;
  currency: string;
  buyerReference?: string;
  orderReference?: string;
  note?: string;
  seller: PartyInfo;
  buyer: PartyInfo;
  payment?: PeppolPaymentInfo;
  evaluated: EvaluatedInvoiceResult;
}

export interface GeneratedPintAnzArtifact {
  xml: string;
  sha256Hash: string;
  customizationId: string;
  profileId: string;
  rootElement: "Invoice" | "CreditNote";
}

export function generatePeppolPintAnzXml(input: GeneratePintAnzXmlInput): GeneratedPintAnzArtifact;
