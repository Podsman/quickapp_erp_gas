# Apps Script staging load test

The runner at [apps_script_load.py](./apps_script_load.py) measures authenticated
ERP RPCs against an isolated Google Apps Script staging deployment and its
disposable spreadsheet. It starts at most 10 headless Chrome workers and uses
up to 100 distinct ERP test accounts, with a maximum of 10 in-flight RPCs per
browser. These are ERP application sessions sharing the deploying user's
Apps Script/Sheets quotas, not separate Google identities or 100 independent
browsers.

## Safety prerequisites

1. Provision a separate staging Apps Script deployment and spreadsheet copied
   from non-production/test data. Do not repoint the repository's existing
   `.clasp.json`, run `clasp push`, or use a production spreadsheet.
2. Verify the staging Apps Script deployment ID and spreadsheet are distinct
   from production, and that the staging dataset can be restored. The runner
   accepts only canonical `https://script.google.com/macros/s/<ID>/exec`
   deployment URLs and rejects equal deployment IDs.
3. Create active ERP accounts in the staging `Users` sheet only. Store exactly
   100 unique accounts for the default run in an external CSV with the header
   `username,password,branch`. Keep that file outside the repository and
   restrict access to it. Never commit credentials or paste them into logs.
4. Install Chrome and the existing Selenium test dependency from
   `requirements-test.txt`.
5. Set both deployment URLs in the shell that will run the test:

   ```powershell
   $env:QUICKAPP_STAGING_URL = "https://script.google.com/macros/s/STAGING_DEPLOYMENT_ID/exec"
   $env:QUICKAPP_PRODUCTION_URL = "https://script.google.com/macros/s/PRODUCTION_DEPLOYMENT_ID/exec"
   ```

   The production URL is used only as a guard and is never opened by the runner.

## Local validation

Run the mock-only tests without any deployment URL or account credentials:

```powershell
python -m unittest discover -s tests -p test_apps_script_load.py -v
```

## Read-only staging run

The default workload is read-only and ramps through 1, 10, 25, 50, and 100
concurrent application sessions. Each stage runs for two measured minutes
after a 10-second warm-up. Save reports outside the repository:

```powershell
python tests\apps_script_load.py `
  --accounts C:\secure\quickapp-staging-accounts.csv `
  --output-dir "$env:TEMP\quickapp-load-tests"
```

To run a smaller staging smoke test, provide a matching CSV and `--users 1`;
the runner adjusts the final stage to the requested account count. This still
requires explicit staging and production URL configuration.

The JSON and CSV reports omit usernames, passwords, session tokens, and raw
business payloads. A successful mock test or staging smoke test is not a
substitute for the complete 100-account run.

## Optional POS writes

Writes are disabled by default. Enable them only after a one-account write
smoke test against a disposable staging spreadsheet and a verified reset
procedure. The external fixture JSON must contain a staging POS `register`
and non-production test `items` with `sku` and positive `quantity`; it may
include a supported `payment` method. The runner overwrites the fixture branch
with each account's assigned branch and generates unique idempotency keys.

The write-enabled invocation requires all of:

- `--enable-writes`
- `--max-write-requests` with a positive hard cap
- `--write-fixture` pointing outside the repository
- `QUICKAPP_LOAD_ALLOW_STAGING_WRITES=I_CONFIRM_DISPOSABLE_STAGING_DATA`

When writes are explicitly enabled and no custom mix is supplied, the runner
adds a small POS-write share to the default read mix. A custom mix must include
at least one read scenario and `pos_write`.

```powershell
$env:QUICKAPP_LOAD_ALLOW_STAGING_WRITES = "I_CONFIRM_DISPOSABLE_STAGING_DATA"
python tests\apps_script_load.py `
  --accounts C:\secure\quickapp-staging-accounts.csv `
  --enable-writes `
  --max-write-requests 5 `
  --write-fixture C:\secure\quickapp-staging-pos-fixture.json `
  --output-dir "$env:TEMP\quickapp-load-tests"
```

Only capped POS test writes are generated. The report reconciles successful
sale IDs against the staging transaction ledger. Review reconciliation and
then restore/reset the staging spreadsheet using its documented procedure;
the harness does not delete or reset business records. Do not enable this
mode on production.

## Diagnose bottlenecks

- **Quota or execution exceptions:** inspect Apps Script Executions and quota
  usage for the staging deployment and deploying account; do not infer a
  production limit from one staging run.
- **High p95 or timeout rate with few observed in-flight calls:** investigate
  script-level locks, slow serialized code paths, and RPC payload/response
  size before increasing concurrency.
- **Latency rising while throughput plateaus:** inspect spreadsheet range
  reads/writes, repeated per-row calls, formula recalculation, and hot sheets.
  Prefer batched range operations and bounded queries where data size grows.
- **POS write or reconciliation failure:** stop further write tests, inspect
  the test sale and its ledger rows in staging, resolve any
  `RECONCILIATION_REQUIRED` state, then restore the staging snapshot before
  another write run.
- **No errors at 100:** this establishes only an observation for this staged
  dataset and mix. Test higher stages in a separate approved exercise rather
  than extrapolating linearly.

## Interpreting results

The runner stops escalation after two consecutive measurement windows exceed
the configured 1% rolling error-rate or 10-second p95 latency safety guard.
Override them with `--stop-error-rate`, `--stop-p95-seconds`, and
`--guard-window-seconds` only when the staging owner has agreed on those
operational limits. These are stop guards, not service-level objectives.
Review error categories,
per-scenario latency, throughput, Apps Script execution/concurrency quotas,
Sheets service usage, script-lock waits, and POS reconciliation before planning
higher stages. A 100-session result does not demonstrate support for 1,000 or
one million users; those scales require separately designed tests and likely a
different transactional storage/API architecture.
