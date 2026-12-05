#!/usr/bin/env python3
"""Canonical CLI entrypoint for the VeloKinetics Playwright E2E test suite (`npm run qa`)."""

from __future__ import annotations

import argparse
import json
import signal
import sys
from pathlib import Path
from typing import Any

# Ensure repo root is on sys.path regardless of caller CWD (no PYTHONPATH required).
_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from tests.e2e.harness.config import (  # noqa: E402
    DEFAULT_TIMEOUT_MS,
    MIN_TIMEOUT_MS,
    RunConfig,
    validate_screenshots_dir,
)
from tests.e2e.harness.registry import (  # noqa: E402
    format_test_list_json,
    format_test_list_table,
    get_registered_tests,
)
from tests.e2e.harness.server import PreflightError, VitePreviewServer  # noqa: E402


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="run_e2e.py",
        description="VeloKinetics opaque-box Playwright E2E runner (Tiers 1-4).",
    )
    parser.add_argument(
        "--tier",
        choices=("1", "2", "3", "4", "all"),
        default="all",
        help="Select test tier to run or list (default: all).",
    )
    parser.add_argument(
        "--list-tests",
        action="store_true",
        help="Print deterministic test inventory and exit 0 (never needs dist/ or Chromium).",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run isolated mock HTTP server + Chromium anti-tautology self-test.",
    )
    parser.add_argument(
        "--base-url",
        default=None,
        help="Target an already-running server URL instead of spawning vite preview.",
    )
    parser.add_argument(
        "--screenshots-dir",
        default=None,
        help="Directory for visual QA & failure screenshots (MUST be outside git repo).",
    )
    parser.add_argument(
        "--json-report",
        default=None,
        help="Write structured UTF-8 JSON report (schema_version: 1) to this path.",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=DEFAULT_TIMEOUT_MS,
        help=f"Default Playwright action timeout in ms (>= {MIN_TIMEOUT_MS}, default: {DEFAULT_TIMEOUT_MS}).",
    )
    parser.add_argument(
        "--filter",
        dest="test_filter",
        default=None,
        help="Case-insensitive substring filter on test_id, feature_ids, or title.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.timeout < MIN_TIMEOUT_MS:
        print(
            f"Configuration error: --timeout must be >= {MIN_TIMEOUT_MS} ms "
            f"(got {args.timeout}).",
            file=sys.stderr,
        )
        return 2

    screenshots_dir: Path | None = None
    if args.screenshots_dir is not None:
        try:
            screenshots_dir = validate_screenshots_dir(
                args.screenshots_dir, repo_root=_REPO_ROOT
            )
        except ValueError as exc:
            print(f"Configuration error: {exc}", file=sys.stderr)
            return 2

    json_report: Path | None = Path(args.json_report).expanduser().resolve() if args.json_report else None

    if args.self_test:
        from tests.e2e.harness.self_test import run_self_test

        return run_self_test()

    # Register all 4 tier suites deterministically.
    import tests.e2e.suites  # noqa: F401

    matched_tests = get_registered_tests(
        tier=args.tier, test_filter=args.test_filter
    )

    if args.list_tests:
        print(format_test_list_table(matched_tests))
        if json_report is not None:
            payload: dict[str, Any] = format_test_list_json(
                matched_tests, tier=args.tier, test_filter=args.test_filter
            )
            json_report.parent.mkdir(parents=True, exist_ok=True)
            json_report.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            print(f"JSON inventory written to: {json_report}")
        return 0

    if not matched_tests:
        print(
            f"Configuration error: 0 E2E tests matched --tier={args.tier} "
            f"--filter={args.test_filter!r}. Refusing to pass vacuously.",
            file=sys.stderr,
        )
        return 2

    from tests.e2e.harness.runner import run_suite

    config = RunConfig(
        tier=args.tier,
        list_tests=False,
        self_test=False,
        base_url=args.base_url,
        screenshots_dir=screenshots_dir,
        screenshots_dir_is_temp=(screenshots_dir is None),
        json_report=json_report,
        timeout_ms=args.timeout,
        test_filter=args.test_filter,
        repo_root=_REPO_ROOT,
        headless=True,
    )

    active_servers: list[VitePreviewServer] = []

    def _handle_signal(signum: int, _frame: Any) -> None:
        for srv in active_servers:
            srv.stop()
        sys.exit(128 + signum)

    prev_int = signal.signal(signal.SIGINT, _handle_signal)
    prev_term = signal.signal(signal.SIGTERM, _handle_signal)
    try:
        exit_code, _report = run_suite(
            config, matched_tests, active_server_holder=active_servers
        )
        return exit_code
    except PreflightError as exc:
        print(f"Preflight error: {exc}", file=sys.stderr)
        return 2
    except ValueError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2
    finally:
        signal.signal(signal.SIGINT, prev_int)
        signal.signal(signal.SIGTERM, prev_term)
        for srv in active_servers:
            srv.stop()


if __name__ == "__main__":
    raise SystemExit(main())
