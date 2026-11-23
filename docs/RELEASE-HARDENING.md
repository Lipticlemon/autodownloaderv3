# Release Hardening & Code-Signing Guide

Clip Downloader v2 ships with built-in anti-tampering, anti-reversing, proxy bypass, runtime integrity checks, Ed25519-signed update manifests, and server-driven dynamic session policies.

## 1. Active Out-of-the-Box Protections
- **Scrambled Ed25519 public key**: `v2/src-tauri/build.rs` XOR-splits and checksum-seals `license-pubkey.txt` into four masked chunks per build using a unique `CLIP_SEAL_SALT`, preventing trivial hex-editor key swaps.
- **Anti-MITM & proxy bypass**: All licensing, referral, preference sync, and update requests use `rustls` built-in WebPKI roots (ignoring custom Windows Root CAs) with `.no_proxy()`, `.https_only(true)`, TLS 1.2+, and redirects disabled.
- **Runtime anti-debugging & self-integrity**: Release builds check Windows debugger APIs (`IsDebuggerPresent`, `CheckRemoteDebuggerPresent`, `NtQueryInformationProcess`), hide the integrity watchdog thread (`ThreadHideFromDebugger`), hash the running PE `.text` code section and on-disk `.exe` against startup baselines, and verify `clip-engine.exe` SHA-256 before every launch.
- **Server-driven leases & engine rules**: `/api/validate`, `/api/session/heartbeat`, and `/api/referral/consume` return Ed25519-signed `runtimePolicy` bundles with short-lived leases, optional pinned `ENGINE_SHA256`, and dynamic format/fragment rules.
- **Locked-down release WebView2**: Vite disables source maps and strips `debugger` statements in production; desktop release builds block DevTools hotkeys, non-input right-click inspect, and WebView2 remote debugging environment overrides.

## 2. Cloudflare Worker Secrets & Variables (`autodownloader-license`)
Set these on the Licensing Worker (`wrangler secret put` / Cloudflare dashboard):
- `LICENSE_SIGNING_PRIVATE_KEY`: Required Ed25519 PKCS#8 private key matching `v2/src-tauri/license-pubkey.txt`.
- `MIN_APP_VERSION` *(optional)*: Minimum allowed desktop version (e.g. `2.0.1`). Older versions receive HTTP `426 update_required` on validation, heartbeat, and free-clip consumption.
- `ENGINE_SHA256` *(optional)*: 64-character SHA-256 hex digest of your official `clip-engine.exe`. When set, all apps enforce an exact SHA-256 match before running the engine.
- `ENGINE_MAX_FRAGMENTS` *(optional, 1–8)*, `ENGINE_FORMAT_H264`, `ENGINE_FORMAT_STANDARD` *(optional)*: Dynamically adjust download rules without rebuilding the desktop binary.

## 3. GitHub Actions Release Secrets (`.github/workflows/v2-release.yml`)
- `TAURI_SIGNING_PRIVATE_KEY` & `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: Signs the Tauri updater payload (`.sig`).
- `LICENSE_SIGNING_PRIVATE_KEY`: Automatically signs `v2/latest.json` via `licensing/sign-manifest.mjs` so apps verify update manifests cryptographically against spoofing.
- `WINDOWS_CERT_BASE64` & `WINDOWS_CERT_PASSWORD` *(optional)*: Base64-encoded `.pfx` Authenticode code-signing certificate and password. When configured, the workflow signs both `clip-downloader.exe` and the NSIS installer with SHA-256 + DigiCert timestamping and compiles with `REQUIRE_AUTHENTICODE=1` so the app strictly verifies its own Windows digital signature at runtime.
- `VMPROTECT_CLI_PATH` *(optional, self-hosted Windows runner)*: Full path to `VMProtect_Con.exe`. When present, virtualizes the verification symbols listed in `v2/src-tauri/ClipDownloader.vmp` before Authenticode signing.
