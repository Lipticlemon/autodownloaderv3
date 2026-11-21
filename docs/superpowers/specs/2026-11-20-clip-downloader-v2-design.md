# Clip Downloader v2.0 — Architecture & Commercial Design Spec

**Date:** 2026-11-20
**Status:** Proposed (Awaiting Approval)
**Target Platform:** 64-bit Windows 10 (build 19041+) and Windows 11

## 1. Intent & Why

Clip Downloader v1.5.1 is a mature, 114 KB .NET Framework 4.8 WinForms application backed by Cloudflare Workers (`autodownloader-license` and `autodownloader-updates`). To transition Clip Downloader into a **long-term, sustainable commercial Windows product**, v2.0 addresses three structural ceilings of v1:

1. **Reverse-engineering resistance:** Moving from obfuscated .NET IL bytecode to a stripped native x64 Rust binary eliminates .NET decompilation (dnSpy/ILSpy) completely.
2. **Commercial-grade UX:** Replacing WinForms GDI+ with a modern WebView2 interface enables dark/light themes, multi-link download queues, drag-and-drop, audio-only/MP3 extraction, and crisp DPI scaling across all monitors.
3. **Scalable distribution on Cloudflare R2:** Moving release binaries, installers, and proxied download-engine updates to Cloudflare R2 eliminates Worker script size limits and provides zero-egress global distribution.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Compile all sensitive desktop logic (licensing, session validation, engine orchestration, update verification) into a stripped native x64 Rust binary (~4–8 MB via Tauri v2 + Windows WebView2).
- Maintain 100% compatibility with existing `autodownloader-license` Cloudflare Worker endpoints (`/api/validate`, `/api/preferences`) and existing `CD-...` customer keys.
- Host signed v2.0 updates, Windows installers (NSIS/MSI), and proxied download-engine updates on Cloudflare R2 (removing direct client calls to GitHub's public API).
- Migrate existing v1.x users seamlessly by reading `%LOCALAPPDATA%\Clip Downloader\settings.json` and DPAPI-encrypted `license.dat` on first launch.
- Automate builds, checks, signing, and R2 publishing via GitHub Actions on `windows-latest`.

### Non-Goals (for v2.0.0)
- macOS or Linux builds (Windows x64 first; Tauri keeps cross-platform possible later).
- Rewriting the `licensing/worker.mjs` SQLite Durable Object schema.
- Breaking or retiring v1.5.1 before v2.0 is fully verified.

### Anti-Goals
- Never delete user downloaded media, `settings.json`, or FFmpeg license notices (`THIRD-PARTY-NOTICES.txt`).
- Never ship unsigned updates or expose raw `yt-dlp` branding in the UI, logs, process list, or network requests.
- Never require existing customers to re-buy or re-enter valid license keys.

## 3. Approaches Considered

| Approach | Summary | Decision |
| :--- | :--- | :--- |
| **A. Tauri v2 (Rust + WebView2 + R2)** | Stripped native x64 Rust backend (~4–8 MB), modern HTML/CSS/TS UI, R2-hosted signed updates. | **Selected** — smallest native binary, best commercial UI, zero WinForms DPI issues, native Tauri updater + R2 fit. |
| **B. .NET 9 + Avalonia (Native AOT)** | Native x64 C# binary (~18–25 MB), XAML UI rewrite, R2 updates. | Rejected — 3–4x larger updates and heavier AOT trimming maintenance for WinForms/JSON migration. |
| **C. Keep WinForms v1.5.1 + R2** | Keep .NET 4.8 WinForms, add R2 hosting and checkout webhooks only. | Rejected — retains .NET IL bytecode and WinForms UI limitations long-term. |

## 4. System Architecture

### 4.1 Repository Layout (Side-by-Side Until Cutover)
Keep `clip-downloader/` (v1.5.1) intact on `main` while building v2.0 cleanly under `v2/`:
- `v2/src-tauri/` — Rust native backend (`main.rs`, `license.rs`, `preferences.rs`, `engine.rs`, `settings.rs`, `migration.rs`)
- `v2/src/` — Lightweight TypeScript + Vite frontend (dark/light theme, platform tabs, multi-link queue, folder slots, activation screen, supported sites modal, dark console drawer)
- `cloudflare/r2-updates/` — Cloudflare Worker + R2 binding serving `/v2/latest.json`, `/v2/packages/*`, and `/engine/latest.json` + `/engine/clip-engine.exe`
- `.github/workflows/v2-release.yml` — `windows-latest` CI/CD building, testing, signing (Ed25519 + optional Authenticode), and uploading to Cloudflare R2

### 4.2 Native Rust Backend (`v2/src-tauri/`)
- **`license.rs`:** Derives the identical SHA-256 `MachineGuid` device ID as v1 (`LicenseClient.cs`), validates online against `autodownloader-license`, stores `license.dat` encrypted via Windows DPAPI (`CryptProtectData`), and maintains an in-memory salted runtime session proof checked before every download.
- **`preferences.rs`:** Syncs quality and 5 folder-slot names with `/api/preferences` using revision-based optimistic concurrency (`409` conflict pull).
- **`engine.rs`:** Runs the white-labeled hidden `clip-engine.exe` from `%LOCALAPPDATA%\ClipDownloader\runtime\`, enforces `--concurrent-fragments 4`, atomic `.clip-reserve` custom-filename locking (Audit F1), URL validation, progress streaming via Tauri events, process-tree cancellation, and sanitized logs. Preserves FFmpeg for MP4 remuxing and audio-only MP3/M4A extraction.
- **`migration.rs`:** On first v2 launch, imports existing v1 `settings.json` (download folder, 5 slots, slot names, quality) and DPAPI `license.dat` automatically.
- **`updater.rs`:** Uses Tauri v2's built-in Ed25519 signed updater pointing at the R2-backed `/v2/latest.json` feed, automatically cleaning up previous-version temp/update artifacts after install.

### 4.3 Cloudflare R2 Distribution & Commerce Readiness
- **R2 Bucket (`autodownloader-releases`):** Stores signed v2.0 NSIS installers (`ClipDownloaderSetup-2.x.x.exe`), updater bundles + `.sig` files, and mirrored `clip-engine.exe` updates (so clients never call GitHub directly).
- **Automated Checkout Webhooks (Phase 2 of v2.0):** Add a signed webhook endpoint (e.g., `/api/webhooks/checkout`) to `licensing/worker.mjs` for LemonSqueezy or Stripe to automatically mint `CD-...` keys and email buyers on purchase, plus revoke on refund/chargeback.
- **Windows Code Signing (Commercial Launch Gate):** Wire optional `AZURE_TRUSTED_SIGNING_*` / Authenticode secrets into `v2-release.yml` so installers and executables pass Windows SmartScreen cleanly once ready for public sales.

## 5. Key Calls & Open Inputs

### Decisions Made (Override Anytime)
- Build v2.0 side-by-side in `v2/` so v1.5.1 stays buildable and shippable until v2.0 is verified.
- Preserve v1 `settings.json` and DPAPI `license.dat` compatibility for zero-friction upgrades.
- Use Tauri v2's native Ed25519 updater + Cloudflare R2 (instead of embedding binaries inside Worker scripts).
- Strip symbols (`strip = true`, `lto = true`, `opt-level = "s"`) in Rust release profile for small size and strong reversing resistance.

### Inputs Needed Before Deploying v2.0 to Cloudflare R2
1. **Cloudflare R2 bucket name** (and whether you already have a custom domain or want to serve it through a Cloudflare Worker URL).
2. **Payment provider** (e.g., LemonSqueezy, Gumroad, Stripe, or manual key issuing for now) if you want automated checkout-to-license-key webhooks included in v2.0.
