# Employee Shift Roster Integration Design

## Status and scope

This design addresses the employee workspace's weekly shift matrix, which currently returns before rendering and has disabled edit, auto-schedule, and save handlers. It connects the interface to the existing Google Sheets `Roster` schedule and `List` shift catalog shown in the supplied workbook screenshots.

The implementation must inspect and validate the actual spreadsheet layout at runtime. The screenshots are evidence of the intended source sheets and visible fields, not proof of every live header, cell value, or formula. No production spreadsheet has been inspected. Development and automated tests must use mocks; no live sheet writes or `clasp push` are part of this work.

In scope:

- Read valid shift definitions from `List` (`Time Shift` and `Shift`).
- Read the selected week from `Roster` and render real assignments in the employee workspace.
- Let an authorized user edit assignments and save them back to `Roster`.
- Use only shift codes present in the sheet catalog, with labels and hours derived from the configured shift times.
- Provide clear loading, empty, schema, permission, and save-error states.

Out of scope:

- Creating or migrating sheets, filling sample schedule data, attendance calculations, and changing employee records.
- Inferring a shift assignment from cell background color alone.
- Automatically changing week, employee, or date values not explicitly edited by the user.

## Approaches considered

1. **Use `Roster` and `List` directly (recommended).** Validate and adapt their existing layout, load the selected week and catalog, and write only explicit schedule edits. This keeps the workbook authoritative and avoids migration.
2. **Create a normalized schedule sheet.** This offers a cleaner schema but requires migration, ownership of a second source of truth, and a production rollout.
3. **Make the interface read-only.** This is lower risk but leaves the existing edit, auto-schedule, and save controls unusable.

The direct integration is selected. If the live workbook does not satisfy the validated layout contract, return a descriptive schema error and do not write data.

## Design

### Sheet adapter and data contract

- Add backend operations to read the shift catalog and a requested seven-day range, and to save a batch of changed employee/date assignments.
- Resolve the workbook through the existing spreadsheet helper and require the established employee-management roles/session validator for reads and writes.
- Validate the `List` headers and parse non-empty rows into `{ code, timeLabel, startTime, endTime, hours }`. Preserve source order, normalize harmless whitespace in time strings, and reject malformed or duplicate conflicting codes rather than silently choosing one. Accept only simple catalog codes made of letters, digits, `_`, or `-`, so a sheet value cannot be interpreted as a formula when saved to the roster.
- Validate the `Roster` structure before reading or writing. Discover date columns from actual date headers, associate roster rows through their employee identifiers, and skip section/header rows without employee identifiers. Match roster identifiers to available employee records by known identifiers; retain a visible fallback label for an unmatched but valid roster row rather than silently dropping a scheduled worker.
- Read only the requested date columns and return explicit assignments. Blank cells remain unassigned; do not generate default shifts or treat fill colors as assignment values.
- Before saving, validate every employee identifier, requested date, and shift code against the workbook. Write only the edited cells, preserving other dates, formulas, formatting, and rows. If the source layout is ambiguous or invalid, fail without partial writes.

### Interface and data flow

- When the shifts tab opens or the selected week changes, request the shift catalog and week data from the backend. Keep the existing week navigation and store filter.
- Render the catalog's actual shift codes and time labels instead of the four hard-coded `SANG`/`CHIEU`/`GAY`/`OFF` values. Include a blank/unassigned option when the sheet has no assignment. Derive planned elapsed hours from configured start/end times, including overnight shifts; special non-work entries such as `OFF`, leave, or holidays have zero planned hours. Break deductions remain outside this schedule view.
- Recalculate row and weekly totals from loaded assignments. Do not present an empty/error response as a successful schedule.
- Editing marks cells dirty locally. The save action submits only dirty cells and marks them clean only after the backend confirms success. On failure, keep edits visible and show a useful error.
- Auto-schedule uses only configured shift codes, keeps its generated proposal local until the user saves, and does not invent a catalog or persist implicitly.
- Display loading, empty-week, schema-error, permission-error, and save-error states in the matrix. Disable conflicting actions while a request is in flight.

### Error handling and safety

- Backend functions return the repository-standard explicit success/error shape and log unexpected failures; authorization and schema failures are not swallowed.
- Never create a missing `Roster` or `List` sheet, fill a schedule with demo data, fall back to localStorage as if it were the authoritative source, or claim a save succeeded before Sheet confirms it.
- Prevent formula injection by restricting writable values to validated catalog codes and writing them as literal text using the project's supported Sheets write pattern.
- Batch cell writes where practical and validate the complete batch before the first write. Report partial-write failures explicitly if Sheets cannot make the batch atomic.

### Verification

- Add mocked Google Sheets/backend tests for header discovery, date selection, catalog parsing, employee matching, blank assignments, overnight-hour calculation, and malformed or conflicting sheet data.
- Verify that unauthorized callers are rejected and invalid save batches perform no writes.
- Verify that saving updates only requested cells and preserves adjacent dates, formulas, and unrelated rows.
- Add focused UI tests for loading, rendering real catalog labels, editing, save success/failure, empty data, and week changes.
- Run the focused tests and existing relevant employee/UI checks. Do not connect tests to the deployed spreadsheet.

## Acceptance criteria

1. The selected week's real `Roster` assignments appear in the matrix; no hard-coded demo schedule or localStorage fallback is shown.
2. Shift labels/codes and planned hours come from the `List` catalog rather than a fixed four-shift set.
3. Authorized edits can be saved to the matching `Roster` date/employee cells; untouched values and other weeks remain unchanged.
4. Invalid schema, missing catalog entries, permission failures, and read/write errors are visible and never reported as success.
5. Auto-scheduling proposes only valid configured shifts and does not write until the user explicitly saves.
6. Tests verify the behavior using isolated mocks without production spreadsheet writes.
