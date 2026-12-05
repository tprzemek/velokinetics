"""Vite preview server lifecycle management with process-group cleanup."""

from __future__ import annotations

import os
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from types import TracebackType
from typing import IO


class PreflightError(RuntimeError):
    """Raised when preflight or server startup fails (maps to exit code 2)."""


def find_free_port(host: str = "127.0.0.1") -> int:
    """Bind to an ephemeral port on host and return the free port number."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def normalize_base_url(url: str) -> str:
    """Normalize a base URL so it always ends with a single trailing slash."""
    cleaned = url.strip()
    if not cleaned:
        raise PreflightError("Empty --base-url provided.")
    if not cleaned.startswith(("http://", "https://")):
        raise PreflightError(
            f"Invalid --base-url '{url}': must start with http:// or https://."
        )
    return cleaned.rstrip("/") + "/"


def verify_dist_ready(repo_root: Path) -> Path:
    """Ensure the built production bundle (dist/index.html) exists before booting."""
    dist_index = repo_root / "dist" / "index.html"
    if not dist_index.is_file():
        raise PreflightError(
            f"Built production bundle not found at '{dist_index}'. "
            "Run 'npm run build' first or pass --base-url <url>."
        )
    return dist_index


class VitePreviewServer:
    """Manages an isolated `npx vite preview` process group on a free local port."""

    def __init__(
        self,
        repo_root: Path,
        host: str = "127.0.0.1",
        startup_timeout_s: float = 15.0,
    ) -> None:
        self.repo_root = repo_root.resolve()
        self.host = host
        self.startup_timeout_s = startup_timeout_s
        self.port: int | None = None
        self.url: str = ""
        self._proc: subprocess.Popen[bytes] | None = None
        self._log_file: IO[bytes] | None = None

    def _read_logs(self) -> str:
        if self._log_file is None:
            return ""
        try:
            self._log_file.flush()
            self._log_file.seek(0)
            return self._log_file.read().decode("utf-8", errors="replace").strip()
        except Exception:
            return ""

    def start(self) -> str:
        """Verify dist/, spawn vite preview in a new POSIX session, and wait until HTTP 200."""
        verify_dist_ready(self.repo_root)
        self.port = find_free_port(self.host)
        self.url = f"http://{self.host}:{self.port}/"
        self._log_file = tempfile.TemporaryFile(mode="w+b")

        cmd = [
            "npx",
            "vite",
            "preview",
            "--port",
            str(self.port),
            "--host",
            self.host,
            "--strictPort",
        ]
        try:
            self._proc = subprocess.Popen(
                cmd,
                cwd=str(self.repo_root),
                stdout=self._log_file,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        except OSError as exc:
            self.stop()
            raise PreflightError(f"Failed to spawn '{' '.join(cmd)}': {exc}") from exc

        deadline = time.monotonic() + self.startup_timeout_s
        last_error = ""
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                logs = self._read_logs()
                code = self._proc.returncode
                self.stop()
                raise PreflightError(
                    f"vite preview exited prematurely with code {code}.\n"
                    f"Command: {' '.join(cmd)}\n"
                    f"Output:\n{logs or '(no output)'}"
                )
            try:
                with urllib.request.urlopen(self.url, timeout=1.0) as resp:
                    if 200 <= resp.status < 400:
                        return self.url
                    last_error = f"HTTP {resp.status}"
            except (urllib.error.URLError, OSError, TimeoutError) as exc:
                last_error = str(exc)
            time.sleep(0.1)

        logs = self._read_logs()
        self.stop()
        raise PreflightError(
            f"Timed out after {self.startup_timeout_s:.1f}s waiting for {self.url} "
            f"(last error: {last_error}).\nOutput:\n{logs or '(no output)'}"
        )

    def stop(self) -> None:
        """Terminate the entire process group (SIGTERM -> SIGKILL) and close temp logs."""
        proc = self._proc
        self._proc = None
        if proc is not None:
            try:
                pgid = os.getpgid(proc.pid)
            except ProcessLookupError:
                pgid = None

            if pgid is not None and proc.poll() is None:
                try:
                    os.killpg(pgid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    proc.wait(timeout=5.0)
                except subprocess.TimeoutExpired:
                    try:
                        os.killpg(pgid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    try:
                        proc.wait(timeout=2.0)
                    except subprocess.TimeoutExpired:
                        pass
            elif proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5.0)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=2.0)

        log_file = self._log_file
        self._log_file = None
        if log_file is not None:
            try:
                log_file.close()
            except Exception:
                pass

    def __enter__(self) -> VitePreviewServer:
        self.start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_val: BaseException | None,
        exc_tb: TracebackType | None,
    ) -> None:
        self.stop()
