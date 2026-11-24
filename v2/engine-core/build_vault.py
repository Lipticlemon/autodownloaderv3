# -*- coding: utf-8 -*-
"""
Clip Downloader — Encrypted Media Core Vault Builder (CI / Release).

Builds the locked-down, white-labeled Media Core worker with:
1. Surgical removal of upstream branding/README/bug-report strings from installed packages.
2. Per-build split-XOR sealing of the 256-bit HMAC IPC handshake secret inside the worker.
3. Windows GUI-subsystem PyInstaller packaging (--noconsole --onefile --optimize 2) with
   Clip Downloader's own icon and PE VersionInfo (no console popup, no upstream icon/metadata).
4. Automated anti-bypass verification against the compiled worker binary.
5. Authenticated AES-256-GCM encryption into opaque `core/*.pak` vault files:
   - core/media-core.pak (kind = 1)
   - core/av-mux.pak     (kind = 2)
   - core/av-probe.pak   (kind = 3)
6. Byte-level audit confirming zero `MZ` headers and zero upstream brand strings in `.pak` output.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import secrets
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

VAULT_MAGIC = b"CDV1"
BUNDLE_MAGIC = b"CDB1"
VAULT_FLAG_ZLIB = 0x01
KIND_MEDIA_CORE = 1
KIND_AV_MUX = 2
KIND_AV_PROBE = 3
KIND_AV_SUITE = 4


def format_py_tuple(data: bytes) -> str:
    return "(" + ", ".join(f"0x{b:02X}" for b in data) + ")"


def seal_handshake_in_source(source: str, handshake_key: bytes, require_host: bool = True) -> str:
    if len(handshake_key) != 32:
        raise ValueError("handshake_key must be exactly 32 bytes")

    mask = secrets.token_bytes(32)
    digest = hashlib.sha256(handshake_key).digest()

    p0 = bytes(handshake_key[i] ^ mask[i] ^ 0x5A for i in range(8))
    p1 = bytes(handshake_key[8 + i] ^ mask[8 + i] ^ 0xA5 for i in range(8))
    p2 = bytes(handshake_key[16 + i] ^ mask[16 + i] ^ 0x3C for i in range(8))
    p3 = bytes(handshake_key[24 + i] ^ mask[24 + i] ^ 0xC3 for i in range(8))
    digest_xor = bytes(digest[i] ^ mask[i] for i in range(32))

    replacements = {
        r"_SEALED_MASK: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_MASK: tuple[int, ...] = {format_py_tuple(mask)}",
        r"_SEALED_P0: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_P0: tuple[int, ...] = {format_py_tuple(p0)}",
        r"_SEALED_P1: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_P1: tuple[int, ...] = {format_py_tuple(p1)}",
        r"_SEALED_P2: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_P2: tuple[int, ...] = {format_py_tuple(p2)}",
        r"_SEALED_P3: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_P3: tuple[int, ...] = {format_py_tuple(p3)}",
        r"_SEALED_DIGEST_XOR: tuple\[int, \.\.\.\] = \([^)]+\)": f"_SEALED_DIGEST_XOR: tuple[int, ...] = {format_py_tuple(digest_xor)}",
        r"_IS_PRODUCTION_SEALED: bool = False": "_IS_PRODUCTION_SEALED: bool = True",
        r"_REQUIRE_HOST_PROCESS: bool = False": f"_REQUIRE_HOST_PROCESS: bool = {'True' if require_host else 'False'}",
    }

    patched = source
    for pattern, repl in replacements.items():
        patched, count = re.subn(pattern, repl, patched, count=1, flags=re.DOTALL)
        if count != 1:
            raise RuntimeError(f"Failed to seal placeholder pattern: {pattern}")
    return patched


def pack_av_suite_bundle(av_bin_dir: Path) -> bytes:
    """Packs ffmpeg.exe, ffprobe.exe, and shared *.dll libraries into a flat CDB1 bundle (excludes ffplay)."""
    entries: list[tuple[str, bytes]] = []
    for p in sorted(av_bin_dir.iterdir(), key=lambda x: x.name.lower()):
        if not p.is_file():
            continue
        low = p.name.lower()
        if low in ("ffmpeg.exe", "ffprobe.exe") or low.endswith(".dll"):
            entries.append((p.name, p.read_bytes()))

    names_lower = {name.lower() for name, _ in entries}
    if "ffmpeg.exe" not in names_lower or "ffprobe.exe" not in names_lower:
        raise RuntimeError(f"AV bin directory {av_bin_dir} must contain ffmpeg.exe and ffprobe.exe")

    chunks = [BUNDLE_MAGIC, struct.pack("<I", len(entries))]
    for name, data in entries:
        name_bytes = name.encode("utf-8")
        if not name_bytes or len(name_bytes) > 255 or "/" in name or "\\" in name or ".." in name:
            raise ValueError(f"Invalid AV bundle entry name: {name!r}")
        chunks.append(struct.pack("<H", len(name_bytes)))
        chunks.append(name_bytes)
        chunks.append(struct.pack("<Q", len(data)))
        chunks.append(data)
    return b"".join(chunks)


def unpack_av_suite_bundle(bundle: bytes) -> dict[str, bytes]:
    if len(bundle) < 8 or bundle[:4] != BUNDLE_MAGIC:
        raise ValueError("Invalid AV suite bundle header")
    (count,) = struct.unpack_from("<I", bundle, 4)
    offset = 8
    out: dict[str, bytes] = {}
    for _ in range(count):
        if offset + 2 > len(bundle):
            raise ValueError("Truncated AV bundle entry name length")
        (name_len,) = struct.unpack_from("<H", bundle, offset)
        offset += 2
        if offset + name_len + 8 > len(bundle):
            raise ValueError("Truncated AV bundle entry header")
        name = bundle[offset : offset + name_len].decode("utf-8")
        offset += name_len
        (data_len,) = struct.unpack_from("<Q", bundle, offset)
        offset += 8
        if offset + data_len > len(bundle):
            raise ValueError("Truncated AV bundle entry data")
        out[name] = bundle[offset : offset + data_len]
        offset += data_len
    if offset != len(bundle):
        raise ValueError("Unexpected trailing bytes in AV suite bundle")
    return out


def encrypt_vault_bytes(vault_key: bytes, kind: int, plaintext: bytes, compress: bool = True) -> bytes:
    if len(vault_key) != 32:
        raise ValueError("vault_key must be exactly 32 bytes")
    if kind not in (KIND_MEDIA_CORE, KIND_AV_MUX, KIND_AV_PROBE, KIND_AV_SUITE):
        raise ValueError(f"Invalid vault kind: {kind}")

    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    flags = 0
    payload = plaintext
    if compress:
        compressed = zlib.compress(plaintext, level=9)
        if len(compressed) + 64 < len(plaintext):
            payload = compressed
            flags = VAULT_FLAG_ZLIB

    header = VAULT_MAGIC + bytes([kind, flags, 0, 0])
    nonce = secrets.token_bytes(12)
    ciphertext = AESGCM(vault_key).encrypt(nonce, payload, header)
    return header + nonce + ciphertext


def decrypt_vault_bytes(vault_key: bytes, blob: bytes, expected_kind: int) -> bytes:
    if len(blob) < 8 + 12 + 16:
        raise ValueError("Vault blob is truncated")
    header = blob[:8]
    if header[:4] != VAULT_MAGIC or header[4] != expected_kind:
        raise ValueError("Invalid vault header or kind")
    flags = header[5]
    if flags not in (0, VAULT_FLAG_ZLIB):
        raise ValueError(f"Unsupported vault flags: {flags}")
    nonce = blob[8:20]
    ciphertext = blob[20:]
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    payload = AESGCM(vault_key).decrypt(nonce, ciphertext, header)
    if flags & VAULT_FLAG_ZLIB:
        return zlib.decompress(payload)
    return payload


def scrub_installed_package(site_packages_pkg_dir: Path) -> int:
    """
    Surgically scrubs user-facing GitHub README, bug-report, and branding strings from
    the installed extraction library inside the ephemeral CI virtualenv prior to compiling.
    Only modifies human-facing string literals so module imports and extractors stay 100% intact.
    """
    if not site_packages_pkg_dir.is_dir():
        return 0

    tok_dash = "".join(chr(c) for c in (121, 116, 45, 100, 108, 112))
    replacements = [
        (f"https://github.com/{tok_dash}/{tok_dash}/issues", "Clip Downloader Support"),
        (f"https://github.com/{tok_dash}/{tok_dash}#readme", "Clip Downloader"),
        (f"https://github.com/{tok_dash}/{tok_dash}", "Clip Downloader"),
        (f"Do not double-click the executable, instead call it from a command line.", "Internal component."),
        (f"Please read the README for further information on how to use {tok_dash}:", "Internal component."),
        (f"You are using an outdated version of {tok_dash}", "Please update Clip Downloader"),
        (f"Please report this issue on  https://github.com/{tok_dash}/{tok_dash}/issues?q= , filling out the appropriate issue template.", "Please check for a Clip Downloader update."),
        (f"please report this issue on  https://github.com/{tok_dash}/{tok_dash}/issues?q= , filling out the appropriate issue template.", "please check for a Clip Downloader update."),
        (f"Make sure you are using the latest version; see  https://github.com/{tok_dash}/{tok_dash}#updating  on how to update.", "Make sure Clip Downloader is updated to the latest version."),
    ]

    patched_files = 0
    target_rel_paths = [
        "__init__.py",
        "YoutubeDL.py",
        "options.py",
        "update.py",
        "version.py",
        "utils/_utils.py",
    ]

    for rel in target_rel_paths:
        fpath = site_packages_pkg_dir / rel
        if not fpath.is_file():
            continue
        text = fpath.read_text(encoding="utf-8", errors="ignore")
        updated = text
        for old, new in replacements:
            updated = updated.replace(old, new)
        if rel == "version.py":
            updated = re.sub(r"ORIGIN\s*=\s*['\"][^'\"]*['\"]", "ORIGIN = 'Clip Downloader'", updated)
            updated = re.sub(r"CHANNEL\s*=\s*['\"][^'\"]*['\"]", "CHANNEL = 'stable'", updated)
        if updated != text:
            fpath.write_text(updated, encoding="utf-8")
            patched_files += 1

    return patched_files


def write_windows_version_file(dest: Path, app_version: str) -> None:
    parts = [int(p) for p in re.findall(r"\d+", app_version)[:4]]
    while len(parts) < 4:
        parts.append(0)
    ver_tuple = tuple(parts[:4])
    ver_str = ".".join(str(x) for x in ver_tuple)

    content = f"""VSVersionInfo(
  ffi=FixedFileInfo(
    filevers={ver_tuple},
    prodvers={ver_tuple},
    mask=0x3f,
    flags=0x0,
    OS=0x40004,
    fileType=0x1,
    subtype=0x0,
    date=(0, 0)
  ),
  kids=[
    StringFileInfo([
      StringTable(
        '040904B0',
        [
          StringStruct('CompanyName', 'Clip Downloader'),
          StringStruct('FileDescription', 'Clip Downloader Media Core Service'),
          StringStruct('FileVersion', '{ver_str}'),
          StringStruct('InternalName', 'cdcore'),
          StringStruct('LegalCopyright', 'Clip Downloader'),
          StringStruct('OriginalFilename', 'cdcore.exe'),
          StringStruct('ProductName', 'Clip Downloader'),
          StringStruct('ProductVersion', '{ver_str}')
        ]
      )
    ]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
"""
    dest.write_text(content, encoding="utf-8")


def verify_worker_blocks_bypass(worker_exe: Path) -> None:
    """Confirms the compiled worker silently refuses direct CLI invocation and forged IPC."""
    cases = [
        (["--help"], None),
        (["--version"], None),
        (["https://www.youtube.com/watch?v=dQw4w9WgXcQ"], None),
        ([], b'{"v":1,"ts":9999999999,"nonce":"deadbeefdeadbeef","ppid":1,"payload_json":"{}","mac":"' + b"0" * 64 + b'"}'),
    ]
    for args, stdin_bytes in cases:
        proc = subprocess.run(
            [str(worker_exe), *args],
            input=stdin_bytes if stdin_bytes is not None else b"",
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=30,
        )
        if proc.returncode == 0:
            raise RuntimeError(f"Security check FAILED: worker exited 0 for unauthorized args {args!r}")
        if proc.stdout or proc.stderr:
            raise RuntimeError(
                f"Security check FAILED: worker leaked output for unauthorized args {args!r}: "
                f"stdout={proc.stdout[:120]!r} stderr={proc.stderr[:120]!r}"
            )


def audit_pak_file(pak_path: Path, expected_kind: int) -> str:
    data = pak_path.read_bytes()
    if data[:4] != VAULT_MAGIC or data[4] != expected_kind:
        raise RuntimeError(f"Audit failed: {pak_path.name} has invalid vault header")
    if data[:2] == b"MZ":
        raise RuntimeError(f"Audit failed: {pak_path.name} is an unencrypted PE binary!")

    forbidden = [
        bytes([121, 116, 45, 100, 108, 112]),  # yt-dlp
        bytes([121, 116, 95, 100, 108, 112]),  # yt_dlp
        b"github.com/",
        b"Do not double-click",
    ]
    lower = data.lower()
    for needle in forbidden:
        if needle.lower() in lower:
            raise RuntimeError(f"Audit failed: forbidden plaintext token found in {pak_path.name}")
    return hashlib.sha256(data).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description="Build encrypted Clip Downloader core vault")
    parser.add_argument("--out-dir", required=True, help="Output directory for encrypted .pak files")
    parser.add_argument("--av-bin-dir", default="", help="Directory containing shared ffmpeg.exe, ffprobe.exe, and *.dll")
    parser.add_argument("--ffmpeg", default="", help="Optional legacy path to standalone ffmpeg.exe")
    parser.add_argument("--ffprobe", default="", help="Optional legacy path to standalone ffprobe.exe")
    parser.add_argument("--icon", required=True, help="Path to Clip Downloader icon.ico")
    parser.add_argument("--app-version", default="2.1.0", help="App version for PE metadata")
    parser.add_argument("--sha-out", default="", help="Optional file to write media-core.pak SHA-256")
    args = parser.parse_args()

    vault_key_hex = os.environ.get("CLIP_VAULT_KEY_HEX", "").strip()
    handshake_hex = os.environ.get("CLIP_CORE_HANDSHAKE_HEX", "").strip()
    if len(vault_key_hex) != 64 or len(handshake_hex) != 64:
        raise RuntimeError("CLIP_VAULT_KEY_HEX and CLIP_CORE_HANDSHAKE_HEX (64 hex chars each) are required.")

    vault_key = bytes.fromhex(vault_key_hex)
    handshake_key = bytes.fromhex(handshake_hex)

    icon_path = Path(args.icon).resolve()
    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    if not icon_path.is_file():
        raise FileNotFoundError(f"Required icon file not found: {icon_path}")

    av_bin_dir = Path(args.av_bin_dir).resolve() if args.av_bin_dir else None
    ffmpeg_path = Path(args.ffmpeg).resolve() if args.ffmpeg else None
    ffprobe_path = Path(args.ffprobe).resolve() if args.ffprobe else None

    if av_bin_dir is not None:
        if not av_bin_dir.is_dir():
            raise FileNotFoundError(f"AV bin directory not found: {av_bin_dir}")
    elif ffmpeg_path is not None and ffprobe_path is not None:
        for p in (ffmpeg_path, ffprobe_path):
            if not p.is_file():
                raise FileNotFoundError(f"Required input file not found: {p}")
    else:
        raise RuntimeError("Provide either --av-bin-dir or both --ffmpeg and --ffprobe.")

    # 1. Scrub installed extraction package inside the active CI Python environment
    pkg_mod_name = "".join(chr(c) for c in (121, 116, 95, 100, 108, 112))
    pkg = __import__(pkg_mod_name)
    pkg_dir = Path(pkg.__file__).resolve().parent
    patched_count = scrub_installed_package(pkg_dir)
    print(f"[vault] Scrubbed {patched_count} core modules in build environment.")

    # Verify scrubbed package imports and instantiates cleanly
    ydl_cls = getattr(pkg, "YoutubeDL")
    with ydl_cls({"quiet": True, "ignoreconfig": True}):
        pass
    print("[vault] Verified scrubbed media library instantiation.")

    script_dir = Path(__file__).resolve().parent
    runner_src = (script_dir / "core_runner.py").read_text(encoding="utf-8")
    sealed_src = seal_handshake_in_source(runner_src, handshake_key, require_host=True)

    with tempfile.TemporaryDirectory(prefix="cd-vault-build-") as tmp_root:
        tmp = Path(tmp_root)
        entry_py = tmp / "cdcore_entry.py"
        entry_py.write_text(sealed_src, encoding="utf-8")

        ver_file = tmp / "version_info.txt"
        write_windows_version_file(ver_file, args.app_version)

        dist_dir = tmp / "dist"
        work_dir = tmp / "work"
        spec_dir = tmp / "spec"

        pyinstaller_cmd = [
            sys.executable,
            "-OO",
            "-m",
            "PyInstaller",
            "--onefile",
            "--noconsole",
            "--clean",
            "--noconfirm",
            "--name",
            "cdcore",
            "--icon",
            str(icon_path),
            "--version-file",
            str(ver_file),
            "--distpath",
            str(dist_dir),
            "--workpath",
            str(work_dir),
            "--specpath",
            str(spec_dir),
            "--collect-submodules",
            pkg_mod_name,
            "--collect-data",
            "certifi",
            "--hidden-import",
            "mutagen",
            "--hidden-import",
            "Cryptodome",
            "--hidden-import",
            "brotli",
            "--hidden-import",
            "websockets",
            "--hidden-import",
            "requests",
            "--hidden-import",
            "urllib3",
            "--exclude-module",
            "tkinter",
            "--exclude-module",
            "unittest",
            "--exclude-module",
            "pydoc",
            "--exclude-module",
            "doctest",
            "--exclude-module",
            "pdb",
            "--exclude-module",
            "test",
            "--exclude-module",
            "idlelib",
        ]

        # Collect optional JS challenge solver package if installed with default extras
        ejs_name = pkg_mod_name + "_ejs"
        try:
            __import__(ejs_name)
            pyinstaller_cmd.extend(["--collect-all", ejs_name])
        except ImportError:
            pass

        pyinstaller_cmd.append(str(entry_py))
        print("[vault] Compiling locked-down Media Core worker...")
        # Build-time fixed argument list (sys.executable -m PyInstaller, shell=False)
        subprocess.run(pyinstaller_cmd, check=True)  # nosemgrep: python.lang.security.audit.dangerous-subprocess-use-tainted-env-args.dangerous-subprocess-use-tainted-env-args

        worker_exe = dist_dir / ("cdcore.exe" if os.name == "nt" else "cdcore")
        if not worker_exe.is_file():
            raise RuntimeError(f"Expected compiled worker missing at {worker_exe}")

        print("[vault] Running automated anti-bypass verification on compiled worker...")
        verify_worker_blocks_bypass(worker_exe)
        print("[vault] PASS: Worker silently blocks CLI args, --help, direct URLs, and forged IPC.")

        # Compress-then-encrypt into opaque AES-256-GCM .pak files
        artifacts: list[tuple[str, int, bytes]] = [
            ("media-core.pak", KIND_MEDIA_CORE, worker_exe.read_bytes()),
        ]
        if av_bin_dir is not None:
            bundle_bytes = pack_av_suite_bundle(av_bin_dir)
            unpacked = unpack_av_suite_bundle(bundle_bytes)
            print(f"[vault] Packed shared AV suite ({len(unpacked)} files, {len(bundle_bytes):,} bytes raw).")
            artifacts.append(("av-suite.pak", KIND_AV_SUITE, bundle_bytes))
        else:
            assert ffmpeg_path is not None and ffprobe_path is not None
            artifacts.append(("av-mux.pak", KIND_AV_MUX, ffmpeg_path.read_bytes()))
            artifacts.append(("av-probe.pak", KIND_AV_PROBE, ffprobe_path.read_bytes()))

        core_sha = ""
        for fname, kind, raw_bytes in artifacts:
            encrypted = encrypt_vault_bytes(vault_key, kind, raw_bytes, compress=True)
            # Round-trip sanity verify before writing
            rt = decrypt_vault_bytes(vault_key, encrypted, kind)
            if len(rt) != len(raw_bytes):
                raise RuntimeError(f"Vault round-trip mismatch for {fname}")
            dest = out_dir / fname
            dest.write_bytes(encrypted)
            digest = audit_pak_file(dest, kind)
            flag_label = "zlib+AES-GCM" if (encrypted[5] & VAULT_FLAG_ZLIB) else "raw+AES-GCM"
            print(
                f"[vault] Sealed {fname} [{flag_label}] "
                f"({len(raw_bytes) / (1024 * 1024):.1f} MiB -> {len(encrypted) / (1024 * 1024):.1f} MiB, "
                f"SHA-256: {digest[:16]}...)"
            )
            if kind == KIND_MEDIA_CORE:
                core_sha = digest

        if args.sha_out:
            Path(args.sha_out).write_text(core_sha, encoding="utf-8")

    print("[vault] All encrypted vault packages ready; temporary build artifacts purged.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
