"""Resilient opaque-box ARIA/label/text/:visible locator engine with zero silent passes."""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any

from playwright.sync_api import Locator, Page, expect


@dataclass(frozen=True)
class LocatorSpec:
    """Priority-ordered opaque-box locator specification.

    Priority order:
      1. Semantic ARIA roles + accessible name regex (`roles`)
      2. Accessible labels (`labels`)
      3. Visible domain text (`texts`)
      4. Optional secondary `[data-testid="..."]:visible` (`test_ids`)
      5. Last-resort structural CSS filtered to `:visible` (`css`)
    """

    name: str
    roles: tuple[tuple[str, str], ...] = ()
    labels: tuple[str, ...] = ()
    texts: tuple[str, ...] = ()
    test_ids: tuple[str, ...] = ()
    css: tuple[str, ...] = ()


def _get_page(root: Page | Locator) -> Page:
    return root if isinstance(root, Page) else root.page


def _visible_filter(root: Page | Locator, locator: Locator) -> Locator:
    page = _get_page(root)
    return locator.and_(page.locator(":visible"))


_UNESCAPED_SLASH_RE = re.compile(r"(?<!\\)((?:\\\\)*)/")
_CONTAINER_OPTION_SELECTOR = (
    'button, [role="button"], [role="tab"], [role="radio"], [role="option"], input[type="radio"]'
)


def compile_pw_regex(pattern: str, flags: int = re.I) -> re.Pattern[str]:
    """Compile a regex safe for Playwright selector serialization (escapes unescaped '/')."""
    escaped = _UNESCAPED_SLASH_RE.sub(r"\1\\/", pattern)
    return re.compile(escaped, flags)


def _build_candidate_locators(root: Page | Locator, spec: LocatorSpec) -> list[Locator]:
    """Return :visible-filtered candidate Locators in strict priority order:
    roles -> labels -> texts -> test_ids -> css.
    """
    candidates: list[Locator] = []

    for role, pattern in spec.roles:
        if pattern:
            candidates.append(
                _visible_filter(
                    root,
                    root.get_by_role(role, name=compile_pw_regex(pattern)),  # type: ignore[arg-type]
                )
            )
        else:
            candidates.append(
                _visible_filter(root, root.get_by_role(role))  # type: ignore[arg-type]
            )

    for pattern in spec.labels:
        candidates.append(
            _visible_filter(root, root.get_by_label(compile_pw_regex(pattern)))
        )

    for pattern in spec.texts:
        candidates.append(
            _visible_filter(root, root.get_by_text(compile_pw_regex(pattern)))
        )

    for tid in spec.test_ids:
        candidates.append(root.locator(f'[data-testid="{tid}"]:visible'))

    for selector in spec.css:
        candidates.append(_visible_filter(root, root.locator(selector)))

    if not candidates:
        raise ValueError(f"LocatorSpec '{spec.name}' defines no locator strategies.")

    return candidates


def _combine_union(candidates: list[Locator]) -> Locator:
    combined = candidates[0]
    for nxt in candidates[1:]:
        combined = combined.or_(nxt)
    return combined


def build_locator(root: Page | Locator, spec: LocatorSpec) -> Locator:
    """Build a union Playwright Locator chain from a LocatorSpec (for auto-waiting).

    All text, test_id, and CSS candidates are filtered to visible elements so hidden
    responsive clones (e.g. `hidden md:flex`) never shadow active controls.
    """
    return _combine_union(_build_candidate_locators(root, spec))


def _pick_highest_priority_visible(candidates: list[Locator], fallback: Locator) -> Locator:
    """Select .first from the highest-priority candidate currently visible."""
    for cand in candidates:
        first_cand = cand.first
        try:
            if first_cand.is_visible():
                return first_cand
        except Exception:
            continue
    return fallback


def resolve_visible(
    root: Page | Locator,
    spec: LocatorSpec,
    timeout_ms: int = 8_000,
) -> Locator | None:
    """Wait up to timeout_ms for any strategy in spec, then return highest-priority visible match."""
    candidates = _build_candidate_locators(root, spec)
    union_first = _combine_union(candidates).first
    try:
        union_first.wait_for(state="visible", timeout=timeout_ms)
    except Exception:
        return None
    return _pick_highest_priority_visible(candidates, union_first)


def dump_visible_controls(root: Page | Locator, max_items: int = 40) -> str:
    """Collect a concise diagnostic dump of visible interactive controls on screen."""
    page = _get_page(root)
    try:
        items: list[dict[str, Any]] = page.evaluate(
            """(limit) => {
                const selectors = [
                    'button', 'a', 'input', 'select', 'textarea',
                    '[role="tab"]', '[role="button"]', '[role="slider"]',
                    '[role="combobox"]', '[role="switch"]', '[role="checkbox"]',
                    '[role="dialog"]', '[role="alert"]', 'h1', 'h2', 'h3'
                ].join(',');
                const out = [];
                for (const el of document.querySelectorAll(selectors)) {
                    if (out.length >= limit) break;
                    const rect = el.getBoundingClientRect();
                    const style = window.getComputedStyle(el);
                    if (
                        rect.width <= 0 ||
                        rect.height <= 0 ||
                        style.display === 'none' ||
                        style.visibility === 'hidden'
                    ) {
                        continue;
                    }
                    const text = (el.innerText || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
                    out.push({
                        tag: el.tagName.toLowerCase(),
                        role: el.getAttribute('role') || '',
                        type: el.getAttribute('type') || '',
                        ariaLabel: el.getAttribute('aria-label') || '',
                        testid: el.getAttribute('data-testid') || '',
                        text,
                    });
                }
                return out;
            }""",
            max_items,
        )
    except Exception as exc:
        return f"(unable to dump visible controls: {exc})"

    if not items:
        return "(no visible controls found)"
    lines = []
    for it in items:
        bits = [f"<{it['tag']}>"]
        if it["role"]:
            bits.append(f"role={it['role']}")
        if it["type"]:
            bits.append(f"type={it['type']}")
        if it["ariaLabel"]:
            bits.append(f"aria-label='{it['ariaLabel']}'")
        if it["testid"]:
            bits.append(f"testid='{it['testid']}'")
        if it["text"]:
            bits.append(f"text='{it['text']}'")
        lines.append("  - " + " ".join(bits))
    return "\n".join(lines)


def require_visible(
    root: Page | Locator,
    spec: LocatorSpec,
    timeout_ms: int = 8_000,
) -> Locator:
    """Auto-wait on union locator, then return .first from the highest-priority visible strategy."""
    candidates = _build_candidate_locators(root, spec)
    union_first = _combine_union(candidates).first
    try:
        expect(union_first).to_be_visible(timeout=timeout_ms)
    except Exception as exc:
        page = _get_page(root)
        vp = page.viewport_size
        controls = dump_visible_controls(root)
        raise AssertionError(
            f"Required element '{spec.name}' was not visible within {timeout_ms} ms.\n"
            f"URL: {page.url} | Viewport: {vp}\n"
            f"Spec: roles={spec.roles}, labels={spec.labels}, texts={spec.texts}, "
            f"test_ids={spec.test_ids}, css={spec.css}\n"
            f"Visible controls on screen:\n{controls}\n"
            f"Original error: {exc}"
        ) from exc
    return _pick_highest_priority_visible(candidates, union_first)


def click_control(
    root: Page | Locator,
    spec: LocatorSpec,
    timeout_ms: int = 8_000,
) -> Locator:
    """Locate a required visible control, scroll into view, click it, and return it."""
    loc = require_visible(root, spec, timeout_ms=timeout_ms)
    loc.scroll_into_view_if_needed(timeout=timeout_ms)
    loc.click(timeout=timeout_ms)
    return loc


def _select_from_native_select(
    sel: Locator,
    option_re: re.Pattern[str],
    option_pattern: str,
    label: str,
    timeout_ms: int,
) -> Locator:
    options: list[dict[str, str]] = sel.evaluate(
        """el => Array.from(el.options).map(o => ({
            value: o.value,
            label: (o.textContent || o.label || '').trim()
        }))"""
    )
    for opt in options:
        if option_re.search(opt["label"]) or option_re.search(opt["value"]):
            sel.scroll_into_view_if_needed(timeout=timeout_ms)
            sel.select_option(value=opt["value"], timeout=timeout_ms)
            return sel
    raise AssertionError(
        f"No <option> matching /{option_pattern}/i in '{label}'. "
        f"Available options: {options}"
    )


def select_option_or_button(
    root: Page | Locator,
    container_spec: LocatorSpec | None,
    option_pattern: str,
    timeout_ms: int = 8_000,
) -> Locator:
    """Select an option transparently from either a <select> combobox or button/tab group."""
    option_re = re.compile(option_pattern, re.I)

    # Strategy 1: If container_spec matches a visible element, strictly scope within it.
    if container_spec is not None:
        container_loc = resolve_visible(root, container_spec, timeout_ms=min(1_000, timeout_ms))
        if container_loc is not None:
            try:
                tag = container_loc.evaluate("el => el.tagName.toLowerCase()")
            except Exception:
                tag = ""
            if tag == "select":
                return _select_from_native_select(
                    container_loc, option_re, option_pattern, container_spec.name, timeout_ms
                )
            if tag:
                # Wrapper element containing a visible <select> descendant
                inner_select = _visible_filter(container_loc, container_loc.locator("select"))
                if inner_select.count() > 0:
                    return _select_from_native_select(
                        inner_select.first,
                        option_re,
                        option_pattern,
                        container_spec.name,
                        timeout_ms,
                    )

                # Non-select container (e.g. button/tab/radio group): search inside first.
                scoped_spec = LocatorSpec(
                    name=f"{container_spec.name} -> /{option_pattern}/",
                    roles=(
                        ("button", option_pattern),
                        ("tab", option_pattern),
                        ("radio", option_pattern),
                        ("option", option_pattern),
                    ),
                )
                scoped_loc = resolve_visible(
                    container_loc, scoped_spec, timeout_ms=min(600, timeout_ms)
                )
                if scoped_loc is not None:
                    scoped_loc.scroll_into_view_if_needed(timeout=timeout_ms)
                    scoped_loc.click(timeout=timeout_ms)
                    return scoped_loc

                # Refuse to leak outside a matched container that already hosts visible options
                existing_opts = _visible_filter(
                    container_loc, container_loc.locator(_CONTAINER_OPTION_SELECTOR)
                )
                existing_count = existing_opts.count()
                if existing_count >= 1:
                    labels: list[str] = []
                    for idx in range(min(existing_count, 20)):
                        el = existing_opts.nth(idx)
                        txt = (
                            el.get_attribute("aria-label")
                            or (el.inner_text() or "").strip()
                            or el.get_attribute("value")
                            or ""
                        ).strip()
                        labels.append(txt)
                    raise AssertionError(
                        f"No option matching /{option_pattern}/i inside container "
                        f"'{container_spec.name}' (found {existing_count} visible option(s): {labels})."
                    )

    # Strategy 2: Visible button/tab/radio matching option_pattern anywhere in root.
    btn_spec = LocatorSpec(
        name=f"Option /{option_pattern}/",
        roles=(
            ("button", option_pattern),
            ("tab", option_pattern),
            ("radio", option_pattern),
            ("option", option_pattern),
        ),
    )
    btn_loc = resolve_visible(root, btn_spec, timeout_ms=min(2_500, timeout_ms))
    if btn_loc is not None:
        btn_loc.scroll_into_view_if_needed(timeout=timeout_ms)
        btn_loc.click(timeout=timeout_ms)
        return btn_loc

    # Strategy 3: Any visible <select> in root that has an option matching option_pattern.
    selects = _visible_filter(root, root.locator("select"))
    count = selects.count()
    for idx in range(count):
        sel = selects.nth(idx)
        options = sel.evaluate(
            """el => Array.from(el.options).map(o => ({
                value: o.value,
                label: (o.textContent || o.label || '').trim()
            }))"""
        )
        for opt in options:
            if option_re.search(opt["label"]) or option_re.search(opt["value"]):
                sel.scroll_into_view_if_needed(timeout=timeout_ms)
                sel.select_option(value=opt["value"], timeout=timeout_ms)
                return sel

    raise AssertionError(
        f"Unable to select option matching /{option_pattern}/i "
        f"(container={container_spec.name if container_spec else None}).\n"
        f"Visible controls:\n{dump_visible_controls(root)}"
    )


def set_numeric_input(
    root: Page | Locator,
    spec: LocatorSpec,
    value: float | int | str,
    *,
    blur: bool = True,
    timeout_ms: int = 8_000,
) -> Locator:
    """Fill a numeric/text input via Playwright fill() and optionally blur to commit."""
    loc = require_visible(root, spec, timeout_ms=timeout_ms)
    loc.scroll_into_view_if_needed(timeout=timeout_ms)
    loc.fill(str(value), timeout=timeout_ms)
    if blur:
        loc.blur(timeout=timeout_ms)
    return loc


def clear_and_type_numeric(
    root: Page | Locator,
    spec: LocatorSpec,
    value: float | int | str,
    *,
    verify_empty: bool = True,
    blur: bool = True,
    timeout_ms: int = 8_000,
) -> Locator:
    """Clear a controlled numeric input via keyboard Backspace, verify empty, type value, blur."""
    loc = require_visible(root, spec, timeout_ms=timeout_ms)
    loc.scroll_into_view_if_needed(timeout=timeout_ms)
    loc.click(timeout=timeout_ms)
    loc.press("Control+a", timeout=timeout_ms)
    loc.press("Backspace", timeout=timeout_ms)
    if verify_empty and loc.input_value(timeout=timeout_ms) != "":
        loc.fill("", timeout=timeout_ms)
    if verify_empty:
        remaining = loc.input_value(timeout=timeout_ms)
        if remaining != "":
            raise AssertionError(
                f"Numeric input '{spec.name}' refused to clear (still '{remaining}')."
            )
    text_val = str(value)
    if text_val:
        loc.type(text_val, timeout=timeout_ms)
    if blur:
        loc.blur(timeout=timeout_ms)
    return loc


def _format_slider_number(value: float) -> str:
    """Format a finite slider value cleanly without .4g truncation or scientific notation."""
    if abs(value) < 1e-9:
        return "0"
    if abs(value - round(value)) < 1e-9:
        return str(int(round(value)))
    formatted = f"{value:.8f}".rstrip("0").rstrip(".")
    return "0" if formatted in ("", "-0") else formatted


def set_slider_value(
    root: Page | Locator,
    spec: LocatorSpec,
    target_value: float,
    timeout_ms: int = 8_000,
) -> float:
    """Set either a native <input type='range'> or custom ARIA role='slider' to target_value."""
    loc = require_visible(root, spec, timeout_ms=timeout_ms)
    loc.scroll_into_view_if_needed(timeout=timeout_ms)
    info: dict[str, Any] = loc.evaluate(
        """el => ({
            tag: el.tagName.toLowerCase(),
            type: (el.getAttribute('type') || '').toLowerCase(),
            min: el.min !== undefined && el.min !== '' ? Number(el.min) : (
                el.getAttribute('aria-valuemin') !== null ? Number(el.getAttribute('aria-valuemin')) : null
            ),
            max: el.max !== undefined && el.max !== '' ? Number(el.max) : (
                el.getAttribute('aria-valuemax') !== null ? Number(el.getAttribute('aria-valuemax')) : null
            ),
            step: el.step && el.step !== 'any' ? Number(el.step) : (
                el.getAttribute('step') && el.getAttribute('step') !== 'any'
                    ? Number(el.getAttribute('step'))
                    : (el.getAttribute('data-step') ? Number(el.getAttribute('data-step')) : null)
            ),
            val: el.value !== undefined && el.value !== '' ? Number(el.value) : (
                el.getAttribute('aria-valuenow') !== null ? Number(el.getAttribute('aria-valuenow')) : 0
            ),
        })"""
    )

    clamped = float(target_value)
    if info["min"] is not None and math.isfinite(info["min"]):
        clamped = max(float(info["min"]), clamped)
    if info["max"] is not None and math.isfinite(info["max"]):
        clamped = min(float(info["max"]), clamped)

    step = info.get("step")
    if step is not None and math.isfinite(step) and step > 0:
        base = float(info["min"]) if info["min"] is not None else 0.0
        steps = round((clamped - base) / step)
        clamped = base + steps * step
        if info["max"] is not None:
            clamped = min(float(info["max"]), clamped)

    if info["tag"] == "input" and info["type"] == "range":
        formatted = _format_slider_number(clamped)
        loc.fill(formatted, timeout=timeout_ms)
        actual_raw = loc.input_value(timeout=timeout_ms)
        actual = float(actual_raw)
        if not math.isfinite(actual):
            raise AssertionError(
                f"Slider '{spec.name}' produced non-finite value '{actual_raw}'."
            )
        return actual

    # Custom ARIA role="slider" adjustment via keyboard navigation
    page = _get_page(root)
    loc.focus(timeout=timeout_ms)
    current = float(info["val"])
    vmin = float(info["min"]) if (info["min"] is not None and math.isfinite(info["min"])) else None
    vmax = float(info["max"]) if (info["max"] is not None and math.isfinite(info["max"])) else None
    unit = float(step) if (step is not None and math.isfinite(step) and step > 0) else None
    tol = max(unit * 0.6, 1e-6) if unit is not None else 0.5

    def _read_aria_now() -> float:
        raw = loc.get_attribute("aria-valuenow", timeout=timeout_ms)
        if raw is None:
            raise AssertionError(
                f"Custom ARIA slider '{spec.name}' missing 'aria-valuenow' during adjustment."
            )
        val = float(raw)
        if not math.isfinite(val):
            raise AssertionError(
                f"Custom ARIA slider '{spec.name}' produced non-finite aria-valuenow '{raw}'."
            )
        return val

    # 1. Fast boundary shortcuts (Home / End) when targeting exact min / max
    if vmin is not None and abs(clamped - vmin) <= tol and abs(current - clamped) > tol:
        page.keyboard.press("Home")
        current = _read_aria_now()
    elif vmax is not None and abs(clamped - vmax) <= tol and abs(current - clamped) > tol:
        page.keyboard.press("End")
        current = _read_aria_now()

    # 2. Compute dynamic max_steps from slider span
    if vmin is not None and vmax is not None and vmax > vmin:
        est_unit = unit if unit is not None else 1.0
        max_steps = max(250, min(2_000, int(math.ceil((vmax - vmin) / est_unit)) + 20))
    else:
        max_steps = 500

    # 3. Probe PageUp/PageDown once when far from target, then fine-step with ArrowRight/ArrowLeft
    supports_page: bool | None = None
    page_delta: float = 0.0
    steps_taken = 0

    for _ in range(max_steps):
        if abs(current - clamped) <= tol:
            break

        going_up = current < clamped
        dist = abs(clamped - current)

        if supports_page is None and dist > (unit or 1.0) * 5:
            key = "PageUp" if going_up else "PageDown"
            page.keyboard.press(key)
            steps_taken += 1
            nxt = _read_aria_now()
            delta = abs(nxt - current)
            moved_right_dir = (nxt > current) if going_up else (nxt < current)
            if delta > 0 and moved_right_dir:
                supports_page = True
                page_delta = delta
                current = nxt
                continue
            supports_page = False
            if nxt != current:
                current = nxt
                continue

        if supports_page and page_delta > 0 and dist >= page_delta:
            key = "PageUp" if going_up else "PageDown"
            used_page = True
        else:
            key = "ArrowRight" if going_up else "ArrowLeft"
            used_page = False

        page.keyboard.press(key)
        steps_taken += 1
        nxt = _read_aria_now()

        if nxt == current:
            if used_page:
                supports_page = False
                continue
            break

        if not used_page and unit is None:
            observed_step = abs(nxt - current)
            if observed_step > 0:
                tol = max(tol, observed_step * 0.6)

        crossed = (going_up and nxt > clamped) or (not going_up and nxt < clamped)
        prev = current
        current = nxt
        if crossed and not used_page:
            if abs(prev - clamped) < abs(current - clamped):
                page.keyboard.press("ArrowLeft" if going_up else "ArrowRight")
                steps_taken += 1
                current = _read_aria_now()
            break

    if abs(current - clamped) > tol:
        raise AssertionError(
            f"Custom ARIA slider '{spec.name}' failed to converge to {clamped} "
            f"(target={target_value}, reached={current}, tol={tol:.4g}, steps={steps_taken})."
        )
    return current


def read_number(
    source: Locator | str,
    pattern: str = r"([+-]?\d+(?:\.\d+)?)",
    label: str = "metric",
) -> float:
    """Parse a finite float from a Locator's inner_text or raw string; fail loudly if absent."""
    text = source if isinstance(source, str) else source.inner_text()
    match = re.search(pattern, text, re.I)
    if not match:
        snippet = text.strip().replace("\n", " ")[:200]
        raise AssertionError(
            f"Could not extract numeric '{label}' using pattern /{pattern}/ from: '{snippet}'"
        )
    group_val = match.group(1) if match.lastindex else match.group(0)
    val = float(group_val)
    if not math.isfinite(val):
        raise AssertionError(f"Extracted non-finite value '{group_val}' for '{label}'.")
    return val


def read_all_numbers(
    source: Locator | str,
    pattern: str = r"([+-]?\d+(?:\.\d+)?)",
) -> list[float]:
    """Extract all finite floats matching pattern from a Locator or raw string."""
    text = source if isinstance(source, str) else source.inner_text()
    values: list[float] = []
    for match in re.finditer(pattern, text, re.I):
        token = match.group(1) if match.lastindex else match.group(0)
        val = float(token)
        if math.isfinite(val):
            values.append(val)
    return values
