#!/usr/bin/env python3
"""Guarded staging load harness for Quickapp's Apps Script RPC endpoints."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import random
import re
import threading
import time
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]
WRITE_CONFIRMATION = "I_CONFIRM_DISPOSABLE_STAGING_DATA"
DEFAULT_STAGES = (1, 10, 25, 50, 100)
DEFAULT_SCENARIO_WEIGHTS = {
    "dashboard": 0.5,
    "warehouse": 0.25,
    "pos_transactions": 0.15,
    "pos_daily_report": 0.10,
}
SCENARIO_METHODS = {
    "dashboard": "getDashboardStats",
    "warehouse": "getWarehouseVouchersList",
    "pos_transactions": "getRetailPosTransactions",
    "pos_daily_report": "getRetailPosDailyReport",
    "pos_write": "submitRetailPosSale",
}
RPC_TIMEOUT_SECONDS = 30
BANGKOK_TIMEZONE = timezone(timedelta(hours=7))


@dataclass(frozen=True)
class Account:
    username: str
    password: str
    branch: str


@dataclass
class LoadConfig:
    staging_url: str
    production_url: str
    accounts: list[Account]
    stages: tuple[int, ...] = DEFAULT_STAGES
    stage_seconds: float = 120
    warmup_seconds: float = 10
    stop_error_rate: float = 0.01
    stop_p95_seconds: float = 10
    guard_window_seconds: float = 15
    scenario_weights: dict[str, float] = field(default_factory=lambda: dict(DEFAULT_SCENARIO_WEIGHTS))
    enable_writes: bool = False
    write_confirmation: str = ""
    max_write_requests: int = 0
    write_fixture: dict[str, Any] | None = None
    run_id: str = field(default_factory=lambda: uuid.uuid4().hex)


def _normalized_url(value: str, label: str) -> str:
    parsed = urlsplit(value.strip())
    if (
        parsed.scheme != "https"
        or parsed.hostname != "script.google.com"
        or parsed.netloc.lower() != "script.google.com"
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError(f"{label} must be a canonical HTTPS Apps Script web-app URL.")
    match = re.fullmatch(r"/macros/s/([^/]+)/(exec|dev)", parsed.path.rstrip("/"))
    if not match:
        raise ValueError(f"{label} must identify an Apps Script web-app deployment.")
    return f"{parsed.hostname.lower()}/macros/s/{match.group(1).casefold()}/{match.group(2)}"


def validate_config(config: LoadConfig) -> None:
    staging = _normalized_url(config.staging_url, "Staging URL")
    production = _normalized_url(config.production_url, "Production URL")
    if staging == production or staging.split("/")[3].casefold() == production.split("/")[3].casefold():
        raise ValueError("Staging and production URLs must be different.")
    if not config.accounts:
        raise ValueError("At least one test account is required.")
    names = [account.username.strip().casefold() for account in config.accounts]
    if any(not name for name in names) or len(names) != len(set(names)):
        raise ValueError("Test accounts must have non-empty, unique usernames.")
    if any(not account.password or not account.branch.strip() for account in config.accounts):
        raise ValueError("Every test account needs a password and assigned branch.")
    if tuple(sorted(set(config.stages))) != config.stages or any(
        stage < 1 or stage > len(config.accounts) for stage in config.stages
    ):
        raise ValueError("Concurrency stages must be ascending, unique, and within account count.")
    if config.stage_seconds <= 0 or config.warmup_seconds < 0:
        raise ValueError("Stage duration must be positive and warm-up duration cannot be negative.")
    if not 0 <= config.stop_error_rate <= 1 or config.stop_p95_seconds <= 0:
        raise ValueError("Stop-guard thresholds are invalid.")
    if not config.scenario_weights or any(
        name not in SCENARIO_METHODS or weight <= 0
        for name, weight in config.scenario_weights.items()
    ):
        raise ValueError("Scenario mix contains an unsupported scenario or non-positive weight.")
    if "pos_write" in config.scenario_weights and not config.enable_writes:
        raise ValueError("POS write scenario requires explicit write enablement.")
    if config.enable_writes:
        if config.write_confirmation != WRITE_CONFIRMATION:
            raise ValueError("Writes require the exact staging-write confirmation.")
        if not config.write_fixture or config.max_write_requests < 1:
            raise ValueError("Writes require a fixture and an explicit positive write cap.")
        if "pos_write" not in config.scenario_weights:
            raise ValueError("Write-enabled scenario mix must include pos_write.")
        if not any(name != "pos_write" for name in config.scenario_weights):
            raise ValueError("Write-enabled scenario mix must retain at least one read scenario.")
        fixture = config.write_fixture
        if not fixture.get("register") or not isinstance(fixture.get("items"), list) or not fixture["items"]:
            raise ValueError("POS write fixture must include a register and at least one test item.")
        payment = fixture.get("payment", {"method": "BANK_TRANSFER"})
        if not isinstance(payment, dict) or str(payment.get("method", "BANK_TRANSFER")).upper() not in {
            "CASH", "BANK_TRANSFER", "CARD", "DEPOSIT"
        }:
            raise ValueError("POS fixture payment method is not supported.")
        for item in fixture["items"]:
            if not isinstance(item, dict) or not item.get("sku") or not isinstance(item.get("quantity"), (int, float)):
                raise ValueError("Every POS fixture item needs a SKU and numeric quantity.")
            if item["quantity"] <= 0:
                raise ValueError("POS fixture item quantities must be positive.")
    elif config.max_write_requests or config.write_confirmation:
        raise ValueError("Write options cannot be set unless writes are explicitly enabled.")


def load_accounts(path: Path, expected_count: int, repo_root: Path = ROOT) -> list[Account]:
    path = path.expanduser().resolve()
    root = repo_root.resolve()
    if path == root or root in path.parents:
        raise ValueError("Credential CSV must be stored outside the repository.")
    if not path.is_file():
        raise ValueError("Credential CSV was not found.")
    with path.open(newline="", encoding="utf-8-sig") as source:
        reader = csv.DictReader(source)
        if not {"username", "password", "branch"}.issubset(reader.fieldnames or []):
            raise ValueError("Credential CSV must have username,password,branch columns.")
        accounts = [
            Account(
                username=(row.get("username") or "").strip(),
                password=row.get("password") or "",
                branch=(row.get("branch") or "").strip().upper(),
            )
            for row in reader
        ]
    if len(accounts) != expected_count:
        raise ValueError(f"Credential CSV must contain exactly {expected_count} test accounts.")
    names = [account.username.casefold() for account in accounts]
    if any(not name for name in names) or len(names) != len(set(names)):
        raise ValueError("Credential CSV usernames must be non-empty and unique.")
    if any(not account.password or not account.branch for account in accounts):
        raise ValueError("Each credential row must include a password and assigned branch.")
    return accounts


def load_write_fixture(path: Path, repo_root: Path = ROOT) -> dict[str, Any]:
    path = path.expanduser().resolve()
    root = repo_root.resolve()
    if path == root or root in path.parents:
        raise ValueError("POS fixture must be stored outside the repository.")
    try:
        fixture = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        raise ValueError("POS fixture could not be read as JSON.") from None
    if not isinstance(fixture, dict):
        raise ValueError("POS fixture must be a JSON object.")
    return fixture


def _percentile(samples: list[float], percentile: float) -> float | None:
    if not samples:
        return None
    ordered = sorted(samples)
    index = min(len(ordered) - 1, max(0, round((len(ordered) - 1) * percentile)))
    return ordered[index]


class StageMetrics:
    def __init__(self, concurrency: int, duration: float, guard_window: float):
        self.concurrency = concurrency
        self.duration = duration
        self.guard_window = guard_window
        self.started_at = 0.0
        self.finished_at = 0.0
        self.records: list[tuple[float, str, float, str]] = []
        self.guard_reason: str | None = None
        self._window_number = 0
        self._consecutive_bad_windows = 0
        self._in_flight = 0
        self.max_in_flight = 0
        self._lock = threading.Lock()

    def start(self) -> None:
        self.started_at = time.monotonic()

    def begin_batch(self, count: int) -> None:
        with self._lock:
            self._in_flight += count
            self.max_in_flight = max(self.max_in_flight, self._in_flight)

    def end_batch(self, count: int) -> None:
        with self._lock:
            self._in_flight = max(0, self._in_flight - count)

    def add(self, scenario: str, latency: float, outcome: str) -> None:
        with self._lock:
            self.records.append((time.monotonic(), scenario, latency, outcome))

    def should_stop(self, error_limit: float, p95_limit: float) -> bool:
        with self._lock:
            elapsed = time.monotonic() - self.started_at
            current_window = int(elapsed // self.guard_window)
            while current_window > self._window_number and not self.guard_reason:
                self._window_number += 1
                window_start = self.started_at + (self._window_number - 1) * self.guard_window
                window_end = self.started_at + self._window_number * self.guard_window
                records = [row for row in self.records if window_start <= row[0] < window_end]
                if records:
                    error_rate = sum(row[3] != "success" for row in records) / len(records)
                    p95 = _percentile([row[2] for row in records], 0.95) or 0
                    if error_rate > error_limit or p95 > p95_limit:
                        self._consecutive_bad_windows += 1
                    else:
                        self._consecutive_bad_windows = 0
                    if self._consecutive_bad_windows >= 2:
                        self.guard_reason = (
                            f"guard thresholds exceeded in {self._consecutive_bad_windows} "
                            f"consecutive {self.guard_window:g}s windows"
                        )
            return self.guard_reason is not None

    def report(self) -> dict[str, Any]:
        with self._lock:
            rows = list(self.records)
            duration = max(0.0, self.finished_at - self.started_at)
        latencies = [row[2] for row in rows]
        outcomes = Counter(row[3] for row in rows)
        scenarios: dict[str, Any] = {}
        for name in sorted({row[1] for row in rows}):
            selected = [row for row in rows if row[1] == name]
            scenario_latencies = [row[2] for row in selected]
            scenarios[name] = {
                "attempted": len(selected),
                "successful": sum(row[3] == "success" for row in selected),
                "failures": dict(Counter(row[3] for row in selected if row[3] != "success")),
                "latency_seconds": {
                    "p50": _percentile(scenario_latencies, 0.50),
                    "p95": _percentile(scenario_latencies, 0.95),
                    "p99": _percentile(scenario_latencies, 0.99),
                },
            }
        attempted = len(rows)
        return {
            "concurrency": self.concurrency,
            "duration_seconds": round(duration, 3),
            "attempted": attempted,
            "completed": attempted,
            "observed_max_in_flight": self.max_in_flight,
            "successful": outcomes.get("success", 0),
            "failures": dict(Counter(row[3] for row in rows if row[3] != "success")),
            "throughput_per_second": round(attempted / duration, 3) if duration else 0,
            "latency_seconds": {
                "p50": _percentile(latencies, 0.50),
                "p95": _percentile(latencies, 0.95),
                "p99": _percentile(latencies, 0.99),
            },
            "scenarios": scenarios,
            "stopped_by_guard": self.guard_reason,
        }


def classify_rpc_result(
    ok: bool,
    result: Any,
    failure_type: str | None = None,
) -> str:
    if not ok:
        return failure_type if failure_type in {"apps_script_exception", "authorization_failure"} else "rpc_error"
    if isinstance(result, dict) and result.get("success") is False:
        code = str(result.get("code") or "").upper()
        if "AUTH" in code or "SESSION" in code or "FORBIDDEN" in code:
            return "authorization_failure"
        return "business_failure"
    return "success"


def reconcile_sale_ids(expected_ids: list[str], transaction_result: Any) -> dict[str, int | bool]:
    if isinstance(transaction_result, dict) and transaction_result.get("success") is False:
        return {
            "expected": len(expected_ids),
            "observed": 0,
            "missing": len(expected_ids),
            "duplicates": 0,
            "passed": False,
        }
    rows = transaction_result
    if isinstance(transaction_result, dict):
        rows = transaction_result.get("data", transaction_result.get("result", []))
    observed_counts = Counter(
        str(row.get("saleId"))
        for row in rows or []
        if isinstance(row, dict) and row.get("saleId")
    )
    observed_ids = set(observed_counts)
    observed = sum(observed_counts[sale_id] > 0 for sale_id in expected_ids)
    missing = len(expected_ids) - observed
    duplicates = sum(max(0, observed_counts[sale_id] - 1) for sale_id in expected_ids)
    return {
        "expected": len(expected_ids),
        "observed": observed,
        "missing": missing,
        "duplicates": duplicates,
        "passed": (
            missing == 0
            and duplicates == 0
            and len(observed_ids.intersection(expected_ids)) == len(expected_ids)
            and len(set(expected_ids)) == len(expected_ids)
        ),
    }


class SeleniumRpcClient:
    def __init__(self, staging_url: str, script_timeout: int = RPC_TIMEOUT_SECONDS):
        from selenium import webdriver
        from selenium.webdriver.chrome.options import Options
        from selenium.webdriver.chrome.service import Service
        from selenium.webdriver.support.ui import WebDriverWait

        options = Options()
        options.add_argument("--headless=new")
        options.add_argument("--disable-notifications")
        options.add_argument("--disable-extensions")
        options.add_argument("--window-size=1280,900")
        self.driver = webdriver.Chrome(options=options, service=Service(log_output=os.devnull))
        self.driver.set_script_timeout(script_timeout + 5)
        self.driver.set_page_load_timeout(60)
        self._wait = WebDriverWait
        self._staging_url = staging_url
        self._script_timeout = script_timeout

    def open(self) -> None:
        self.driver.get(self._staging_url)
        self._wait(self.driver, 60).until(
            lambda driver: driver.execute_script(
                "return !!(window.google && google.script && google.script.run);"
            )
        )

    def call_many(self, calls: list[dict[str, Any]]) -> list[dict[str, Any]]:
        script = """
            const calls = arguments[0];
            const timeoutMs = arguments[1];
            const done = arguments[arguments.length - 1];
            const dispatch = (call) => new Promise(resolve => {
                let settled = false;
                const startedAt = performance.now();
                const finish = value => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    resolve({...value, latencySeconds: (performance.now() - startedAt) / 1000});
                };
                const timer = setTimeout(
                    () => finish({index: call.index, ok: false, timedOut: true}),
                    timeoutMs
                );
                try {
                    const runner = google.script.run
                        .withSuccessHandler(result => finish({
                            index: call.index, ok: true, result: result
                        }))
                        .withFailureHandler(error => {
                            const message = String(error && error.message || "").toLowerCase();
                            const failureType = message.includes("authoriz")
                                ? "authorization_failure"
                                : (message.startsWith("exception:") || message.startsWith("error:")
                                    ? "apps_script_exception"
                                    : "rpc_error");
                            finish({
                                index: call.index,
                                ok: false,
                                timedOut: false,
                                failureType: failureType
                            });
                        });
                    runner[call.method](...call.args);
                } catch (_) {
                    finish({index: call.index, ok: false, timedOut: false});
                }
            });
            Promise.all(calls.map(dispatch)).then(done);
        """
        return self.driver.execute_async_script(
            script, calls, self._script_timeout * 1000
        )

    def close(self) -> None:
        self.driver.quit()


def _operation_outcome(result: dict[str, Any]) -> tuple[str, Any]:
    if result.get("timedOut"):
        return "timeout", None
    outcome = classify_rpc_result(
        bool(result.get("ok")),
        result.get("result"),
        result.get("failureType"),
    )
    return outcome, result.get("result")


def _write_payload(config: LoadConfig, account: Account, index: int) -> dict[str, Any]:
    payload = dict(config.write_fixture or {})
    payload["branch"] = account.branch
    payload["idempotencyKey"] = f"load-{config.run_id[:24]}-{index:04d}"
    payload["items"] = [dict(item) for item in payload["items"]]
    payload.setdefault("customerName", "Staging load test")
    payload.setdefault("payment", {"method": "BANK_TRANSFER"})
    return payload


def run_load(
    config: LoadConfig,
    client_factory: Callable[[str], Any] | None = None,
) -> dict[str, Any]:
    validate_config(config)
    client_factory = client_factory or (lambda url: SeleniumRpcClient(url))
    run_started = datetime.now(timezone.utc).isoformat()
    browser_workers = min(10, len(config.accounts))
    groups = [
        [
            (index, account)
            for index, account in enumerate(config.accounts)
            if index % browser_workers == worker_index
        ]
        for worker_index in range(browser_workers)
    ]
    stages = [
        StageMetrics(concurrency, config.stage_seconds, config.guard_window_seconds)
        for concurrency in config.stages
    ]
    login_records: list[tuple[float, str]] = []
    warmup_records: list[tuple[float, str]] = []
    reconciliation = {
        "expected": 0,
        "observed": 0,
        "missing": 0,
        "duplicates": 0,
        "passed": True,
    }
    worker_errors: list[str] = []
    write_lock = threading.Lock()
    reconciliation_lock = threading.Lock()
    write_slots = 0
    stop = threading.Event()
    barriers = [
        threading.Barrier(browser_workers, action=stage.start)
        for stage in stages
    ]
    ready_barrier = threading.Barrier(browser_workers)

    def worker(worker_index: int, group: list[tuple[int, Account]]) -> None:
        nonlocal write_slots
        client = None
        tokens: dict[int, str] = {}
        my_sales: list[tuple[int, str]] = []
        try:
            client = client_factory(config.staging_url)
            client.open()
            login_started = time.monotonic()
            login_calls = [
                {"index": position, "method": "loginUser", "args": [account.username, account.password]}
                for position, (_, account) in enumerate(group)
            ]
            try:
                login_results = client.call_many(login_calls)
            except Exception:
                login_records.extend((0, "login_failure") for _ in group)
                raise
            for position, result in enumerate(login_results):
                account_index, _account = group[position]
                outcome, data = _operation_outcome(result)
                if outcome == "success" and isinstance(data, dict) and data.get("purchaseSession"):
                    tokens[account_index] = data["purchaseSession"]
                    login_records.append(
                        (float(result.get("latencySeconds", time.monotonic() - login_started)), "success")
                    )
                else:
                    login_records.append(
                        (float(result.get("latencySeconds", time.monotonic() - login_started)), "login_failure")
                    )
                    worker_errors.append("One or more test accounts could not authenticate.")
                    stop.set()
            ready_barrier.wait(timeout=60)

            warmup_started = time.monotonic()
            if group and group[0][0] in tokens:
                _account_index, warmup_account = group[0]
                warmup_result = client.call_many(
                    [
                        {
                            "index": 0,
                            "method": "getDashboardStats",
                            "args": [tokens[_account_index], warmup_account.branch],
                        }
                    ]
                )[0]
                warmup_outcome, _ = _operation_outcome(warmup_result)
                warmup_records.append(
                    (
                        float(warmup_result.get("latencySeconds", time.monotonic() - warmup_started)),
                        warmup_outcome,
                    )
                )
                if warmup_outcome != "success":
                    worker_errors.append("Staging warm-up RPC failed.")
                    stop.set()
            if config.warmup_seconds:
                remaining = config.warmup_seconds - (time.monotonic() - warmup_started)
                if remaining > 0:
                    time.sleep(remaining)

            write_done: set[int] = set()
            for stage_index, stage in enumerate(stages):
                barriers[stage_index].wait(timeout=60)
                if stop.is_set():
                    continue
                active = [(idx, account) for idx, account in group if idx < stage.concurrency and idx in tokens]
                rng = random.Random(stage.concurrency + worker_index)
                stage_end = stage.started_at + stage.duration
                while active and time.monotonic() < stage_end and not stop.is_set():
                    calls: list[dict[str, Any]] = []
                    metadata: list[tuple[int, str, float]] = []
                    for account_index, account in active:
                        choices = list(config.scenario_weights)
                        weights = [config.scenario_weights[name] for name in choices]
                        scenario = rng.choices(choices, weights=weights, k=1)[0]
                        method = SCENARIO_METHODS[scenario]
                        token = tokens[account_index]
                        if scenario == "dashboard":
                            args = [token, account.branch]
                        elif scenario == "warehouse":
                            args = [token, "ALL", account.branch]
                        elif scenario == "pos_transactions":
                            args = [token, {"branch": account.branch, "limit": 20}]
                        else:
                            args = [
                                token,
                                datetime.now(BANGKOK_TIMEZONE).strftime("%Y-%m-%d"),
                                account.branch,
                            ]

                        if scenario == "pos_write" and account_index not in write_done:
                            with write_lock:
                                can_write = write_slots < config.max_write_requests
                                if can_write:
                                    write_slots += 1
                            if can_write:
                                args = [_write_payload(config, account, account_index), token]
                                write_done.add(account_index)
                            else:
                                with write_lock:
                                    choices = [name for name in config.scenario_weights if name != "pos_write"]
                                    weights = [config.scenario_weights[name] for name in choices]
                                scenario = rng.choices(choices, weights=weights, k=1)[0]
                                method = SCENARIO_METHODS[scenario]
                                if scenario == "dashboard":
                                    args = [token, account.branch]
                                elif scenario == "warehouse":
                                    args = [token, "ALL", account.branch]
                                elif scenario == "pos_transactions":
                                    args = [token, {"branch": account.branch, "limit": 20}]
                                else:
                                    args = [
                                        token,
                                        datetime.now(BANGKOK_TIMEZONE).strftime("%Y-%m-%d"),
                                        account.branch,
                                    ]
                        elif scenario == "pos_write":
                            choices = [name for name in config.scenario_weights if name != "pos_write"]
                            weights = [config.scenario_weights[name] for name in choices]
                            scenario = rng.choices(choices, weights=weights, k=1)[0]
                            method = SCENARIO_METHODS[scenario]
                            if scenario == "dashboard":
                                args = [token, account.branch]
                            elif scenario == "warehouse":
                                args = [token, "ALL", account.branch]
                            elif scenario == "pos_transactions":
                                args = [token, {"branch": account.branch, "limit": 20}]
                            else:
                                args = [
                                    token,
                                    datetime.now(BANGKOK_TIMEZONE).strftime("%Y-%m-%d"),
                                    account.branch,
                                ]
                        calls.append(
                            {
                                "index": len(calls),
                                "method": method,
                                "args": args,
                            }
                        )
                        metadata.append((account_index, scenario, time.monotonic()))

                    stage.begin_batch(len(calls))
                    try:
                        results = client.call_many(calls)
                    except Exception as error:
                        failure = "timeout" if type(error).__name__ == "TimeoutException" else "rpc_error"
                        for _account_index, scenario, started in metadata:
                            stage.add(scenario, time.monotonic() - started, failure)
                        worker_errors.append(f"RPC batch failed: {type(error).__name__}.")
                        stop.set()
                        break
                    finally:
                        stage.end_batch(len(calls))
                    by_index = {int(result.get("index", -1)): result for result in results}
                    for position, (_account_index, scenario, started) in enumerate(metadata):
                        result = by_index.get(position, {"ok": False, "timedOut": True})
                        outcome, data = _operation_outcome(result)
                        stage.add(
                            scenario,
                            float(result.get("latencySeconds", time.monotonic() - started)),
                            outcome,
                        )
                        if scenario == "pos_write" and outcome == "success":
                            sale_id = (
                                data.get("data", {}).get("saleId")
                                if isinstance(data, dict) and isinstance(data.get("data"), dict)
                                else None
                            )
                            if sale_id:
                                my_sales.append((_account_index, str(sale_id)))
                    if stage.should_stop(config.stop_error_rate, config.stop_p95_seconds):
                        break
                    time.sleep(0.05)
                if stage.guard_reason:
                    stop.set()

            for account_index, account in group:
                expected_ids = [
                    sale_id for written_index, sale_id in my_sales
                    if written_index == account_index
                ]
                if not expected_ids:
                    continue
                with reconciliation_lock:
                    reconciliation["expected"] += len(expected_ids)
                try:
                    result = client.call_many(
                        [
                            {
                                "index": 0,
                                "method": "getRetailPosTransactions",
                                "args": [
                                    tokens[account_index],
                                    {
                                        "branch": account.branch,
                                        "date": datetime.now(BANGKOK_TIMEZONE).strftime("%Y-%m-%d"),
                                        "limit": 1000,
                                    },
                                ],
                            }
                        ]
                    )[0]
                except Exception:
                    with reconciliation_lock:
                        reconciliation["missing"] += len(expected_ids)
                        reconciliation["passed"] = False
                    worker_errors.append("POS test sales could not be reconciled in staging.")
                    continue
                outcome, data = _operation_outcome(result)
                check = reconcile_sale_ids(expected_ids, data) if outcome == "success" else {
                    "expected": len(expected_ids),
                    "observed": 0,
                    "missing": len(expected_ids),
                    "passed": False,
                }
                with reconciliation_lock:
                    reconciliation["observed"] += check["observed"]
                    reconciliation["missing"] += check["missing"]
                    reconciliation["duplicates"] += check.get("duplicates", 0)
                    reconciliation["passed"] = reconciliation["passed"] and check["passed"]
        except threading.BrokenBarrierError:
            pass
        except Exception as error:
            worker_errors.append(f"Worker failed: {type(error).__name__}.")
            stop.set()
            for barrier in barriers:
                try:
                    barrier.abort()
                except Exception:
                    pass
            try:
                ready_barrier.abort()
            except Exception:
                pass
        finally:
            if client is not None:
                if tokens:
                    try:
                        client.call_many(
                            [
                                {
                                    "index": index,
                                    "method": "logoutPurchaseSession",
                                    "args": [token],
                                }
                                for index, token in enumerate(tokens.values())
                            ]
                        )
                    except Exception:
                        worker_errors.append("A test session could not be logged out cleanly.")
                try:
                    client.close()
                except Exception:
                    worker_errors.append("A browser worker could not close cleanly.")

    threads = [
        threading.Thread(target=worker, args=(index, group), daemon=True)
        for index, group in enumerate(groups)
    ]
    for thread in threads:
        thread.start()
    join_deadline = time.monotonic() + max(
        120,
        config.stage_seconds * len(stages) + config.warmup_seconds + 180,
    )
    try:
        for thread in threads:
            thread.join(timeout=max(0, join_deadline - time.monotonic()))
    except KeyboardInterrupt:
        worker_errors.append("Run interrupted by operator; stopping workers and preserving partial metrics.")
        stop.set()
        for barrier in barriers:
            barrier.abort()
        ready_barrier.abort()
        cleanup_deadline = time.monotonic() + RPC_TIMEOUT_SECONDS + 15
        for thread in threads:
            thread.join(timeout=max(0, cleanup_deadline - time.monotonic()))
    alive_threads = [thread for thread in threads if thread.is_alive()]
    if alive_threads:
        stop.set()
        for barrier in barriers:
            barrier.abort()
        ready_barrier.abort()
        cleanup_deadline = time.monotonic() + RPC_TIMEOUT_SECONDS + 15
        for thread in alive_threads:
            thread.join(timeout=max(0, cleanup_deadline - time.monotonic()))
    if any(thread.is_alive() for thread in threads):
        worker_errors.append("One or more browser workers exceeded the overall run timeout.")
    write_unconfirmed = max(0, write_slots - reconciliation["expected"])
    if write_unconfirmed:
        reconciliation["passed"] = False
    reconciliation["passed"] = (
        reconciliation["passed"]
        and reconciliation["expected"] == reconciliation["observed"]
        and reconciliation["missing"] == 0
        and reconciliation["duplicates"] == 0
    )
    for stage in stages:
        if stage.started_at:
            stage.finished_at = time.monotonic()

    reports = [stage.report() for stage in stages if stage.started_at]
    error_rate = (
        sum(stage["attempted"] - stage["successful"] for stage in reports)
        / max(1, sum(stage["attempted"] for stage in reports))
    )
    return {
        "schema_version": 1,
        "run_id": config.run_id,
        "started_at_utc": run_started,
        "environment": "staging",
        "staging_url_sha256": hashlib.sha256(
            _normalized_url(config.staging_url, "Staging URL").encode("utf-8")
        ).hexdigest(),
        "identity_model": (
            "ERP application sessions sharing the Apps Script deployment identity "
            "and its quotas; not separate Google identities or independent browsers."
        ),
        "configuration": {
            "accounts": len(config.accounts),
            "browser_workers": browser_workers,
            "stages": list(config.stages),
            "stage_seconds": config.stage_seconds,
            "warmup_seconds": config.warmup_seconds,
            "scenario_weights": dict(config.scenario_weights),
            "writes_enabled": config.enable_writes,
            "max_write_requests": config.max_write_requests,
            "stop_error_rate": config.stop_error_rate,
            "stop_p95_seconds": config.stop_p95_seconds,
        },
        "login": {
            "attempted": len(login_records),
            "successful": sum(outcome == "success" for _, outcome in login_records),
            "failed": sum(outcome != "success" for _, outcome in login_records),
            "latency_seconds": {
                "p50": _percentile([latency for latency, _ in login_records], 0.50),
                "p95": _percentile([latency for latency, _ in login_records], 0.95),
                "p99": _percentile([latency for latency, _ in login_records], 0.99),
            },
        },
        "warmup": {
            "attempted": len(warmup_records),
            "successful": sum(outcome == "success" for _, outcome in warmup_records),
            "failed": sum(outcome != "success" for _, outcome in warmup_records),
        },
        "stages": reports,
        "writes": {
            "attempted": write_slots,
            "successful": reconciliation["observed"],
            "unconfirmed": write_unconfirmed,
            "reconciliation": reconciliation,
        },
        "overall_error_rate": round(error_rate, 6),
        "worker_errors": worker_errors,
        "passed": (
            not worker_errors
            and error_rate <= config.stop_error_rate
            and all(stage["stopped_by_guard"] is None for stage in reports)
            and reconciliation["passed"]
        ),
    }


def write_reports(report: dict[str, Any], output_dir: Path, repo_root: Path = ROOT) -> None:
    output_dir = output_dir.expanduser().resolve()
    root = repo_root.resolve()
    if output_dir == root or root in output_dir.parents:
        raise ValueError("Load-test reports must be written outside the repository.")
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True), encoding="utf-8"
    )
    with (output_dir / "metrics.csv").open("w", newline="", encoding="utf-8") as target:
        writer = csv.DictWriter(
            target,
            fieldnames=[
                "concurrency",
                "scenario",
                "attempted",
                "successful",
                "p50_seconds",
                "p95_seconds",
                "p99_seconds",
                "throughput_per_second",
            ],
        )
        writer.writeheader()
        for stage in report["stages"]:
            for scenario, metrics in stage["scenarios"].items():
                latency = metrics["latency_seconds"]
                writer.writerow(
                    {
                        "concurrency": stage["concurrency"],
                        "scenario": scenario,
                        "attempted": metrics["attempted"],
                        "successful": metrics["successful"],
                        "p50_seconds": latency["p50"],
                        "p95_seconds": latency["p95"],
                        "p99_seconds": latency["p99"],
                        "throughput_per_second": stage["throughput_per_second"],
                    }
                )
    lines = [
        "# Quickapp staging load test",
        "",
        f"- Run ID: `{report['run_id']}`",
        f"- Application test accounts: {report['configuration']['accounts']}",
        f"- Browser workers: {report['configuration']['browser_workers']}",
        "- Environment: staging only",
        "- Interpretation: application sessions share the deployment identity and quotas.",
        f"- Writes enabled: {report['configuration']['writes_enabled']}",
        "",
        "| Sessions | Requests | Successful | Throughput/s | p50 ms | p95 ms | p99 ms | Stop guard |",
        "|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for stage in report["stages"]:
        latency = stage["latency_seconds"]
        lines.append(
            f"| {stage['concurrency']} | {stage['attempted']} | {stage['successful']} "
            f"| {stage['throughput_per_second']} | {_ms(latency['p50'])} "
            f"| {_ms(latency['p95'])} | {_ms(latency['p99'])} "
            f"| {stage['stopped_by_guard'] or 'not triggered'} |"
        )
    lines.extend(
        [
            "",
            f"- Overall error rate: {report['overall_error_rate']:.2%}",
            f"- Worker errors: {len(report['worker_errors'])}",
            f"- POS writes without a confirmed sale ID: {report['writes']['unconfirmed']}",
            f"- POS write reconciliation passed: {report['writes']['reconciliation']['passed']}",
            "",
            "These results describe only this staging deployment, dataset, and workload. "
            "They do not establish production or million-user capacity.",
            "",
        ]
    )
    (output_dir / "summary.md").write_text("\n".join(lines), encoding="utf-8")


def _ms(value: float | None) -> str:
    return "n/a" if value is None else str(round(value * 1000, 1))


def _parse_mix(value: str) -> dict[str, float]:
    result: dict[str, float] = {}
    for part in value.split(","):
        name, separator, weight = part.partition("=")
        if not separator:
            raise argparse.ArgumentTypeError("Scenario mix format is name=weight,...")
        try:
            result[name.strip()] = float(weight)
        except ValueError:
            raise argparse.ArgumentTypeError("Scenario weights must be numeric.") from None
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--accounts", type=Path, required=True, help="External CSV with username,password,branch")
    parser.add_argument("--users", type=int, default=100)
    parser.add_argument("--stages", default="1,10,25,50,100")
    parser.add_argument("--stage-seconds", type=float, default=120)
    parser.add_argument("--warmup-seconds", type=float, default=10)
    parser.add_argument("--stop-error-rate", type=float, default=0.01)
    parser.add_argument("--stop-p95-seconds", type=float, default=10)
    parser.add_argument("--guard-window-seconds", type=float, default=15)
    parser.add_argument("--scenario-mix", type=_parse_mix, default=None)
    parser.add_argument("--output-dir", type=Path, default=Path(os.getenv("TEMP", "/tmp")) / "quickapp-load-tests")
    parser.add_argument("--enable-writes", action="store_true")
    parser.add_argument("--max-write-requests", type=int, default=0)
    parser.add_argument("--write-fixture", type=Path)
    args = parser.parse_args(argv)
    try:
        staging_url = os.environ.get("QUICKAPP_STAGING_URL", "")
        production_url = os.environ.get("QUICKAPP_PRODUCTION_URL", "")
        if not staging_url or not production_url:
            raise ValueError("QUICKAPP_STAGING_URL and QUICKAPP_PRODUCTION_URL are required.")
        accounts = load_accounts(args.accounts, args.users)
        parsed_stages = tuple(int(value) for value in args.stages.split(","))
        stages = tuple(value for value in parsed_stages if 0 < value <= args.users)
        if not stages or stages[-1] != args.users:
            stages = stages + (args.users,)
        fixture = load_write_fixture(args.write_fixture) if args.write_fixture else None
        scenario_weights = args.scenario_mix or dict(DEFAULT_SCENARIO_WEIGHTS)
        if args.enable_writes and args.scenario_mix is None:
            scenario_weights["pos_write"] = 0.05
        config = LoadConfig(
            staging_url=staging_url,
            production_url=production_url,
            accounts=accounts,
            stages=stages,
            stage_seconds=args.stage_seconds,
            warmup_seconds=args.warmup_seconds,
            stop_error_rate=args.stop_error_rate,
            stop_p95_seconds=args.stop_p95_seconds,
            guard_window_seconds=args.guard_window_seconds,
            scenario_weights=scenario_weights,
            enable_writes=args.enable_writes,
            write_confirmation=os.environ.get("QUICKAPP_LOAD_ALLOW_STAGING_WRITES", ""),
            max_write_requests=args.max_write_requests,
            write_fixture=fixture,
        )
        validate_config(config)
        report = run_load(config)
        write_reports(report, args.output_dir)
        print(
            f"Run {report['run_id']}: "
            f"{'PASS' if report['passed'] else 'FAIL'}; "
            f"report: {(args.output_dir.resolve() / 'summary.md')}"
        )
        return 0 if report["passed"] else 1
    except (ValueError, OSError) as error:
        parser.error(str(error))
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
