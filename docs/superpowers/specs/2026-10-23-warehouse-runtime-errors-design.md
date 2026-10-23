# Warehouse Runtime Errors Repair Design

## Context

The warehouse client module in commit `750fba9` still exposes
`incrementVoucherSequence` on `window`, although the helper was removed when
voucher numbering moved to the current generation logic. This unresolved
identifier can stop the module while it initializes.

The reported `tbody` redeclaration is present only in an unrelated, uncommitted
employee module change; the committed employee module parses successfully. The
reported invalid-token error has not been reproduced from the committed client
modules. The sandbox and Tailwind CDN messages are warnings, not JavaScript
exceptions.

## Approved approach

Remove only the obsolete `window.incrementVoucherSequence` assignment. Preserve
`getNextVoucherSequence` and current voucher numbering behavior. Add a focused
regression test that parses the warehouse client script and asserts that it
does not export an undefined sequence helper.

Do not change the employee module, restructure module scopes, alter unrelated
dirty files, or deploy the application. Treat the invalid-token and `tbody`
deployment errors as unresolved until the deployed HTML/source that produced
them is available.

## Validation

Run the focused warehouse UI regression test and the existing warehouse and
purchase tests. Parse the committed client modules together to detect script
syntax errors. Review and commit only the warehouse module and its focused
test.
