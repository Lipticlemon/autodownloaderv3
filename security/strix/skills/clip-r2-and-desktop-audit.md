# Strix Agent Skill: Clip Downloader R2 Updates & Desktop Vault Audit

## Scope
Assess `cloudflare/r2-updates/worker.mjs`, `v2/src-tauri/src/`, `v2/media-core/`, and `v2/src/`.

## Audit Objectives
1. **R2 Update & Release Proxy Hardening**
   - Test path traversal (`..%2F`, `..%5C`, double-encoded slashes, null bytes, leading dots).
   - Verify only `GET` and `HEAD` are accepted (`POST`/`PUT`/`DELETE` return `405` or `403`).
   - Confirm `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy`, and `Content-Security-Policy: default-src 'none'` on every response.
   - Confirm `v2/latest.json` uses `cache-control: no-store` while versioned binary packages use `immutable` caching.

2. **Desktop IPC & Command Execution Safety**
   - Audit Tauri v2 Rust commands (`v2/src-tauri/src/`) for argument injection, arbitrary filesystem writes/reads outside allowed download directories, and URL scheme validation (`http://`/`https://` only).
   - Verify `media-core.pak` and `av-suite.pak` AES-256-GCM decryption verifies authentication tags before execution and refuses plaintext fallback or standalone upstream engine leaks.
   - Verify Ed25519 signature verification on license proofs, referral v3 URL-bound permits, runtime policies, and update manifests cannot be bypassed by downgrade or missing fields.

3. **Zero Upstream Tool Exposure**
   - Scan production UI, Rust, Python, and installer resources to verify no upstream downloader names, CLI help banners, or standalone executable files are exposed to end users.
