# FEFO and Hamper Mobile Experience

## Goal

Improve the mobile experience for FEFO allocation, new Hamper order entry, and
Festive warehouse management. Resolve the clipped, desktop-shaped workflows
shown in the supplied screenshots and make mobile navigation/loading behavior
reliable.

## Chosen approach

Adapt the existing FEFO modal, Hamper order form, and warehouse workspace for
mobile. Reuse the existing DOM identifiers, validation, authorization,
allocation, persistence, and server calls. Do not create a second business
workflow or backend.

On narrow screens, present FEFO lot rows as readable stacked cards with
touch-sized allocation inputs. Keep the existing desktop table presentation.
Reflow the new-order form and its summary/actions for a narrow viewport; keep
the product list usable with intentional horizontal scrolling where its
columns cannot be condensed. Reflow warehouse dashboard controls and content
without hiding actions.

Review the mobile launch/return path for the Festive workspace and its
sub-flows. Loading, empty, and server-error states must remain visible and
recoverable. Repeated opens or stale asynchronous responses must not leave the
mobile shell or workspace stuck.

## Alternatives considered

1. Add responsive CSS only. This is the smallest change, but leaves the FEFO
   lot table and Hamper product table difficult to use on phones.
2. Adapt the existing screens and lifecycle for mobile (chosen). This improves
   mobile usability while preserving shared controls and business logic.
3. Build separate native mobile screens. This provides more layout freedom but
   duplicates UI state and increases the risk of divergent allocation and
   saving behavior.

## Scope and constraints

- Limit layout changes to `body.mobile-flow-active` or the mobile shell.
- Preserve desktop layout and all current FEFO, Hamper order, and warehouse
  actions.
- Do not alter backend, data schema, authorization rules, or inventory logic.
- Keep existing permission checks and surface loading/save errors explicitly.
- Do not introduce fake success states or silently discard user input.

## Acceptance criteria

- FEFO can be opened and used at phone width without clipping the main actions
  or requiring page-level horizontal scrolling. Lot allocation, shortage
  validation, automatic allocation, and export-voucher handoff still use the
  existing functions.
- Hamper order entry remains usable at phone width: inputs and save/cancel
  actions are reachable, product rows have a deliberate scrolling strategy,
  and no required action is hidden behind the viewport.
- Festive warehouse management remains navigable on mobile, exposes its
  existing controls, and returns to the mobile shell cleanly.
- Loading, empty, and failure states are distinguishable; retry/opening again
  does not leave stale data or a stuck loading state.
- New CSS is mobile-scoped and desktop rendering is unchanged.

## Validation

- Add focused UI tests for mobile FEFO, new Hamper order entry, and warehouse
  management layout/navigation.
- Run existing Festive warehouse tests and the mobile layout checks.
- Verify mobile-only CSS scoping and run the relevant desktop regression tests.
