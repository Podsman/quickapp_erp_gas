# Targeted Module i18n Design

## Context

The application ships Vietnamese, English, and French dictionaries in both
embedded HTML (`i18n_*.html`) and standalone JSON (`*.json`) forms. Several
requested employee and Lounge labels already have dictionary entries, but the
Lounge sub-screen title is injected as hard-coded Vietnamese HTML and the
Festive Movement Journal voucher title is static markup.

## Approved scope

- Keep the requested HR and ERP Access Control labels on their existing stable
  keys: shift scheduling, sales and KPI, RBAC authorization, and password and
  security.
- Keep Lounge SOP and Recipe/BOM labels on their existing keys, and render the
  active sub-screen title from the selected language rather than hard-coded
  Vietnamese markup.
- Add a stable key for the Festive Movement Journal voucher form title and
  translate it in Vietnamese, English, and French.
- Wire the supplied Festive Hamper report-card labels and order stock
  allocation dashboard heading, subtitle, and four KPI titles/descriptions to
  their existing or new stable keys.
- Keep embedded and standalone language dictionaries in sync.
- Preserve layout, actions, element IDs, and business behavior.

## Testing

Assert every requested key has a non-empty translation in all three language
dictionaries, the embedded and standalone dictionaries agree for those keys,
and Lounge/MJ titles resolve through i18n rather than fixed language text. Run
the focused i18n suite.
