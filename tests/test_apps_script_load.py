import csv
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from apps_script_load import (
    Account,
    LoadConfig,
    StageMetrics,
    WRITE_CONFIRMATION,
    classify_rpc_result,
    load_accounts,
    reconcile_sale_ids,
    run_load,
    validate_config,
    write_reports,
)


class SharedState:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = 0
        self.maximum_active = 0
        self.closed = 0
        self.fail_open = False
        self.fail_write = False
        self.sale_ids = set()


class FakeRpcClient:
    def __init__(self, _url, state):
        self.state = state

    def open(self):
        if self.state.fail_open:
            raise RuntimeError("staging browser failed")

    def call_many(self, calls):
        def execute(call):
            if call["method"] == "loginUser":
                return {
                    "index": call["index"],
                    "ok": True,
                    "result": {"success": True, "purchaseSession": "a" * 64},
                }
            with self.state.lock:
                self.state.active += 1
                self.state.maximum_active = max(
                    self.state.maximum_active, self.state.active
                )
            try:
                time.sleep(0.005)
                if call["method"] == "getRetailPosTransactions":
                    with self.state.lock:
                        data = [{"saleId": sale_id} for sale_id in self.state.sale_ids]
                elif call["method"] == "submitRetailPosSale":
                    if self.state.fail_write:
                        return {
                            "index": call["index"],
                            "ok": True,
                            "result": {"success": False, "code": "TEST_WRITE_FAILURE"},
                        }
                    sale_id = call["args"][0]["idempotencyKey"]
                    with self.state.lock:
                        self.state.sale_ids.add(sale_id)
                    data = {"saleId": sale_id}
                else:
                    data = {}
                return {
                    "index": call["index"],
                    "ok": True,
                    "result": {"success": True, "data": data},
                }
            finally:
                with self.state.lock:
                    self.state.active -= 1

        with ThreadPoolExecutor(max_workers=max(1, len(calls))) as executor:
            return list(executor.map(execute, calls))

    def close(self):
        with self.state.lock:
            self.state.closed += 1


def accounts(count=4):
    return [
        Account(f"load-user-{index}", "not-a-real-password", "RGSTBP")
        for index in range(count)
    ]


def config(test_accounts=None, **overrides):
    values = {
        "staging_url": "https://script.google.com/macros/s/staging-id/exec",
        "production_url": "https://script.google.com/macros/s/production-id/exec",
        "accounts": test_accounts or accounts(),
        "stages": (1, len(test_accounts or accounts())),
        "stage_seconds": 0.04,
        "warmup_seconds": 0,
        "scenario_weights": {"dashboard": 1.0},
    }
    values.update(overrides)
    return LoadConfig(**values)


class LoadHarnessTests(unittest.TestCase):
    def test_preflight_rejects_production_equal_staging_url(self):
        cfg = config(production_url="https://script.google.com/macros/s/staging-id/exec/")
        with self.assertRaisesRegex(ValueError, "must be different"):
            validate_config(cfg)

    def test_preflight_rejects_non_https_and_duplicate_accounts(self):
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            validate_config(config(staging_url="http://staging.example/exec"))
        with self.assertRaisesRegex(ValueError, "unique"):
            validate_config(config([Account("same", "x", "A"), Account("SAME", "y", "A")]))

    def test_write_scenario_requires_separate_confirmation_and_capped_fixture(self):
        fixture = {"register": "LOAD-01", "items": [{"sku": "TEST-SKU", "quantity": 1}]}
        cfg = config(
            enable_writes=True,
            write_fixture=fixture,
            max_write_requests=1,
            scenario_weights={"dashboard": 1.0, "pos_write": 1.0},
        )
        with self.assertRaisesRegex(ValueError, "confirmation"):
            validate_config(cfg)
        cfg.write_confirmation = WRITE_CONFIRMATION
        validate_config(cfg)
        cfg.max_write_requests = 0
        with self.assertRaisesRegex(ValueError, "positive write cap"):
            validate_config(cfg)

    def test_credential_csv_must_be_external_and_have_exact_account_count(self):
        with tempfile.TemporaryDirectory() as temporary:
            csv_path = Path(temporary) / "accounts.csv"
            with csv_path.open("w", newline="", encoding="utf-8") as target:
                writer = csv.DictWriter(target, fieldnames=["username", "password", "branch"])
                writer.writeheader()
                writer.writerow({"username": "u1", "password": "secret", "branch": "rgstbp"})
            result = load_accounts(csv_path, 1)
            self.assertEqual(result, [Account("u1", "secret", "RGSTBP")])
            with self.assertRaisesRegex(ValueError, "exactly 2"):
                load_accounts(csv_path, 2)

    def test_mixed_load_counts_concurrent_calls_and_logs_out_workers(self):
        state = SharedState()
        cfg = config(stages=(1, 4))
        report = run_load(cfg, lambda url: FakeRpcClient(url, state))
        self.assertTrue(report["passed"], report["worker_errors"])
        self.assertEqual(report["login"]["successful"], 4)
        self.assertEqual([stage["concurrency"] for stage in report["stages"]], [1, 4])
        self.assertTrue(all(stage["attempted"] >= stage["successful"] for stage in report["stages"]))
        self.assertGreaterEqual(report["stages"][-1]["observed_max_in_flight"], 4)
        self.assertGreaterEqual(state.maximum_active, 4)
        self.assertEqual(state.closed, 4)

    def test_100_mock_sessions_ramp_through_all_configured_levels(self):
        state = SharedState()
        cfg = config(
            accounts(100),
            stages=(1, 10, 25, 50, 100),
            stage_seconds=0.02,
        )
        report = run_load(cfg, lambda url: FakeRpcClient(url, state))
        self.assertTrue(report["passed"], report["worker_errors"])
        self.assertEqual(report["login"]["attempted"], 100)
        self.assertEqual(
            [stage["concurrency"] for stage in report["stages"]],
            [1, 10, 25, 50, 100],
        )
        self.assertEqual(report["stages"][-1]["observed_max_in_flight"], 100)
        self.assertEqual(state.closed, 10)

    def test_capped_staging_writes_are_reconciled(self):
        state = SharedState()
        fixture = {
            "register": "LOAD-01",
            "items": [{"sku": "TEST-SKU", "quantity": 1}],
        }
        cfg = config(
            stages=(1, 4),
            stage_seconds=0.03,
            scenario_weights={"dashboard": 0.000001, "pos_write": 1.0},
            enable_writes=True,
            write_confirmation=WRITE_CONFIRMATION,
            max_write_requests=3,
            write_fixture=fixture,
        )
        report = run_load(cfg, lambda url: FakeRpcClient(url, state))
        self.assertTrue(report["passed"], report["worker_errors"])
        self.assertGreaterEqual(report["writes"]["attempted"], 1)
        self.assertLessEqual(report["writes"]["attempted"], 3)
        self.assertEqual(
            report["writes"]["reconciliation"]["expected"],
            report["writes"]["attempted"],
        )
        self.assertTrue(report["writes"]["reconciliation"]["passed"])
        self.assertEqual(report["writes"]["unconfirmed"], 0)
        self.assertEqual(len(state.sale_ids), report["writes"]["attempted"])

    def test_failed_write_is_reported_as_unconfirmed(self):
        state = SharedState()
        state.fail_write = True
        cfg = config(
            stages=(1, 4),
            stage_seconds=0.03,
            scenario_weights={"dashboard": 0.000001, "pos_write": 1.0},
            enable_writes=True,
            write_confirmation=WRITE_CONFIRMATION,
            max_write_requests=1,
            write_fixture={
                "register": "LOAD-01",
                "items": [{"sku": "TEST-SKU", "quantity": 1}],
            },
        )
        report = run_load(cfg, lambda url: FakeRpcClient(url, state))
        self.assertFalse(report["passed"])
        self.assertEqual(report["writes"]["attempted"], 1)
        self.assertEqual(report["writes"]["unconfirmed"], 1)
        self.assertFalse(report["writes"]["reconciliation"]["passed"])

    def test_browser_workers_are_closed_after_initialization_failure(self):
        state = SharedState()
        state.fail_open = True
        report = run_load(config(stages=(1, 4)), lambda url: FakeRpcClient(url, state))
        self.assertFalse(report["passed"])
        self.assertTrue(report["worker_errors"])
        self.assertEqual(state.closed, 4)

    def test_reports_are_written_outside_repo_without_account_secrets(self):
        state = SharedState()
        report = run_load(config(), lambda url: FakeRpcClient(url, state))
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "report"
            write_reports(report, output)
            combined = "".join(path.read_text(encoding="utf-8") for path in output.iterdir())
            self.assertTrue((output / "report.json").is_file())
            self.assertTrue((output / "metrics.csv").is_file())
            self.assertTrue((output / "summary.md").is_file())
            self.assertNotIn("not-a-real-password", combined)
            self.assertNotIn("load-user-", combined)

    def test_rpc_failures_are_categorized_and_sales_reconcile(self):
        self.assertEqual(classify_rpc_result(False, None), "rpc_error")
        self.assertEqual(
            classify_rpc_result(
                False, None, "apps_script_exception"
            ),
            "apps_script_exception",
        )
        self.assertEqual(
            classify_rpc_result(True, {"success": False, "code": "UNAUTHENTICATED"}),
            "authorization_failure",
        )
        self.assertEqual(
            reconcile_sale_ids(["sale-1"], {"success": True, "data": [{"saleId": "sale-1"}]}),
            {"expected": 1, "observed": 1, "missing": 0, "duplicates": 0, "passed": True},
        )
        self.assertFalse(
            reconcile_sale_ids(
                ["sale-1"],
                {"success": True, "data": [{"saleId": "sale-1"}, {"saleId": "sale-1"}]},
            )["passed"]
        )

    def test_stop_guard_requires_two_consecutive_bad_windows(self):
        metrics = StageMetrics(concurrency=1, duration=1, guard_window=0.02)
        metrics.start()
        metrics.started_at = time.monotonic() - 0.061
        metrics.records.extend(
            [
                (metrics.started_at + 0.01, "dashboard", 0.2, "rpc_error"),
                (metrics.started_at + 0.03, "dashboard", 0.2, "rpc_error"),
            ]
        )
        self.assertTrue(metrics.should_stop(error_limit=0.1, p95_limit=0.1))
        self.assertIsNotNone(metrics.guard_reason)


if __name__ == "__main__":
    unittest.main()
