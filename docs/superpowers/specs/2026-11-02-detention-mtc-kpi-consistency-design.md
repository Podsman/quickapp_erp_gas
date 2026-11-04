# Detention MTC and Store KPI Consistency

## Scope

Correct the Detention application's generated calculation sheet and reports so MTC
stock rules, Total Products KPIs, and store mask coverage produce consistent,
non-fabricated results. The application stores uploaded and generated data in
browser IndexedDB. This change does not write to a production Google Sheet or
deploy Apps Script.

## Decisions

- The 17 entries in `DETENTION_17_ACTIVE_STORES` are the only stores with
  authoritative MTC and Top Category bitmask positions. Keep the 20-store
  configuration for other reports, but do not infer mask bits or regional
  availability for stores without an explicit mapping.
- MTC minimum-stock calculation and pass/fail evaluation must be shared by the
  detailed MTC report and generated Detention/KPI sheet. Preserve the detailed
  report's current rule semantics: a store with zero monthly sales passes when
  it has stock; otherwise stock must meet the applicable minimum. Current,
  3-day, and 7-day rule minimums retain the unit-specific floor for gram and
  piece items.
- MTC rates use only open items in their own rule bucket. A rule rate is
  unavailable when its required source period is incomplete; the overall rate
  is unavailable if any open MTC item is not calculable. Never substitute the
  overall rate for a missing rule rate.
- Apply the Beef Tenderloin TRAD On-hand Amount exception through the same
  condition in both the detailed report and generated calculation sheet.
- Total Products KPIs must only evaluate open non-MTC rows. If none are
  available for a store, expose no Total Products data instead of treating MTC
  rows as a substitute.
-   Test coverage will check formula boundaries, mask-less stores, missing
  non-MTC data, per-rule MTC availability, and shared special-case quantity
  handling. Existing assertions tied to obsolete static source patterns should
  be updated to validate behavior.
- Detention MTC and customized KPIs require both usable Onhand rows and a
  sufficiently recent dated sales window (20 days preferred, 10-day fallback).
  Missing either source must remain visibly unavailable, never be interpreted
  as zero stock or a failed KPI.
- Imported Onhand and sales are session-only inputs. Closing the page clears
  them so the next session starts without stale inventory or sales data.

## Data flow

Uploaded SOH and sales records continue to feed the Detention IndexedDB stores.
The MTC detail report and generated calculation sheet will use the same pure
minimum-stock and pass-status helpers. Dynamic store profiles will build the
Total Products denominator only from eligible non-MTC rows and keep MTC
statistics separate. A store missing a mask mapping remains present in general
store configuration but is excluded from mask-derived MTC/Top Category
evaluation until an authoritative mapping is supplied. The generated sheet is
a versioned derived cache: a calculation-version mismatch rebuilds it from SOH
and Sales before reports use it, while current-version results remain cached.

## Error and data handling

Do not fabricate mask assignments or convert missing non-MTC data into a
zero-performance KPI. Preserve uploaded source data and report data absence as
such. No production spreadsheet mutation is part of this change because no
authoritative spreadsheet identifier or live access is available in the
repository.

## Verification

Add targeted tests for shared MTC minimums and pass/fail behavior across rule
types, ensure a mask-less configured store is not implicitly opened by a bit
mask, and ensure MTC-only rows do not populate Total Products KPIs. Run the
Detention/Lounge smoke and food-safety render tests, including the updated
Detention assertions.
