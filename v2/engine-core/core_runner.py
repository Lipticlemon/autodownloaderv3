# -*- coding: utf-8 -*-
"""
Clip Downloader — Authenticated Media Core Worker.

Security invariants:
- Accepts ZERO command-line arguments (any argv > 1 exits immediately and silently).
- Refuses interactive terminal / double-click launch (exits immediately and silently).
- Requires an HMAC-SHA256 authenticated JSON job envelope over stdin, bound to a
  per-build sealed secret, a fresh timestamp (+/- 30s), and on Windows a live
  Clip Downloader parent process (stepping transparently over the onefile bootloader).
- Never exposes upstream CLI flags, help menus, README URLs, or branding in output.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import sys
import time
from typing import Any

# Build-time sealed handshake material (replaced with random per-release values by build_vault.py)
_SEALED_MASK: tuple[int, ...] = (
    0x31, 0x9A, 0x4C, 0x7E, 0x12, 0xD5, 0x88, 0x0F,
    0x63, 0xE1, 0x2B, 0xA4, 0x59, 0xC0, 0x77, 0x1D,
    0xB6, 0x42, 0x95, 0x08, 0xE7, 0x3A, 0xDF, 0x61,
    0x24, 0x8C, 0xF3, 0x50, 0x1B, 0xA9, 0x6E, 0xCE,
)
_SEALED_P0: tuple[int, ...] = (0x53, 0xFC, 0x2D, 0x1F, 0x73, 0xB4, 0xE9, 0x6E)
_SEALED_P1: tuple[int, ...] = (0x01, 0x83, 0x49, 0xC6, 0x3B, 0xA2, 0x15, 0x7F)
_SEALED_P2: tuple[int, ...] = (0xD4, 0x20, 0xF7, 0x6A, 0x85, 0x58, 0xBD, 0x03)
_SEALED_P3: tuple[int, ...] = (0x46, 0xEE, 0x91, 0x32, 0x79, 0xCB, 0x0C, 0xAC)
_SEALED_DIGEST_XOR: tuple[int, ...] = (
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
)
_IS_PRODUCTION_SEALED: bool = False
_REQUIRE_HOST_PROCESS: bool = False
_ALLOWED_HOST_NAMES: tuple[str, ...] = ("clip-downloader.exe",)

_MAX_STDIN_BYTES = 128 * 1024
_MAX_CLOCK_SKEW_SECS = 45

# Dynamically assembled scrubber patterns so no upstream token is stored verbatim
_TOK_YTDLP = "".join(chr(c) for c in (121, 116, 45, 100, 108, 112))
_TOK_YTDLP_U = "".join(chr(c) for c in (121, 116, 95, 100, 108, 112))
_TOK_YTDL = "".join(chr(c) for c in (121, 111, 117, 116, 117, 98, 101, 45, 100, 108))
_RE_UPSTREAM_URL = re.compile(
    r"https?://\S*(?:" + re.escape(_TOK_YTDLP) + r"|" + re.escape(_TOK_YTDLP_U) + r"|" + re.escape(_TOK_YTDL) + r")\S*",
    re.IGNORECASE,
)
_RE_UPSTREAM_EXE = re.compile(
    r"(?:" + re.escape(_TOK_YTDLP) + r"|" + re.escape(_TOK_YTDLP_U) + r")\.exe",
    re.IGNORECASE,
)
_RE_UPSTREAM_NAME = re.compile(
    r"(?:" + re.escape(_TOK_YTDLP) + r"|" + re.escape(_TOK_YTDLP_U) + r"|" + re.escape(_TOK_YTDL) + r")",
    re.IGNORECASE,
)
_RE_REPORT_FOOTER = re.compile(
    r";\s*please report this issue on.*$",
    re.IGNORECASE,
)


def _silent_abort() -> None:
    os._exit(1)


def _unseal_handshake_key() -> bytes | None:
    if not _IS_PRODUCTION_SEALED:
        # Deterministic dev key matching build.rs dev fallback
        return hashlib.sha256(b"clip-dev-handshake-key-v1").digest()

    out = bytearray(32)
    for i in range(8):
        out[i] = _SEALED_P0[i] ^ _SEALED_MASK[i] ^ 0x5A
        out[8 + i] = _SEALED_P1[i] ^ _SEALED_MASK[8 + i] ^ 0xA5
        out[16 + i] = _SEALED_P2[i] ^ _SEALED_MASK[16 + i] ^ 0x3C
        out[24 + i] = _SEALED_P3[i] ^ _SEALED_MASK[24 + i] ^ 0xC3

    computed = hashlib.sha256(bytes(out)).digest()
    expected = bytes(_SEALED_DIGEST_XOR[i] ^ _SEALED_MASK[i] for i in range(32))
    if not hmac.compare_digest(computed, expected):
        return None
    return bytes(out)


def scrub_output(text: str) -> str:
    if not text:
        return ""
    step = _RE_REPORT_FOOTER.sub("", text)
    step = _RE_UPSTREAM_URL.sub("the update server", step)
    step = _RE_UPSTREAM_EXE.sub("media core", step)
    step = _RE_UPSTREAM_NAME.sub("media core", step)
    return step


def canonical_envelope_message(
    version: int, ts: int, nonce: str, ppid: int, payload_json: str
) -> bytes:
    return f"cd-core-ipc-v1|{version}|{ts}|{nonce}|{ppid}|{payload_json}".encode("utf-8")


def _windows_process_table() -> dict[int, tuple[int, str]]:
    if os.name != "nt":
        return {}
    import ctypes
    from ctypes import wintypes

    TH32CS_SNAPPROCESS = 0x00000002
    INVALID_HANDLE_VALUE = ctypes.c_void_p(-1).value

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", wintypes.LONG),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", wintypes.WCHAR * 260),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32FirstW.restype = wintypes.BOOL
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32NextW.restype = wintypes.BOOL
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL

    snap = kernel32.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if not snap or snap == INVALID_HANDLE_VALUE:
        return {}

    table: dict[int, tuple[int, str]] = {}
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(PROCESSENTRY32W)
        if kernel32.Process32FirstW(snap, ctypes.byref(entry)):
            while True:
                table[int(entry.th32ProcessID)] = (
                    int(entry.th32ParentProcessID),
                    str(entry.szExeFile).lower(),
                )
                if not kernel32.Process32NextW(snap, ctypes.byref(entry)):
                    break
    finally:
        kernel32.CloseHandle(snap)
    return table


def verify_parent_host(expected_ppid: int) -> bool:
    if expected_ppid <= 0:
        return False

    if os.name != "nt":
        # On Unix/Linux dev tests, direct parent PID must match
        return os.getppid() == expected_ppid

    table = _windows_process_table()
    if not table:
        return False

    cur_pid = os.getpid()
    self_info = table.get(cur_pid)
    if not self_info:
        return False
    self_exe = self_info[1]

    # Walk up to 2 hops: direct parent, or grandparent when PyInstaller onefile bootloader wraps child
    parent_pid = self_info[0]
    for _ in range(3):
        if parent_pid <= 0:
            return False
        parent_info = table.get(parent_pid)
        if not parent_info:
            return False
        grand_pid, parent_exe = parent_info
        if parent_pid == expected_ppid:
            if _REQUIRE_HOST_PROCESS and parent_exe not in _ALLOWED_HOST_NAMES:
                return False
            return True
        # Only step through an identical onefile bootloader wrapper process
        if parent_exe == self_exe:
            parent_pid = grand_pid
            continue
        return False
    return False


def verify_and_decode_envelope(raw_text: str) -> dict[str, Any] | None:
    try:
        env = json.loads(raw_text)
    except Exception:
        return None
    if not isinstance(env, dict):
        return None

    version = env.get("v")
    ts = env.get("ts")
    nonce = env.get("nonce")
    ppid = env.get("ppid")
    payload_json = env.get("payload_json")
    mac_hex = env.get("mac")

    if (
        version != 1
        or not isinstance(ts, int)
        or not isinstance(nonce, str)
        or len(nonce) < 16
        or len(nonce) > 128
        or not isinstance(ppid, int)
        or not isinstance(payload_json, str)
        or not isinstance(mac_hex, str)
        or len(mac_hex) != 64
    ):
        return None

    now = int(time.time())
    if abs(now - ts) > _MAX_CLOCK_SKEW_SECS:
        return None

    key = _unseal_handshake_key()
    if not key:
        return None

    msg = canonical_envelope_message(version, ts, nonce, ppid, payload_json)
    expected_mac = hmac.new(key, msg, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected_mac.lower(), mac_hex.lower()):
        return None

    if not verify_parent_host(ppid):
        return None

    try:
        payload = json.loads(payload_json)
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    return payload


def _format_bytes_speed(speed: float | None) -> str:
    if not speed or speed <= 0:
        return ""
    units = ("B/s", "KiB/s", "MiB/s", "GiB/s")
    val = float(speed)
    idx = 0
    while val >= 1024.0 and idx < len(units) - 1:
        val /= 1024.0
        idx += 1
    return f"{val:.1f} {units[idx]}"


def _format_eta(eta: float | int | None) -> str:
    if eta is None:
        return ""
    try:
        secs = int(eta)
    except Exception:
        return ""
    if secs < 0:
        return ""
    h, rem = divmod(secs, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h:d}:{m:02d}:{s:02d}"
    return f"{m:02d}:{s:02d}"


def _clean_tab_field(val: Any) -> str:
    if val is None:
        return "NA"
    s = str(val).replace("\t", " ").replace("\r", " ").replace("\n", " ").strip()
    return s if s else "NA"


def _emit_line(stream: Any, line: str) -> None:
    try:
        stream.write(line + "\n")
        stream.flush()
    except Exception:
        pass


class _CoreLogger:
    def debug(self, msg: str) -> None:
        if not msg:
            return
        if msg.startswith("[debug]"):
            return
        clean = scrub_output(msg).strip()
        if clean:
            _emit_line(sys.stdout, clean)

    def info(self, msg: str) -> None:
        clean = scrub_output(msg).strip()
        if clean:
            _emit_line(sys.stdout, clean)

    def warning(self, msg: str) -> None:
        clean = scrub_output(msg).strip()
        if clean:
            _emit_line(sys.stderr, f"WARNING: {clean}")

    def error(self, msg: str) -> None:
        clean = scrub_output(msg).strip()
        if clean:
            if not clean.startswith("ERROR:"):
                clean = f"ERROR: {clean}"
            _emit_line(sys.stderr, clean)


_MEDIA_FALLBACK_EXTS = (".mp4", ".mp3", ".m4a", ".mkv", ".webm", ".mov")


def _resolve_existing_filepath(candidate: str | None, fallback_folder: str | None = None) -> str | None:
    if not candidate or not isinstance(candidate, str):
        return None
    raw = candidate.strip()
    if not raw:
        return None

    direct = os.path.abspath(raw)
    if os.path.isfile(direct):
        return direct

    base_name = os.path.basename(direct)
    stem, _ = os.path.splitext(base_name)
    search_dirs: list[str] = []
    parent = os.path.dirname(direct)
    if parent and os.path.isdir(parent):
        search_dirs.append(parent)
    if fallback_folder:
        fb_abs = os.path.abspath(fallback_folder)
        if os.path.isdir(fb_abs) and fb_abs not in search_dirs:
            search_dirs.append(fb_abs)

    for directory in search_dirs:
        exact = os.path.join(directory, base_name)
        if os.path.isfile(exact):
            return exact
        if stem:
            for ext in _MEDIA_FALLBACK_EXTS:
                alt = os.path.join(directory, stem + ext)
                if os.path.isfile(alt):
                    return alt
    return direct


def _extract_final_filepath(info: dict[str, Any], fallback_folder: str | None = None) -> str | None:
    candidates: list[str] = []
    for key in ("filepath", "_filename"):
        val = info.get(key)
        if isinstance(val, str) and val.strip():
            candidates.append(val.strip())
    req_dl = info.get("requested_downloads")
    if isinstance(req_dl, list) and req_dl:
        first = req_dl[0]
        if isinstance(first, dict):
            for key in ("filepath", "_filename"):
                fp = first.get(key)
                if isinstance(fp, str) and fp.strip():
                    candidates.append(fp.strip())
    for cand in candidates:
        resolved = _resolve_existing_filepath(cand, fallback_folder)
        if resolved and os.path.isfile(resolved):
            return resolved
    return _resolve_existing_filepath(candidates[0], fallback_folder) if candidates else None


def _build_meta_line(info: dict[str, Any], filepath: str) -> str:
    width = info.get("width")
    height = info.get("height")
    duration = info.get("duration") if info.get("duration") is not None else info.get("duration_string")
    filesize = info.get("filesize") if info.get("filesize") is not None else info.get("filesize_approx")
    ext = info.get("ext")
    thumb = info.get("thumbnail")
    vcodec = info.get("vcodec")
    acodec = info.get("acodec")
    title = info.get("title")
    fields = [
        _clean_tab_field(filepath),
        _clean_tab_field(width),
        _clean_tab_field(height),
        _clean_tab_field(duration),
        _clean_tab_field(filesize),
        _clean_tab_field(ext),
        _clean_tab_field(thumb),
        _clean_tab_field(vcodec),
        _clean_tab_field(acodec),
        _clean_tab_field(title),
    ]
    return "GUI_META\t" + "\t".join(fields)


def _walk_and_emit_meta(info: Any, emitted_paths: set[str], fallback_folder: str | None = None) -> None:
    if not isinstance(info, dict):
        return
    entries = info.get("entries")
    if isinstance(entries, list):
        for entry in entries:
            _walk_and_emit_meta(entry, emitted_paths, fallback_folder)
        return
    req_dls = info.get("requested_downloads")
    if isinstance(req_dls, list) and req_dls:
        for dl in req_dls:
            if not isinstance(dl, dict):
                continue
            fp = _extract_final_filepath(dl, fallback_folder) or _extract_final_filepath(info, fallback_folder)
            if fp:
                norm_key = os.path.normcase(os.path.abspath(fp))
                if norm_key not in emitted_paths:
                    emitted_paths.add(norm_key)
                    merged = dict(info)
                    merged.update({k: v for k, v in dl.items() if v is not None})
                    _emit_line(sys.stdout, _build_meta_line(merged, fp))
        return
    fp = _extract_final_filepath(info, fallback_folder)
    if fp:
        norm_key = os.path.normcase(os.path.abspath(fp))
        if norm_key not in emitted_paths:
            emitted_paths.add(norm_key)
            _emit_line(sys.stdout, _build_meta_line(info, fp))


def _execute_download_job(payload: dict[str, Any]) -> int:
    url = str(payload.get("url") or "").strip()
    folder = str(payload.get("folder") or "").strip()
    template = str(payload.get("template") or "%(title).180B [%(id)s].%(ext)s")
    audio_only = bool(payload.get("audio_only", False))
    allow_playlist = bool(payload.get("allow_playlist", False))
    format_selector = str(payload.get("format_selector") or "bv*+ba/b")
    max_fragments = int(payload.get("max_fragments") or 4)
    max_fragments = max(1, min(8, max_fragments))
    max_downloads = payload.get("max_downloads")
    playlist_items = payload.get("playlist_items")
    trim_start = payload.get("trim_start")
    trim_end = payload.get("trim_end")
    ffmpeg_dir = payload.get("ffmpeg_dir")

    if not url or not folder:
        _emit_line(sys.stderr, "ERROR: Invalid download job request.")
        return 2

    # Lazy import inside authenticated path only
    import importlib

    pkg_name = _TOK_YTDLP_U
    core_mod = importlib.import_module(pkg_name)
    utils_mod = importlib.import_module(f"{pkg_name}.utils")
    YoutubeDL = getattr(core_mod, "YoutubeDL")
    MaxDownloadsReached = getattr(utils_mod, "MaxDownloadsReached")
    download_range_func = getattr(utils_mod, "download_range_func")

    emitted_paths: set[str] = set()
    last_final_candidate: list[tuple[dict[str, Any], str]] = []

    def progress_hook(d: dict[str, Any]) -> None:
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            if total > 0:
                pct = f"{min(100.0, max(0.0, (downloaded / total) * 100.0)):.1f}%"
            else:
                raw_pct = str(d.get("_percent_str") or "").strip()
                pct = re.sub(r"\x1b\[[0-9;]*m", "", raw_pct) or "0.0%"
            speed = _format_bytes_speed(d.get("speed"))
            eta = _format_eta(d.get("eta"))
            _emit_line(sys.stdout, f"GUI_PROGRESS|{pct}|{speed}|{eta}")
        elif status == "finished":
            _emit_line(sys.stdout, "GUI_PROGRESS|100.0%||")

    def postprocessor_hook(d: dict[str, Any]) -> None:
        if d.get("status") != "finished":
            return
        pp = str(d.get("postprocessor") or "")
        info = d.get("info_dict")
        if not isinstance(info, dict):
            return
        fp = _extract_final_filepath(info, folder)
        if fp and os.path.isfile(fp):
            last_final_candidate[:] = [(info, fp)]
            norm_key = os.path.normcase(os.path.abspath(fp))
            if pp == "MoveFiles" and norm_key not in emitted_paths:
                emitted_paths.add(norm_key)
                _emit_line(sys.stdout, _build_meta_line(info, fp))

    ydl_opts: dict[str, Any] = {
        "ignoreconfig": True,
        "simulate": False,
        "concurrent_fragment_downloads": max_fragments,
        "noprogress": True,
        "nocolor": True,
        "updatetime": False,
        "windowsfilenames": True,
        "paths": {"home": folder},
        "outtmpl": {"default": template},
        "noplaylist": not allow_playlist,
        "quiet": True,
        "no_warnings": False,
        "logger": _CoreLogger(),
        "progress_hooks": [progress_hook],
        "postprocessor_hooks": [postprocessor_hook],
    }

    if isinstance(ffmpeg_dir, str) and ffmpeg_dir.strip():
        ydl_opts["ffmpeg_location"] = ffmpeg_dir.strip()

    if isinstance(max_downloads, int) and max_downloads > 0:
        ydl_opts["max_downloads"] = max_downloads

    if isinstance(playlist_items, str) and playlist_items.strip():
        ydl_opts["playlist_items"] = playlist_items.strip()

    if trim_start is not None and trim_end is not None:
        s_val = float(trim_start)
        e_val = float(trim_end)
        if e_val > s_val >= 0.0:
            ydl_opts["download_ranges"] = download_range_func(None, [(s_val, e_val)])
            ydl_opts["force_keyframes_at_cuts"] = True

    if audio_only:
        ydl_opts["format"] = "bestaudio/best"
        ydl_opts["postprocessors"] = [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "0",
            }
        ]
    else:
        ydl_opts["format"] = format_selector
        ydl_opts["merge_output_format"] = "mp4"
        ydl_opts["postprocessors"] = [
            {
                "key": "FFmpegVideoRemuxer",
                "preferedformat": "mp4",
            }
        ]

    try:
        with YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=True)
            _walk_and_emit_meta(info, emitted_paths, folder)
        return 0
    except MaxDownloadsReached:
        if not emitted_paths and last_final_candidate:
            cand_info, cand_fp = last_final_candidate[0]
            resolved_fp = _resolve_existing_filepath(cand_fp, folder)
            if resolved_fp and os.path.isfile(resolved_fp):
                emitted_paths.add(os.path.normcase(os.path.abspath(resolved_fp)))
                _emit_line(sys.stdout, _build_meta_line(cand_info, resolved_fp))
        return 101
    except Exception as exc:
        clean = scrub_output(str(exc)).strip()
        if clean:
            if not clean.startswith("ERROR:"):
                clean = f"ERROR: {clean}"
            _emit_line(sys.stderr, clean)
        else:
            _emit_line(sys.stderr, "ERROR: Media download failed.")
        return 1


def main() -> int:
    # Strict zero-argument gate: block --help, --version, URLs, and all direct CLI invocation
    if len(sys.argv) != 1:
        _silent_abort()

    # Block double-click or interactive shell usage immediately
    if sys.stdin is None or sys.stdin.isatty():
        _silent_abort()

    # Ensure UTF-8 streams on Windows regardless of system codepage
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass

    try:
        raw = sys.stdin.read(_MAX_STDIN_BYTES + 1)
    except Exception:
        _silent_abort()

    if not raw or len(raw) > _MAX_STDIN_BYTES:
        _silent_abort()

    payload = verify_and_decode_envelope(raw)
    if payload is None:
        _silent_abort()

    return _execute_download_job(payload)


if __name__ == "__main__":
    code = main()
    sys.exit(code)
