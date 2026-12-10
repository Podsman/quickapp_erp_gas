# Lounge AutomateConfig Product Management Design

## Goal

Replace the Lounge material stock table's fabricated products and quantities
with real product configuration rows from the existing `AutomateConfig` sheet.
Allow authorized administrators to add, edit, and delete configurations used by
the three-step food safety automation without replacing or recreating the sheet.

## User experience

- Keep the existing Lounge workspace and movement/export entry points.
- Replace stock-only columns (current stock, minimum stock, and stock status)
  and per-row fake inbound action with AutomateConfig fields.
- Provide views for All, Step 1.1, Step 1.2, Step 2, and Step 3, plus a search
  over product code and name.
- Show configured products for Steps 1.1, 1.2, and 2 with add, edit, and delete
  actions. Use a modal form whose fields match the selected section.
- Show Step 3 as a read-only projection of Step 2. Step 3 remains automatically
  linked; changes to Step 2 are reflected in the Step 3 view.
- Show explicit loading, empty, and error states. Refresh the list after a
  successful mutation, and ask for confirmation before deleting a configuration.
- Remove all fallback behavior that fabricates stock quantities or uses
  `lounge_stock_cache` as the source of product configuration.

## Data model

Keep the current `AutomateConfig` sheet and its section markers. Product
configuration is stored in columns A:I:

| Column | Step 1.1 / 1.2 | Step 2 |
| --- | --- | --- |
| A | Product code | Product code |
| B | Product name | Product name |
| C | Quantity expression/range | Quantity expression or Step 1 link |
| D | Unit | Unit |
| E | Category 2 | Recipe/details |
| F | Category 3 | Optional category |
| G | Brand | Brand |
| H | Origin | Origin |
| I | Expiration/use-by text | Expiration/use-by text |

Section labels in column A identify Step 1.1, Step 1.2, and Step 2. The parser
must preserve quantity expressions as text (for example `500-1000` or a
Step 1-linked expression), rather than coercing them to a number.

The sheet's Chef configuration in columns J:L and any other sheet data must
remain untouched by product CRUD. Step 3 has no independent AutomateConfig
section and is computed from Step 2, so the UI must not write Step 3 rows.

## Backend and authorization

- Add a read endpoint returning section-tagged product records with row number
  and a version value for safe edits.
- Add update/create and delete endpoints that receive a valid session token,
  validate the section and fields, and re-check the target row under the
  existing script lock.
- Because product configuration is shared by every store and has no store
  column, restrict mutations to global administrators (`admin` and
  `superadmin`) and enforce this on the server.
- Validate that an edit/delete target still belongs to the requested section
  and matches its version. Reject stale, malformed, or unauthorized requests
  without changing the sheet.
- Insert new rows at the end of the requested section, before the next section
  marker when one exists. If the section is last, append after existing sheet
  data. Use whole-row insertion so data in other columns, including J:L, shifts
  without being overwritten.
- Delete a product by clearing only A:I on its verified row. Do not delete the
  entire spreadsheet row, which could remove or shift unrelated Chef data.
- Reject duplicate product codes within a section and return explicit errors
  for missing sheets, invalid fields, stale rows, and permission failures.

## Frontend integration

- Replace the Lounge stock cache/master-product sample loader with a backend
  AutomateConfig loader.
- Render the section views using the fields present in the selected step and
  escape values before inserting them into HTML.
- Use a single create/edit form that conditionally shows the applicable fields;
  require code and name, while preserving valid expressions in quantity fields.
- Keep existing Movement CSV and stock-request navigation actions unchanged;
  remove the row action that only increments a fake local stock quantity.
- After successful create/edit/delete, reload the selected section and update
  the overview count from real configured records.

## Verification

- Add backend tests for section parsing, create/update/delete, preserved
  quantity expressions, section-boundary insertion, and preservation of J:L.
- Add authorization and stale-version tests; verify invalid or unauthorized
  mutations do not alter any sheet values.
- Add Lounge UI tests proving the sample cache path is unused, Step 3 is
  read-only, and CRUD actions call the new endpoints.
- Run the focused Lounge/FoodSafety tests and the GAS build.
