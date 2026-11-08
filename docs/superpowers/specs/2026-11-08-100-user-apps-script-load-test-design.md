# 100-User Apps Script Load Test Design

## Context

Quickapp ERP is a Google Apps Script web app backed by Google Sheets. Its
existing automated tests mostly use Node.js mocks, and its browser smoke tests
exercise local previews. Neither measures concurrent Apps Script RPC and
spreadsheet behavior. The user selected a 100-account load test against an
isolated staging deployment.

The current web app is configured to execute as the deploying user. Load
results therefore measure application-account concurrency while consuming
the deployment owner's Apps Script and Sheets quotas; they do not represent
100 separate Google identities or establish capacity for a million users.

## Goals and non-goals

### Goals

- Exercise real authenticated Apps Script RPCs with 100 distinct ERP test
  accounts and up to 100 in-flight operations.
- Cover representative dashboard, warehouse, and retail POS read paths and
  a separately gated POS write path.
- Measure operation latency, throughput, errors, timeouts, and write
  reconciliation by load stage.
- Make the test repeatable without storing credentials in Git or exposing
  passwords, session tokens, or sensitive RPC payloads in reports.
- Produce evidence for bottleneck analysis and a phased scale-up plan.

### Non-goals

- Running load against production or modifying production spreadsheets.
- Claiming to model 100 independent browsers, 100 Google identities, or
  million-user capacity.
- Exercising every ERP module before its scenario, fixtures, and cleanup
  behavior have been reviewed.
- Automatically changing production configuration, schemas, quotas, or code.

## Approaches considered

1. **Selenium workers driving the deployed app's Apps Script bridge
   (selected).** Use 10 headless Chrome workers against staging, with 10
   unique ERP accounts per worker. Each worker uses the app's `google.script.run`
   bridge to perform authenticated RPCs, allowing 100 concurrent application
   sessions without starting 100 browser processes. This measures real
   Apps Script/Sheets calls while keeping browser resource use manageable.
   The result is a backend/RPC load test, not a 100-device UI test.
2. **One full browser per account.** This exercises each login UI but requires
   100 browser instances, making the test host a likely bottleneck and
   conflating browser capacity with the Apps Script service under test.
3. **Direct HTTP calls to an assumed REST API.** The app exposes Apps Script
   RPC rather than a documented REST API. Reproducing private Apps Script
   transport details would be brittle and would not follow the supported app
   call path.

Selenium is already present in `requirements-test.txt` and used by local
browser smoke tests, so no new test framework is required.

## Design

### Harness and account isolation

- Add a standalone Python load-test runner and focused tests under `tests/`.
- Accept the exact staging web-app URL and the exact production URL through
  environment configuration. Fail preflight if either is missing, malformed,
  or identical; never infer that a deployment is staging from its hostname.
- Load 100 unique active ERP test accounts from a user-provided CSV outside
  the repository. Validate the required fields and uniqueness before opening
  browsers. Do not print credentials, session tokens, or full account rows.
- Start 10 headless Selenium workers. Each worker opens staging, authenticates
  10 assigned accounts through `loginUser`, and retains tokens only in
  process memory. Fail the run if any account fails authentication.
- Each browser worker dispatches no more than 10 simultaneous RPCs at once.
  The coordinator synchronizes all workers at each stage and records start
  and finish times using a monotonic clock.
- Explicitly label the results as 100 ERP application sessions sharing the
  deployment execution identity and Apps Script quotas.

### Scenarios and data flow

- Provide a configurable scenario mix with a conservative initial mix of
  authenticated dashboard reads, warehouse voucher-list reads, and retail
  POS transaction/report reads. Use each test account's assigned branch and
  do not broaden access to `ALL` for non-global accounts.
- Measure login separately from authenticated business RPCs so login
  contention can be distinguished from sheet-read contention.
- Keep all write scenarios disabled by default. When explicitly enabled,
  submit only retail POS sales to the disposable staging dataset, with a
  unique run ID and per-user idempotency key. Use a configured staging
  register, branch, and seeded test product; do not generate or assume these
  values.
- Do not add generic arbitrary-function dispatch or invoke unrelated admin,
  settings, user-management, or destructive endpoints.
- Treat the staging spreadsheet as disposable: after a write-enabled run,
  restore it from its known snapshot or follow a documented staging reset
  procedure. The runner must not attempt broad or speculative cleanup of
  business records.
- Reconcile the accepted test sale count and unique idempotency keys against
  the staging POS ledger. A missing, duplicate, or mismatched sale is a
  failed integrity check even if the RPC response was successful.

### Safety and failure handling

- A read-only run is the default. Writes require both an explicit command-line
  option and a separate exact confirmation environment value. Preflight must
  also require the configured staging URL to differ from the configured
  production URL.
- Abort before creating browser sessions if staging/account configuration,
  account count, account uniqueness, or write-fixture configuration is
  invalid. Never fall back to production or to a mock while reporting a
  successful load run.
- Use bounded RPC and stage timeouts. Record transport errors, Apps Script
  exceptions, authorization failures, and business validation failures as
  distinct outcomes; do not log secrets or raw payloads.
- Stop increasing load when the configured rolling error-rate or p95-latency
  guard is exceeded for two consecutive measurement windows, or when the
  operator aborts. Always close browser workers and write a partial report
  when a stage fails.
- Do not deploy the app, alter quota settings, or mutate non-test data as part
  of the harness.

### Load profile and outputs

- Run a warm-up and preflight, then ramp through 1, 10, 25, 50, and 100
  concurrent application sessions. Make stage duration and pacing configurable;
  default to two minutes of measured traffic per stage after a short warm-up.
- Record per-stage attempted/completed requests, successful requests,
  categorized failures, timeouts, throughput, and p50/p95/p99 latency per
  scenario. Record the observed worker and in-flight counts.
- Write machine-readable JSON and CSV results plus a concise Markdown summary
  to a caller-selected output directory outside version control by default.
  Never include usernames, passwords, session tokens, or business payloads in
  outputs.
- Make stop-guard thresholds explicit configuration, with conservative
  defaults (1% rolling error rate and 10-second p95 latency) that are
  operational safety guards, not an asserted product SLA. Report the
  configured values with every result.
- Include a diagnostic checklist mapping latency, lock contention, sheet
  access, quota exceptions, and write mismatches to evidence to inspect.
  The report may recommend architecture changes but must not claim to validate
  untested higher scales.

## Validation and acceptance criteria

1. Unit tests cover preflight rejection for a production-equal URL, missing
   staging configuration, missing or duplicate accounts, write gating,
   report redaction, load-stage planning, threshold-stop behavior, and cleanup
   of browser workers on failure.
2. A local mocked RPC test verifies concurrent result accounting and report
   generation without opening the real staging deployment.
3. A read-only staging smoke run with one test account verifies the staging
   bridge, authentication, representative reads, and report format before
   enabling 100-account load.
4. A separately approved write-enabled staging smoke run with one account
   verifies the seeded POS fixture, idempotency, ledger reconciliation, and
   staging reset procedure before any multi-account writes.
5. The 100-account run reaches each configured concurrency stage or records
   the exact guard that stopped escalation. Every attempted RPC is represented
   once in aggregate results, with no credential or token in any artifact.
6. A report contains reproducible run configuration, measured per-stage
   metrics, data-integrity outcome, and observed limits without representing
   the results as production validation or million-user capacity.
7. Existing focused Python and Node tests continue to pass. No `clasp push`,
   production calls, or production writes occur during implementation or
   validation.

## Scale-up interpretation

Use the results to identify current bottlenecks and establish measured
capacity only for the tested deployment, data volume, and scenario mix. Before
testing higher levels, review Apps Script execution/concurrency and per-user
quotas, spreadsheet service limits, global script locks, and observed sheet
read/write patterns. Plan subsequent staged tests (for example 250, 500, and
1,000 sessions) only after an isolated environment and explicit operational
limits exist.

Millions of concurrent or registered users require a separate architecture
and capacity design. Evaluate moving transactional workloads from Sheets and
Apps Script to a horizontally scalable API and database, with queue-backed
asynchronous work, partitioned data, caching, rate limits, and observability.
This 100-session test is a baseline for finding bottlenecks, not evidence that
such a scale is currently supported.
