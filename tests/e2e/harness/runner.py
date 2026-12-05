"""Playwright test runner with fresh BrowserContext per (test, viewport), reporting & cleanup."""

from __future__ import annotations

import json
import shutil
import tempfile
import time
import traceback
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

from playwright.sync_api import BrowserContext, Page, sync_playwright

from tests.e2e.harness.config import (
    VIEWPORTS,
    RunConfig,
    ViewportPreset,
    create_default_screenshots_dir,
    validate_screenshots_dir,
)
from tests.e2e.harness.invariants import InvariantMonitor
from tests.e2e.harness.registry import TestCase
from tests.e2e.harness.server import VitePreviewServer, normalize_base_url
from tests.e2e.harness.visual_qa import capture_screenshot


@dataclass
class TestContext:
    """Isolated per-(test, viewport) execution context passed to every E2E test."""

    page: Page
    context: BrowserContext
    base_url: str
    viewport_name: str
    viewport: ViewportPreset
    monitor: InvariantMonitor
    screenshots_dir: Path
    downloads_dir: Path
    timeout_ms: int
    repo_root: Path
    captured_screenshots: list[str] = field(default_factory=list)

    def goto_app(self, path: str = "", *, wait_until: str = "domcontentloaded") -> None:
        """Navigate to the app root (or relative subpath) and wait for initial root render."""
        target = urljoin(self.base_url, path) if path else self.base_url
        self.page.goto(target, wait_until=wait_until)  # type: ignore[arg-type]
        self.page.locator("body").wait_for(state="visible", timeout=self.timeout_ms)

    def check_invariants(
        self,
        *,
        check_pwa: bool = False,
        check_nan: bool = True,
        check_overflow: bool = True,
        check_images: bool = True,
    ) -> None:
        """Run an intermediate invariant assertion checkpoint."""
        self.monitor.assert_clean(
            check_pwa=check_pwa,
            check_nan=check_nan,
            check_overflow=check_overflow,
            check_images=check_images,
        )

    def capture_screenshot(self, name: str, *, full_page: bool = False) -> Path:
        """Save a screenshot safely outside the git repository and track its path."""
        path = capture_screenshot(
            self.page,
            self.screenshots_dir,
            name,
            full_page=full_page,
            repo_root=self.repo_root,
        )
        self.captured_screenshots.append(str(path))
        return path


@dataclass
class TestResult:
    """Execution outcome for one (test, viewport) run."""

    test_id: str
    tier: int
    title: str
    viewport: str
    feature_ids: list[str]
    status: str  # "passed" | "failed"
    duration_ms: int
    error: str | None = None
    invariant_violations: list[dict[str, Any]] = field(default_factory=list)
    external_warnings: list[dict[str, Any]] = field(default_factory=list)
    screenshot_path: str | None = None
    screenshots: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "test_id": self.test_id,
            "tier": self.tier,
            "title": self.title,
            "viewport": self.viewport,
            "feature_ids": self.feature_ids,
            "status": self.status,
            "duration_ms": self.duration_ms,
            "error": self.error,
            "invariant_violations": self.invariant_violations,
            "external_warnings": self.external_warnings,
            "screenshot_path": self.screenshot_path,
            "screenshots": self.screenshots,
        }


def _write_json_report(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def _print_summary(results: list[TestResult], total_ms: int) -> None:
    passed = sum(1 for r in results if r.status == "passed")
    failed = sum(1 for r in results if r.status != "passed")
    print("\n" + "=" * 78)
    print(f"VeloKinetics E2E Summary: {passed}/{len(results)} passed, {failed} failed ({total_ms} ms)")
    print("=" * 78)
    for res in results:
        tag = "PASS" if res.status == "passed" else "FAIL"
        warn_note = (
            f" [ext_warnings={len(res.external_warnings)}]"
            if res.external_warnings
            else ""
        )
        print(
            f"  [{tag}] {res.test_id} [{res.viewport}] ({res.duration_ms} ms){warn_note} — {res.title}"
        )
        if res.status != "passed":
            if res.error:
                first_line = res.error.splitlines()[0]
                print(f"         Error: {first_line}")
            for viol in res.invariant_violations[:5]:
                print(f"         Invariant [{viol['category']}]: {viol['message']}")
            if res.screenshot_path:
                print(f"         Failure screenshot: {res.screenshot_path}")
    print("=" * 78)


def run_suite(
    config: RunConfig,
    tests: list[TestCase],
    *,
    active_server_holder: list[VitePreviewServer] | None = None,
) -> tuple[int, dict[str, Any]]:
    """Execute all selected E2E tests across their declared viewports."""
    run_start = time.monotonic()

    if config.screenshots_dir is not None:
        shots_dir = validate_screenshots_dir(
            config.screenshots_dir, repo_root=config.repo_root
        )
        shots_dir.mkdir(parents=True, exist_ok=True)
        is_temp_shots = config.screenshots_dir_is_temp
    else:
        shots_dir = create_default_screenshots_dir(repo_root=config.repo_root)
        is_temp_shots = True

    results: list[TestResult] = []
    server: VitePreviewServer | None = None

    with tempfile.TemporaryDirectory(prefix="velokinetics-e2e-downloads-") as dl_tmp:
        downloads_root = Path(dl_tmp)
        try:
            if config.base_url is not None:
                base_url = normalize_base_url(config.base_url)
            else:
                server = VitePreviewServer(config.repo_root)
                if active_server_holder is not None:
                    active_server_holder.append(server)
                base_url = server.start()

            print(f"Running {len(tests)} E2E test case(s) against {base_url}")
            print(f"Screenshots dir: {shots_dir}")

            with sync_playwright() as pw:
                browser = pw.chromium.launch(headless=config.headless)
                try:
                    for tc in tests:
                        for vp_name in tc.viewports:
                            vp = VIEWPORTS[vp_name]
                            t0 = time.monotonic()
                            test_dl_dir = downloads_root / f"{tc.test_id}__{vp_name}"
                            test_dl_dir.mkdir(parents=True, exist_ok=True)

                            ctx_kwargs = vp.to_context_kwargs()
                            ctx_kwargs["accept_downloads"] = True
                            ctx_kwargs["service_workers"] = (
                                "allow" if tc.allow_service_workers else "block"
                            )

                            context = browser.new_context(**ctx_kwargs)
                            context.set_default_timeout(config.timeout_ms)
                            context.set_default_navigation_timeout(
                                max(config.timeout_ms, 15_000)
                            )
                            page = context.new_page()
                            monitor = InvariantMonitor(page, base_url)
                            test_ctx = TestContext(
                                page=page,
                                context=context,
                                base_url=base_url,
                                viewport_name=vp_name,
                                viewport=vp,
                                monitor=monitor,
                                screenshots_dir=shots_dir,
                                downloads_dir=test_dl_dir,
                                timeout_ms=config.timeout_ms,
                                repo_root=config.repo_root,
                            )

                            error_text: str | None = None
                            violations = []
                            failure_shot: str | None = None

                            try:
                                tc.fn(test_ctx)
                                violations = monitor.evaluate_all(
                                    check_pwa=tc.check_pwa_manifest,
                                    check_nan=True,
                                    check_overflow=True,
                                    check_images=True,
                                )
                            except Exception as exc:
                                error_text = (
                                    f"{type(exc).__name__}: {exc}\n"
                                    f"{traceback.format_exc()}"
                                )
                                try:
                                    violations = monitor.evaluate_all(
                                        check_pwa=False,
                                        check_nan=False,
                                        check_overflow=False,
                                        check_images=False,
                                    )
                                except Exception:
                                    violations = list(monitor.violations)
                            finally:
                                failed = bool(error_text or violations)
                                if failed:
                                    try:
                                        shot = capture_screenshot(
                                            page,
                                            shots_dir,
                                            f"FAIL_{tc.test_id}__{vp_name}",
                                            full_page=False,
                                            repo_root=config.repo_root,
                                        )
                                        failure_shot = str(shot)
                                    except Exception:
                                        failure_shot = None
                                monitor.detach()
                                try:
                                    context.close()
                                except Exception:
                                    pass

                            dur_ms = int((time.monotonic() - t0) * 1000)
                            status = "failed" if (error_text or violations) else "passed"
                            res = TestResult(
                                test_id=tc.test_id,
                                tier=tc.tier,
                                title=tc.title,
                                viewport=vp_name,
                                feature_ids=list(tc.feature_ids),
                                status=status,
                                duration_ms=dur_ms,
                                error=error_text,
                                invariant_violations=[v.to_dict() for v in violations],
                                external_warnings=[
                                    w.to_dict() for w in monitor.external_warnings
                                ],
                                screenshot_path=failure_shot,
                                screenshots=list(test_ctx.captured_screenshots),
                            )
                            results.append(res)
                            icon = "PASS" if status == "passed" else "FAIL"
                            print(f"  [{icon}] {tc.test_id}[{vp_name}] ({dur_ms} ms)")
                finally:
                    browser.close()
        finally:
            if server is not None:
                server.stop()

    total_ms = int((time.monotonic() - run_start) * 1000)
    passed_count = sum(1 for r in results if r.status == "passed")
    failed_count = len(results) - passed_count

    # Clean up auto-created temp screenshots dir on 100% pass if no persistent shots needed
    final_shots_dir: str | None = str(shots_dir)
    if is_temp_shots and failed_count == 0:
        shutil.rmtree(shots_dir, ignore_errors=True)
        final_shots_dir = None
    elif failed_count > 0:
        print(f"Retaining failure screenshots in: {shots_dir}")

    report: dict[str, Any] = {
        "schema_version": 1,
        "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mode": "e2e",
        "base_url": base_url,
        "tier_filter": config.tier,
        "test_filter": config.test_filter,
        "timeout_ms": config.timeout_ms,
        "screenshots_dir": final_shots_dir,
        "duration_ms": total_ms,
        "summary": {
            "total": len(results),
            "passed": passed_count,
            "failed": failed_count,
            "skipped": 0,
        },
        "results": [r.to_dict() for r in results],
    }

    _print_summary(results, total_ms)

    if config.json_report is not None:
        _write_json_report(config.json_report, report)
        print(f"JSON report written to: {config.json_report}")

    return (0 if failed_count == 0 else 1, report)
