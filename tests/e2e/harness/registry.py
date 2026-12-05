"""Test registry, @e2e_test decorator, deterministic tier/substring filtering, and --list-tests."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Callable

from tests.e2e.harness.config import VIEWPORTS

if TYPE_CHECKING:
    from tests.e2e.harness.runner import TestContext

VALID_TIERS = frozenset({1, 2, 3, 4})


@dataclass(frozen=True)
class TestCase:
    """Metadata and callable for a single registered E2E test."""

    test_id: str
    tier: int
    title: str
    viewports: tuple[str, ...]
    feature_ids: tuple[str, ...]
    fn: Callable[[TestContext], None]
    allow_service_workers: bool = False
    check_pwa_manifest: bool = False


_REGISTRY: list[TestCase] = []
_REGISTERED_IDS: set[str] = set()


def e2e_test(
    *,
    test_id: str,
    tier: int,
    title: str,
    viewports: tuple[str, ...] = ("desktop",),
    feature_ids: tuple[str, ...] = (),
    allow_service_workers: bool = False,
    check_pwa_manifest: bool = False,
) -> Callable[[Callable[[TestContext], None]], Callable[[TestContext], None]]:
    """Register an opaque-box E2E test case deterministically."""
    if tier not in VALID_TIERS:
        raise ValueError(f"Invalid tier {tier!r} for {test_id}; expected 1..4.")
    if not viewports:
        raise ValueError(f"Test {test_id} must declare at least one viewport.")
    for vp in viewports:
        if vp not in VIEWPORTS:
            raise ValueError(
                f"Unknown viewport '{vp}' for {test_id}; expected one of {sorted(VIEWPORTS)}."
            )
    if test_id in _REGISTERED_IDS:
        raise ValueError(f"Duplicate E2E test_id registered: '{test_id}'.")

    def decorator(fn: Callable[[TestContext], None]) -> Callable[[TestContext], None]:
        tc = TestCase(
            test_id=test_id,
            tier=tier,
            title=title,
            viewports=tuple(viewports),
            feature_ids=tuple(feature_ids),
            fn=fn,
            allow_service_workers=allow_service_workers,
            check_pwa_manifest=check_pwa_manifest,
        )
        _REGISTERED_IDS.add(test_id)
        _REGISTRY.append(tc)
        return fn

    return decorator


def get_registered_tests(
    tier: str = "all",
    test_filter: str | None = None,
) -> list[TestCase]:
    """Return registered tests filtered by tier and optional substring match."""
    tests = list(_REGISTRY)
    if tier != "all":
        tier_num = int(tier)
        tests = [t for t in tests if t.tier == tier_num]

    if test_filter:
        needle = test_filter.strip().lower()
        if needle:
            tests = [
                t
                for t in tests
                if needle in t.test_id.lower()
                or any(needle in fid.lower() for fid in t.feature_ids)
                or needle in t.title.lower()
            ]

    tests.sort(key=lambda t: (t.tier, t.test_id))
    return tests


def format_test_list_table(tests: list[TestCase]) -> str:
    """Format a deterministic human-readable inventory table for --list-tests."""
    if not tests:
        return "No matching E2E tests registered."

    headers = ("TEST ID", "TIER", "VIEWPORTS", "FEATURES", "TITLE")
    rows = [
        (
            tc.test_id,
            f"T{tc.tier}",
            ",".join(tc.viewports),
            ",".join(tc.feature_ids),
            tc.title,
        )
        for tc in tests
    ]
    widths = [
        max(len(headers[i]), *(len(r[i]) for r in rows))
        for i in range(len(headers))
    ]
    # Cap FEATURES and TITLE width padding slightly only on display? No, full clean alignment.
    fmt = "  ".join(f"{{:<{w}}}" for w in widths)
    sep = "  ".join("-" * w for w in widths)
    lines = [fmt.format(*headers), sep]
    for r in rows:
        lines.append(fmt.format(*r))
    total_executions = sum(len(tc.viewports) for tc in tests)
    lines.append("")
    lines.append(
        f"Total: {len(tests)} test case(s), {total_executions} viewport execution(s)."
    )
    return "\n".join(lines)


def format_test_list_json(tests: list[TestCase], *, tier: str, test_filter: str | None) -> dict[str, Any]:
    """Format a structured JSON payload for --list-tests --json-report."""
    return {
        "schema_version": 1,
        "mode": "list_tests",
        "tier_filter": tier,
        "test_filter": test_filter,
        "total_cases": len(tests),
        "total_executions": sum(len(tc.viewports) for tc in tests),
        "tests": [
            {
                "test_id": tc.test_id,
                "tier": tc.tier,
                "title": tc.title,
                "viewports": list(tc.viewports),
                "feature_ids": list(tc.feature_ids),
                "allow_service_workers": tc.allow_service_workers,
                "check_pwa_manifest": tc.check_pwa_manifest,
            }
            for tc in tests
        ],
    }
