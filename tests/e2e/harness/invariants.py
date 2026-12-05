"""Per-test global invariant monitoring (console, pageerror, HTTP, img, overflow, NaN, PWA)."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import ConsoleMessage, Page, Request, Response

from tests.e2e.harness.config import ALLOWED_EXTERNAL_OFFLINE_HOSTS

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
NAN_TEXT_RE = re.compile(
    r"\bNaN\b"
    r"|(?:(?<!\w)-)?\bInfinity\b"
    r"|\bundefined(?:\s*(?:°|%|m²|m2|m/s|km/h|/\s*100|(?:W|mm|cm|kg|rpm)\b)|\s+s\b)"
)
VALID_PWA_DISPLAY = frozenset({"standalone", "fullscreen", "minimal-ui"})


@dataclass
class InvariantViolation:
    """Structured record of a single invariant failure."""

    category: str
    message: str
    details: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "category": self.category,
            "message": self.message,
            "details": self.details,
        }


@dataclass
class ExternalWarning:
    """Record of an allowlisted third-party offline/network warning."""

    kind: str
    host: str
    url: str
    message: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "host": self.host,
            "url": self.url,
            "message": self.message,
        }


def _origin_of(url: str) -> tuple[str, str]:
    parsed = urlsplit(url)
    return (parsed.scheme.lower(), parsed.netloc.lower())


def _host_of(url: str) -> str:
    return (urlsplit(url).hostname or "").lower()


class InvariantMonitor:
    """Attaches to a Playwright Page and enforces VeloKinetics global invariants."""

    def __init__(
        self,
        page: Page,
        base_url: str,
        allowed_external_hosts: frozenset[str] = ALLOWED_EXTERNAL_OFFLINE_HOSTS,
    ) -> None:
        self.page = page
        self.base_url = base_url
        self.app_origin = _origin_of(base_url)
        self.allowed_external_hosts = frozenset(h.lower() for h in allowed_external_hosts)
        self.violations: list[InvariantViolation] = []
        self.external_warnings: list[ExternalWarning] = []
        self._detached: bool = False
        self._seen_external_failures: set[str] = set()

        self.page.on("console", self._on_console)
        self.page.on("pageerror", self._on_pageerror)
        self.page.on("response", self._on_response)
        self.page.on("requestfailed", self._on_requestfailed)

    def detach(self) -> None:
        """Mark monitor detached so page-close aborts are not falsely reported."""
        self._detached = True
        try:
            self.page.remove_listener("console", self._on_console)
            self.page.remove_listener("pageerror", self._on_pageerror)
            self.page.remove_listener("response", self._on_response)
            self.page.remove_listener("requestfailed", self._on_requestfailed)
        except Exception:
            pass

    def _on_console(self, msg: ConsoleMessage) -> None:
        if self._detached or msg.type != "error":
            return
        text = msg.text or ""
        loc = msg.location or {}
        loc_url = str(loc.get("url") or "")
        loc_host = _host_of(loc_url)

        is_resource_err = text.startswith("Failed to load resource")
        if is_resource_err and loc_host in self.allowed_external_hosts:
            self.external_warnings.append(
                ExternalWarning(
                    kind="console_external_offline",
                    host=loc_host,
                    url=loc_url,
                    message=text,
                )
            )
            return

        if is_resource_err and not loc_host:
            text_lower = text.lower()
            matched_host = next(
                (
                    h
                    for h in self.allowed_external_hosts
                    if h in text_lower and h in self._seen_external_failures
                ),
                None,
            )
            if matched_host is not None:
                self.external_warnings.append(
                    ExternalWarning(
                        kind="console_external_offline",
                        host=matched_host,
                        url=loc_url,
                        message=text,
                    )
                )
                return

        self.violations.append(
            InvariantViolation(
                category="console_error",
                message=f"console.error: {text}",
                details={
                    "text": text,
                    "location_url": loc_url,
                    "line": loc.get("lineNumber"),
                    "column": loc.get("columnNumber"),
                },
            )
        )

    def _on_pageerror(self, exc: Any) -> None:
        if self._detached:
            return
        self.violations.append(
            InvariantViolation(
                category="pageerror",
                message=f"Uncaught pageerror: {exc}",
                details={"error": str(exc)},
            )
        )

    def _on_response(self, resp: Response) -> None:
        if self._detached:
            return
        if resp.status < 400:
            return
        url = resp.url
        origin = _origin_of(url)
        req = resp.request
        if origin == self.app_origin:
            self.violations.append(
                InvariantViolation(
                    category="same_origin_http_error",
                    message=(
                        f"Same-origin HTTP {resp.status} for {req.method} {url} "
                        f"(resource_type={req.resource_type})"
                    ),
                    details={
                        "status": resp.status,
                        "method": req.method,
                        "url": url,
                        "resource_type": req.resource_type,
                    },
                )
            )
        else:
            host = _host_of(url)
            self._seen_external_failures.add(host)
            self.external_warnings.append(
                ExternalWarning(
                    kind="external_http_error",
                    host=host,
                    url=url,
                    message=f"HTTP {resp.status} ({req.resource_type})",
                )
            )

    def _on_requestfailed(self, req: Request) -> None:
        if self._detached:
            return
        url = req.url
        origin = _origin_of(url)
        failure_text = str(req.failure or "requestfailed")
        if origin == self.app_origin:
            if req.resource_type == "media" and "ERR_ABORTED" in failure_text:
                return
            self.violations.append(
                InvariantViolation(
                    category="same_origin_request_failed",
                    message=(
                        f"Same-origin request failed: {req.method} {url} "
                        f"({req.resource_type}): {failure_text}"
                    ),
                    details={
                        "method": req.method,
                        "url": url,
                        "resource_type": req.resource_type,
                        "failure": failure_text,
                    },
                )
            )
        else:
            host = _host_of(url)
            self._seen_external_failures.add(host)
            self.external_warnings.append(
                ExternalWarning(
                    kind="external_request_failed",
                    host=host,
                    url=url,
                    message=f"{req.resource_type}: {failure_text}",
                )
            )

    def check_broken_images(self, wait_ms: int = 1500) -> list[InvariantViolation]:
        """Check every DOM <img> with src/srcset for naturalWidth === 0."""
        try:
            self.page.wait_for_function(
                """() => {
                    const imgs = Array.from(document.querySelectorAll('img'));
                    return imgs.every(img => {
                        const hasSrc = Boolean(
                            (img.getAttribute('src') || '').trim() ||
                            (img.getAttribute('srcset') || '').trim()
                        );
                        if (!hasSrc) return true;
                        const visible = (
                            img.offsetWidth > 0 ||
                            img.offsetHeight > 0 ||
                            img.getClientRects().length > 0
                        );
                        if (!visible) return true;
                        return img.complete;
                    });
                }""",
                timeout=wait_ms,
            )
        except Exception:
            pass

        broken = self.page.evaluate(
            """() => {
                const results = [];
                for (const img of document.querySelectorAll('img')) {
                    const rawSrc = (img.getAttribute('src') || '').trim();
                    const rawSrcset = (img.getAttribute('srcset') || '').trim();
                    if (!rawSrc && !rawSrcset) continue;
                    const visible = (
                        img.offsetWidth > 0 ||
                        img.offsetHeight > 0 ||
                        img.getClientRects().length > 0
                    );
                    if ((img.complete && img.naturalWidth === 0) || (visible && img.naturalWidth === 0)) {
                        results.push({
                            src: img.currentSrc || rawSrc || rawSrcset,
                            alt: img.alt || '',
                            complete: img.complete,
                            naturalWidth: img.naturalWidth,
                            visible,
                        });
                    }
                }
                return results;
            }"""
        )

        found: list[InvariantViolation] = []
        for item in broken:
            found.append(
                InvariantViolation(
                    category="broken_image",
                    message=(
                        f"Broken <img> detected (naturalWidth=0): "
                        f"src='{item['src']}', alt='{item['alt']}'"
                    ),
                    details=item,
                )
            )
        return found

    def check_horizontal_overflow(
        self,
        tolerance_px: int = 2,
    ) -> list[InvariantViolation]:
        """Verify document scrollWidth <= clientWidth + tolerance_px with offender info."""
        report = self.page.evaluate(
            """(tol) => {
                const docEl = document.documentElement;
                const body = document.body;
                const clientW = docEl ? docEl.clientWidth : window.innerWidth;
                const scrollW = docEl ? docEl.scrollWidth : 0;
                const bodyScrollW = body ? body.scrollWidth : 0;
                const innerW = window.innerWidth;
                const overflow = (scrollW > clientW + tol) || (bodyScrollW > innerW + tol);
                const offenders = [];
                if (overflow) {
                    const all = document.querySelectorAll('*');
                    for (const el of all) {
                        if (offenders.length >= 5) break;
                        const rect = el.getBoundingClientRect();
                        if (rect.width > 0 && rect.height > 0 && rect.right > clientW + tol) {
                            offenders.push({
                                tag: el.tagName.toLowerCase(),
                                id: el.id || '',
                                className: typeof el.className === 'string'
                                    ? el.className.slice(0, 120)
                                    : '',
                                right: Math.round(rect.right * 10) / 10,
                                width: Math.round(rect.width * 10) / 10,
                            });
                        }
                    }
                }
                return { clientW, scrollW, bodyScrollW, innerW, overflow, offenders };
            }""",
            tolerance_px,
        )
        if not report["overflow"]:
            return []
        return [
            InvariantViolation(
                category="horizontal_overflow",
                message=(
                    f"Horizontal overflow detected: scrollWidth={report['scrollW']}px "
                    f"(body={report['bodyScrollW']}px) > clientWidth={report['clientW']}px "
                    f"+ {tolerance_px}px; offenders={report['offenders']}"
                ),
                details=report,
            )
        ]

    def check_no_nan_or_infinity(self) -> list[InvariantViolation]:
        """Scan visible DOM text and SVG geometry attributes for NaN/Infinity leakage."""
        result = self.page.evaluate(
            """() => {
                const text = document.body ? (document.body.innerText || '') : '';
                const svgBad = [];
                const attrs = [
                    'd', 'points', 'x', 'y', 'cx', 'cy', 'r',
                    'width', 'height', 'x1', 'y1', 'x2', 'y2', 'transform'
                ];
                const els = document.querySelectorAll(
                    'svg path, svg polyline, svg polygon, svg rect, svg circle, svg ellipse, svg line'
                );
                for (const el of els) {
                    if (svgBad.length >= 5) break;
                    for (const a of attrs) {
                        const val = el.getAttribute(a);
                        if (val && /(?:\\bNaN\\b|\\bInfinity\\b|-Infinity)/i.test(val)) {
                            svgBad.push({
                                tag: el.tagName.toLowerCase(),
                                attr: a,
                                value: val.slice(0, 120),
                            });
                            break;
                        }
                    }
                }
                return { text, svgBad };
            }"""
        )

        found: list[InvariantViolation] = []
        text = str(result.get("text") or "")
        match = NAN_TEXT_RE.search(text)
        if match:
            start = max(0, match.start() - 40)
            end = min(len(text), match.end() + 40)
            snippet = text[start:end].replace("\n", " ")
            found.append(
                InvariantViolation(
                    category="nan_or_infinity",
                    message=f"Visible DOM contains '{match.group(0)}' near: '{snippet}'",
                    details={"token": match.group(0), "snippet": snippet},
                )
            )
        for bad in result.get("svgBad") or []:
            found.append(
                InvariantViolation(
                    category="nan_or_infinity",
                    message=(
                        f"SVG <{bad['tag']}> attribute '{bad['attr']}' contains "
                        f"NaN/Infinity: '{bad['value']}'"
                    ),
                    details=bad,
                )
            )
        return found

    def check_pwa_manifest_valid(
        self,
        require_orientation_any: bool = True,
        require_maskable: bool = False,
    ) -> list[InvariantViolation]:
        """Verify manifest.webmanifest schema, PNG icons, and relative ./ index.html assets."""
        violations: list[InvariantViolation] = []

        dom_info = self.page.evaluate(
            """() => {
                const manifestEl = document.querySelector('link[rel="manifest"]');
                const scripts = Array.from(document.querySelectorAll('script[src]')).map(
                    el => el.getAttribute('src') || ''
                );
                const stylesheets = Array.from(
                    document.querySelectorAll('link[rel="stylesheet"][href]')
                ).map(el => el.getAttribute('href') || '');
                const icons = Array.from(
                    document.querySelectorAll('link[rel="icon"][href], link[rel="shortcut icon"][href]')
                ).map(el => el.getAttribute('href') || '');
                const appleIcons = Array.from(
                    document.querySelectorAll('link[rel="apple-touch-icon"][href]')
                ).map(el => el.getAttribute('href') || '');
                return {
                    manifestHref: manifestEl ? (manifestEl.getAttribute('href') || '') : null,
                    scripts,
                    stylesheets,
                    icons,
                    appleIcons,
                    pageUrl: window.location.href,
                };
            }"""
        )

        page_url = str(dom_info["pageUrl"] or self.page.url)

        # Audit relative paths in index.html (base: './' discipline)
        for kind, urls in (
            ("script[src]", dom_info["scripts"]),
            ("link[rel=stylesheet]", dom_info["stylesheets"]),
            ("link[rel=icon]", dom_info["icons"]),
            ("link[rel=apple-touch-icon]", dom_info["appleIcons"]),
        ):
            for raw_ref in urls:
                if raw_ref.startswith("/") and not raw_ref.startswith("//"):
                    violations.append(
                        InvariantViolation(
                            category="pwa_manifest",
                            message=(
                                f"Root-absolute asset path '{raw_ref}' in {kind} "
                                "violates Vite base: './' subpath deployment."
                            ),
                            details={"element": kind, "raw_ref": raw_ref},
                        )
                    )

        # Verify favicon & apple-touch-icon resolve HTTP 200
        for kind, urls in (
            ("icon", dom_info["icons"]),
            ("apple-touch-icon", dom_info["appleIcons"]),
        ):
            for raw_ref in urls:
                if not raw_ref or raw_ref.startswith("data:"):
                    continue
                resolved = urljoin(page_url, raw_ref)
                try:
                    resp = self.page.request.get(resolved)
                    body = resp.body()
                    ctype = (resp.headers.get("content-type") or "").lower()
                    if resp.status != 200 or len(body) == 0:
                        violations.append(
                            InvariantViolation(
                                category="pwa_manifest",
                                message=(
                                    f"HTML {kind} '{raw_ref}' failed to load "
                                    f"(HTTP {resp.status})."
                                ),
                                details={"kind": kind, "url": resolved, "status": resp.status},
                            )
                        )
                        continue
                    url_path = urlsplit(resolved).path.lower()
                    is_png = ctype.startswith("image/png") or url_path.endswith(".png")
                    if is_png and not body.startswith(PNG_MAGIC):
                        violations.append(
                            InvariantViolation(
                                category="pwa_manifest",
                                message=(
                                    f"HTML {kind} '{raw_ref}' does not start with PNG magic bytes."
                                ),
                                details={
                                    "kind": kind,
                                    "url": resolved,
                                    "content_type": ctype,
                                    "header_hex": body[:8].hex(),
                                },
                            )
                        )
                except Exception as exc:
                    violations.append(
                        InvariantViolation(
                            category="pwa_manifest",
                            message=f"Failed fetching HTML {kind} '{resolved}': {exc}",
                            details={"kind": kind, "url": resolved},
                        )
                    )

        manifest_href = dom_info["manifestHref"]
        if not manifest_href:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message="Missing <link rel='manifest'> element or empty href.",
                )
            )
            return violations

        if manifest_href.startswith("/"):
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=(
                        f"<link rel='manifest' href='{manifest_href}'> must be relative "
                        "(e.g. './manifest.webmanifest'), not root-absolute."
                    ),
                    details={"href": manifest_href},
                )
            )

        manifest_url = urljoin(page_url, manifest_href)
        try:
            resp = self.page.request.get(manifest_url)
        except Exception as exc:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=f"Error fetching manifest '{manifest_url}': {exc}",
                    details={"manifest_url": manifest_url},
                )
            )
            return violations

        if resp.status != 200:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=f"Manifest '{manifest_url}' returned HTTP {resp.status} (expected 200).",
                    details={"manifest_url": manifest_url, "status": resp.status},
                )
            )
            return violations

        try:
            manifest = json.loads(resp.text())
        except Exception as exc:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=f"Manifest '{manifest_url}' is not valid JSON: {exc}",
                    details={"manifest_url": manifest_url},
                )
            )
            return violations

        if not isinstance(manifest, dict):
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message="Manifest JSON root must be an object.",
                )
            )
            return violations

        for req_str in ("name", "short_name", "start_url", "theme_color", "background_color"):
            val = manifest.get(req_str)
            if not isinstance(val, str) or not val.strip():
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Manifest missing or empty required string field '{req_str}'.",
                        details={"field": req_str, "value": val},
                    )
                )

        start_url = manifest.get("start_url")
        if isinstance(start_url, str) and start_url.startswith("/"):
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=(
                        f"Manifest start_url '{start_url}' must be relative ('./'), "
                        "not root-absolute."
                    ),
                    details={"start_url": start_url},
                )
            )

        scope = manifest.get("scope")
        if scope is not None:
            if not isinstance(scope, str) or not scope.strip() or scope.startswith("/"):
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=(
                            f"Manifest scope '{scope}' must be a relative path ('./'), "
                            "not root-absolute."
                        ),
                        details={"scope": scope},
                    )
                )

        display = manifest.get("display")
        if display not in VALID_PWA_DISPLAY:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=(
                        f"Manifest display='{display}' must be one of "
                        f"{sorted(VALID_PWA_DISPLAY)}."
                    ),
                    details={"display": display},
                )
            )

        if require_orientation_any and manifest.get("orientation") != "any":
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message=(
                        f"Manifest orientation='{manifest.get('orientation')}' must be 'any' "
                        "to support both portrait and landscape gym-stand modes."
                    ),
                    details={"orientation": manifest.get("orientation")},
                )
            )

        icons = manifest.get("icons")
        if not isinstance(icons, list) or len(icons) == 0:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message="Manifest 'icons' must be a non-empty array.",
                )
            )
            return violations

        seen_sizes: set[str] = set()
        has_maskable = False
        for idx, icon in enumerate(icons):
            if not isinstance(icon, dict):
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Manifest icons[{idx}] must be an object.",
                    )
                )
                continue
            src = icon.get("src")
            sizes = icon.get("sizes")
            mime = icon.get("type")
            purpose = str(icon.get("purpose") or "")
            if "maskable" in purpose.lower():
                has_maskable = True

            if not isinstance(src, str) or not src.strip():
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Manifest icons[{idx}].src is missing or empty.",
                    )
                )
                continue
            if src.startswith("/") or src.startswith(("http://", "https://")):
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=(
                            f"Manifest icons[{idx}].src='{src}' must be relative "
                            "(not root-absolute or external)."
                        ),
                        details={"src": src},
                    )
                )
            if not isinstance(sizes, str) or not sizes.strip():
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Manifest icons[{idx}].sizes is missing or empty.",
                    )
                )
            else:
                for token in sizes.lower().split():
                    seen_sizes.add(token)

            if not isinstance(mime, str) or not mime.startswith("image/"):
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Manifest icons[{idx}].type='{mime}' must start with 'image/'.",
                    )
                )

            icon_url = urljoin(manifest_url, src)
            try:
                icon_resp = self.page.request.get(icon_url)
                body = icon_resp.body()
                ctype = (icon_resp.headers.get("content-type") or "").lower()
                if icon_resp.status != 200 or len(body) == 0:
                    violations.append(
                        InvariantViolation(
                            category="pwa_manifest",
                            message=(
                                f"Manifest icon '{src}' ({icon_url}) returned "
                                f"HTTP {icon_resp.status}, bytes={len(body)}."
                            ),
                            details={"src": src, "url": icon_url, "status": icon_resp.status},
                        )
                    )
                    continue
                if ctype and not ctype.startswith("image/"):
                    violations.append(
                        InvariantViolation(
                            category="pwa_manifest",
                            message=(
                                f"Manifest icon '{src}' returned non-image content-type '{ctype}'."
                            ),
                            details={"src": src, "content_type": ctype},
                        )
                    )
                if (mime == "image/png" or src.lower().endswith(".png")) and not body.startswith(
                    PNG_MAGIC
                ):
                    violations.append(
                        InvariantViolation(
                            category="pwa_manifest",
                            message=f"Manifest PNG icon '{src}' does not start with PNG magic bytes.",
                            details={"src": src, "header_hex": body[:8].hex()},
                        )
                    )
            except Exception as exc:
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=f"Failed to fetch manifest icon '{icon_url}': {exc}",
                        details={"src": src, "url": icon_url},
                    )
                )

        for required_size in ("192x192", "512x512"):
            if required_size not in seen_sizes:
                violations.append(
                    InvariantViolation(
                        category="pwa_manifest",
                        message=(
                            f"Manifest icons missing required size '{required_size}' "
                            f"(found: {sorted(seen_sizes)})."
                        ),
                        details={"required_size": required_size, "seen_sizes": sorted(seen_sizes)},
                    )
                )

        if require_maskable and not has_maskable:
            violations.append(
                InvariantViolation(
                    category="pwa_manifest",
                    message="Manifest icons missing a 'maskable' icon entry.",
                )
            )

        return violations

    def evaluate_all(
        self,
        *,
        check_pwa: bool = False,
        check_nan: bool = True,
        check_overflow: bool = True,
        check_images: bool = True,
        overflow_tolerance_px: int = 2,
    ) -> list[InvariantViolation]:
        """Run all requested DOM/PWA checks and return combined violation list."""
        all_violations = list(self.violations)
        if check_images:
            all_violations.extend(self.check_broken_images())
        if check_overflow:
            all_violations.extend(
                self.check_horizontal_overflow(tolerance_px=overflow_tolerance_px)
            )
        if check_nan:
            all_violations.extend(self.check_no_nan_or_infinity())
        if check_pwa:
            all_violations.extend(self.check_pwa_manifest_valid())
        return all_violations

    def assert_clean(
        self,
        *,
        check_pwa: bool = False,
        check_nan: bool = True,
        check_overflow: bool = True,
        check_images: bool = True,
    ) -> None:
        """Raise AssertionError if any invariant violations exist."""
        found = self.evaluate_all(
            check_pwa=check_pwa,
            check_nan=check_nan,
            check_overflow=check_overflow,
            check_images=check_images,
        )
        if found:
            lines = [f"- [{v.category}] {v.message}" for v in found]
            raise AssertionError(
                f"{len(found)} invariant violation(s) detected:\n" + "\n".join(lines)
            )


def assert_no_nan_or_infinity(page: Page) -> None:
    """Standalone helper: fail immediately if visible DOM text or SVG contains NaN/Infinity."""
    monitor = InvariantMonitor(page, page.url or "http://127.0.0.1/")
    try:
        violations = monitor.check_no_nan_or_infinity()
    finally:
        monitor.detach()
    if violations:
        raise AssertionError("\n".join(v.message for v in violations))


def assert_pwa_manifest_valid(
    page: Page,
    *,
    require_orientation_any: bool = True,
    require_maskable: bool = False,
) -> None:
    """Standalone helper: validate PWA manifest, PNG icons, and relative ./ assets."""
    monitor = InvariantMonitor(page, page.url or "http://127.0.0.1/")
    try:
        violations = monitor.check_pwa_manifest_valid(
            require_orientation_any=require_orientation_any,
            require_maskable=require_maskable,
        )
    finally:
        monitor.detach()
    if violations:
        raise AssertionError(
            "PWA manifest validation failed:\n"
            + "\n".join(f"- {v.message}" for v in violations)
        )
