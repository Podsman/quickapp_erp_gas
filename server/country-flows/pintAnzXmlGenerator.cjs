/**
 * Peppol PINT A-NZ (UBL 2.1) XML Generator
 * Generates Invoice (380/389/383) and CreditNote (381) conforming to urn:peppol:pint:billing-1@aunz-1
 * with SHA-256 integrity hash for peppol_transmissions.
 */

const crypto = require('node:crypto');

function escapeXml(unsafe) {
  return String(unsafe == null ? '' : unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatAmount(amount) {
  return Number(amount || 0).toFixed(2);
}

function extractAbnDigits(party = {}) {
  const fromAbn = party.abn ? String(party.abn).replace(/\D/g, '') : '';
  if (fromAbn) return fromAbn;
  if (party.peppolEndpointId && String(party.peppolEndpointId).startsWith('0151:')) {
    return String(party.peppolEndpointId).split(':')[1].replace(/\D/g, '');
  }
  return '';
}

function renderPartyXml(party = {}, isSupplier = true) {
  const tagParty = isSupplier ? 'cac:AccountingSupplierParty' : 'cac:AccountingCustomerParty';
  const abn = extractAbnDigits(party);
  const endpointId = party.peppolEndpointId || (abn ? `0151:${abn}` : '');
  const schemeId = endpointId.includes(':') ? endpointId.split(':')[0] : '0151';
  const endpointValue = endpointId.includes(':') ? endpointId.split(':')[1] : endpointId;
  const addr = party.address || {};

  const partyName = escapeXml(party.tradingName || party.legalName || 'Unknown');
  const legalName = escapeXml(party.legalName || party.tradingName || 'Unknown');
  const subentity = addr.countrySubentity || addr.stateCode || '';

  return `
  <${tagParty}>
    <cac:Party>${
      endpointValue
        ? `\n      <cbc:EndpointID schemeID="${escapeXml(schemeId)}">${escapeXml(endpointValue)}</cbc:EndpointID>`
        : ''
    }
      <cac:PartyName>
        <cbc:Name>${partyName}</cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        <cbc:StreetName>${escapeXml(addr.streetName || '')}</cbc:StreetName>
        <cbc:CityName>${escapeXml(addr.cityName || '')}</cbc:CityName>
        <cbc:PostalZone>${escapeXml(addr.postalZone || '')}</cbc:PostalZone>${
          subentity
            ? `\n        <cbc:CountrySubentity>${escapeXml(subentity)}</cbc:CountrySubentity>`
            : ''
        }
        <cac:Country>
          <cbc:IdentificationCode>${escapeXml(addr.countryCode || 'AU')}</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>${
        abn
          ? `\n      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${legalName}</cbc:RegistrationName>
        <cbc:CompanyID schemeID="0151">${escapeXml(abn)}</cbc:CompanyID>
      </cac:PartyLegalEntity>`
          : `\n      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${legalName}</cbc:RegistrationName>
      </cac:PartyLegalEntity>`
      }
    </cac:Party>
  </${tagParty}>`;
}

function generatePeppolPintAnzXml(input = {}) {
  const evaluated = input.evaluated || {};
  if (!evaluated.isValid) {
    throw new Error(
      `Không thể sinh XML Peppol PINT A-NZ khi hóa đơn chưa hợp lệ: ${(evaluated.errors || []).join('; ')}`
    );
  }

  const customizationId = 'urn:peppol:pint:billing-1@aunz-1';
  const profileId = 'urn:peppol:pint:billing-1@aunz-1';
  const currency = String(input.currency || 'AUD').trim().toUpperCase();

  const isCreditNote = evaluated.peppolDocTypeCode === '381';
  const rootElement = isCreditNote ? 'CreditNote' : 'Invoice';
  const xmlns = isCreditNote
    ? 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2'
    : 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';

  const typeCodeTag = isCreditNote ? 'cbc:CreditNoteTypeCode' : 'cbc:InvoiceTypeCode';
  const lineTag = isCreditNote ? 'cac:CreditNoteLine' : 'cac:InvoiceLine';
  const qtyTag = isCreditNote ? 'cbc:CreditedQuantity' : 'cbc:InvoicedQuantity';

  const taxGroupsMap = new Map();
  for (const line of evaluated.lines || []) {
    const ratePct = Number((Number(line.taxRate || 0) * 100).toFixed(2));
    const categoryCode = line.peppolTaxCategory || 'S';
    const key = `${categoryCode}_${ratePct}`;
    const existing = taxGroupsMap.get(key);
    if (existing) {
      existing.taxableAmount = Number((existing.taxableAmount + Number(line.lineSubtotalExclTax || 0)).toFixed(2));
      existing.taxAmount = Number((existing.taxAmount + Number(line.lineTaxAmount || 0)).toFixed(2));
    } else {
      taxGroupsMap.set(key, {
        categoryCode,
        taxRatePct: ratePct,
        taxableAmount: Number(Number(line.lineSubtotalExclTax || 0).toFixed(2)),
        taxAmount: Number(Number(line.lineTaxAmount || 0).toFixed(2))
      });
    }
  }

  const taxSubtotalsXml = Array.from(taxGroupsMap.values())
    .map(
      grp => `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${escapeXml(currency)}">${formatAmount(grp.taxableAmount)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${escapeXml(currency)}">${formatAmount(grp.taxAmount)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${escapeXml(grp.categoryCode)}</cbc:ID>
        <cbc:Percent>${grp.taxRatePct.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>GST</cbc:ID>
        </cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`
    )
    .join('');

  const payment = input.payment;
  const paymentMeansXml =
    payment && (payment.accountNumber || payment.bsb)
      ? `
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>${escapeXml(payment.paymentMeansCode || '30')}</cbc:PaymentMeansCode>
    <cac:PayeeFinancialAccount>
      <cbc:ID>${escapeXml([payment.bsb, payment.accountNumber].filter(Boolean).join(' '))}</cbc:ID>${
        payment.accountName
          ? `\n      <cbc:Name>${escapeXml(payment.accountName)}</cbc:Name>`
          : ''
      }
    </cac:PayeeFinancialAccount>
  </cac:PaymentMeans>`
      : '';

  const linesXml = (evaluated.lines || [])
    .map(line => {
      const ratePct = Number((Number(line.taxRate || 0) * 100).toFixed(2));
      return `
  <${lineTag}>
    <cbc:ID>${line.lineNumber}</cbc:ID>
    <${qtyTag} unitCode="${escapeXml(line.unitCode || 'EA')}">${line.quantity}</${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${formatAmount(line.lineSubtotalExclTax)}</cbc:LineExtensionAmount>
    <cac:Item>${
      line.itemCode
        ? `\n      <cac:SellersItemIdentification><cbc:ID>${escapeXml(line.itemCode)}</cbc:ID></cac:SellersItemIdentification>`
        : ''
    }
      <cbc:Name>${escapeXml(line.description || '')}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${escapeXml(line.peppolTaxCategory || 'S')}</cbc:ID>
        <cbc:Percent>${ratePct.toFixed(2)}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>GST</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${escapeXml(currency)}">${formatAmount(line.unitPriceExclTax)}</cbc:PriceAmount>
    </cac:Price>
  </${lineTag}>`;
    })
    .join('');

  const billingRefId = input.referenceInvoiceNumber || input.referenceInvoiceId || input.invoiceId || '';

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<${rootElement} xmlns="${xmlns}"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>${customizationId}</cbc:CustomizationID>
  <cbc:ProfileID>${profileId}</cbc:ProfileID>
  <cbc:ID>${escapeXml(input.invoiceNumber || '')}</cbc:ID>
  <cbc:IssueDate>${escapeXml(input.issueDate || '')}</cbc:IssueDate>${
    !isCreditNote && input.dueDate
      ? `\n  <cbc:DueDate>${escapeXml(input.dueDate)}</cbc:DueDate>`
      : ''
  }
  <${typeCodeTag}>${escapeXml(evaluated.peppolDocTypeCode)}</${typeCodeTag}>${
    input.note ? `\n  <cbc:Note>${escapeXml(input.note)}</cbc:Note>` : ''
  }
  <cbc:DocumentCurrencyCode>${escapeXml(currency)}</cbc:DocumentCurrencyCode>${
    input.buyerReference
      ? `\n  <cbc:BuyerReference>${escapeXml(input.buyerReference)}</cbc:BuyerReference>`
      : ''
  }${
    input.orderReference
      ? `\n  <cac:OrderReference><cbc:ID>${escapeXml(input.orderReference)}</cbc:ID></cac:OrderReference>`
      : ''
  }${
    isCreditNote && billingRefId
      ? `\n  <cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${escapeXml(billingRefId)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>`
      : ''
  }
  ${renderPartyXml(input.seller, true)}
  ${renderPartyXml(input.buyer, false)}${paymentMeansXml}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${escapeXml(currency)}">${formatAmount(evaluated.totalTaxAmount)}</cbc:TaxAmount>${taxSubtotalsXml}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${escapeXml(currency)}">${formatAmount(evaluated.subtotalExclTax)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${escapeXml(currency)}">${formatAmount(evaluated.subtotalExclTax)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${escapeXml(currency)}">${formatAmount(evaluated.totalInclTax)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${escapeXml(currency)}">${formatAmount(evaluated.netPayableAmount)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${linesXml}
</${rootElement}>`.trim();

  const sha256Hash = crypto.createHash('sha256').update(xml, 'utf8').digest('hex');

  return {
    xml,
    sha256Hash,
    customizationId,
    profileId,
    rootElement
  };
}

module.exports = {
  generatePeppolPintAnzXml
};
