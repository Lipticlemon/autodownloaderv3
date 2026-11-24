# Clip Downloader v2.0 Setup Guide

This bundle contains all 5 tasks from the v2.0 implementation plan:
- `cloudflare/r2-updates/` + `.github/workflows/r2-updates.yml` (R2 Worker bound to bucket `autodownloader`)
- `v2/src-tauri/` (Native stripped Rust x64 backend with DPAPI licensing, `MachineGuid` device ID, v1 settings migration, AES-256-GCM encrypted Media Core vault, 4x parallel fragments, atomic `.clip-reserve` F1 lock, and log sanitizer)
- `v2/src/` (Modern dark/light WebView2 TypeScript + Vite UI)
- `.github/workflows/v2-release.yml` (GitHub Actions `windows-latest` build, test, Ed25519 signing, and R2 upload)

## Quick Start (3 Steps)

1. **Unzip into your local `autodownloader` repository root** (keeping v1.5.1 in `clip-downloader/` untouched) and push to `main`:
   ```powershell
   git add cloudflare/r2-updates v2 .github/workflows/r2-updates.yml .github/workflows/v2-release.yml
   git commit -m "Add Clip Downloader v2.0 (Tauri v2 + Cloudflare R2)"
   git push origin main
   ```

2. **Deploy the R2 Worker once:**
   Open GitHub **Actions -> Test and Deploy R2 Updates Worker -> Run workflow** (`deploy: true`). This deploys `autodownloader-r2` bound to your `autodownloader` R2 bucket.

3. **Generate your Tauri v2 Ed25519 updater keypair (one-time):**
   ```powershell
   cd v2
   npx @tauri-apps/cli signer generate -w "$env:LOCALAPPDATA\ClipDownloaderPublisher\tauri-v2.key"
   ```
   - Paste the generated **public key** into `v2/src-tauri/tauri.conf.json` (`plugins.updater.pubkey`).
   - Add the **private key** file contents to GitHub **Settings -> Secrets -> Actions** as `TAURI_SIGNING_PRIVATE_KEY` (and password as `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if you set one).
   - Run **Actions -> Build and Release Clip Downloader v2 -> Run workflow** (`deploy: true`) to build and publish **v2.0.0** straight to your `autodownloader` R2 bucket.
