# Retail POS Stock Label and Pending E-Invoice Receipt

## Context

The Retail POS browser smoke suite exposes two failures:

1. The unknown-stock product card is expected to show `Tồn: —`, but the
   automatic translation matcher normalizes punctuation and treats the entire
   text node as a translatable label. The rendered node loses the stock value.
2. The pending e-invoice receipt smoke test invokes receipt rendering without
   the signed-in account address. Receipt rendering correctly stops when that
   required address is missing, so the test never reaches its pending-status
   assertions.

## Design

Render the stock badge as separate label and value elements. Give the label an
explicit localization key with Vietnamese and English values; render the
dynamic stock value independently so punctuation normalization cannot replace
it. Unknown stock continues to display an em dash, and known stock continues
to display its numeric quantity.

Update the e-invoice pending-receipt smoke test setup to provide an account
address, matching the authenticated application state required by POS receipt
rendering. Do not remove or weaken the missing-address guard.

## Scope and behavior

- Preserve existing stock availability semantics and tooltip text.
- Preserve the receipt's pending-provider status, disclaimer, and privacy
  handling.
- Do not change VAT issuance/provider behavior or address fallback rules.
- Do not modify the other two unrelated failures in the full POS smoke suite.

## Verification

Run the two affected browser smoke tests and the complete Retail POS browser
smoke suite. Also run the focused POS backend/modal regression tests and
`git diff --check`.
