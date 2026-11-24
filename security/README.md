# Clip Downloader Full-Stack Security Architecture

All seven security layers are integrated across source code, AI agent MCP tools, CI/CD pipelines, live Cloudflare Workers edge defense, and optional self-hosted gateway/IPS stacks.

## 1. Active Automatically on `git push` (Zero Extra Setup Required)

| Layer | Configuration & Enforcement |
| :--- | :--- |
| **Semgrep + Semgrep MCP** | Custom rulepack in `.semgrep/rules.yml` + OWASP/secrets/TypeScript/Rust/Python packs in `.github/workflows/security-sast-sca.yml`. Official `semgrep-mcp` wired into `.mcp.json` and `.vscode/mcp.json`. |
| **Trivy** | Unified `vuln` + `misconfig` + `secret` + CycloneDX SBOM scanning via `trivy.yaml` and `.github/workflows/security-sast-sca.yml`. |
| **TruffleHog** | Full Git history live-verified secret scanning via `.github/workflows/security-sast-sca.yml`. |
| **Nuclei** | Custom templates in `security/nuclei/templates/` + official HTTP misconfig/exposure templates scanning all four live endpoints in `.github/workflows/security-dast.yml`. |
| **Edge Layer 7 WAF (SafeLine-Compatible)** | Active immediately inside `licensing/worker.mjs` and `cloudflare/r2-updates/worker.mjs` (blocks SQLi, XSS, SSRF metadata probes, JNDI, path traversal, null bytes, and exploit scanner user-agents with HTTP 403). |
| **Behavioral Auto-Ban (CrowdSec-Compatible)** | Active immediately inside `licensing/worker.mjs` (`waf_strikes` table auto-bans attacker IPs for 1 hour after 5 WAF violations in 10 minutes). |
| **Static Portal Security Headers** | Enforced via `website/public/_headers` and `reseller/public/_headers` (HSTS preload, CSP, `X-Frame-Options: DENY`, `Permissions-Policy`, COOP/CORP). |

## 2. Optional One-Time Upgrades (Enable Anytime)

### Strix Autonomous AI Pentest (`.github/workflows/security-dast.yml` & `.mcp.json`)
- **CI**: Add any one of `STRIX_LLM_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY` to GitHub Repository Secrets.
- **Local / MCP**: Configured in `.mcp.json` and `security/strix/strix.config.yaml` with custom agent skills in `security/strix/skills/`.

### Self-Hosted SafeLine L7 WAF Gateway (`security/safeline/`)
1. On your Linux VPS/server with Docker:
   ```bash
   cd security/safeline
   bash setup-safeline.sh
   ```
2. Copy the generated `SAFELINE_ORIGIN_SECRET` from `security/safeline/.env` into your Cloudflare Workers to enforce strict origin-lock (blocks any direct traffic that bypasses SafeLine):
   ```bash
   npx wrangler secret put SAFELINE_ORIGIN_SECRET --config licensing/wrangler.toml
   npx wrangler secret put SAFELINE_ORIGIN_SECRET --config cloudflare/r2-updates/wrangler.toml
   ```

### Self-Hosted CrowdSec IPS + Cloudflare Worker Bouncer (`security/crowdsec/`)
1. On your Linux server with Docker:
   ```bash
   cd security/crowdsec
   bash setup-crowdsec.sh
   ```
2. Either connect the Cloudflare Worker Bouncer to a `CROWDSEC_KV` namespace bound in `licensing/wrangler.toml` / `cloudflare/r2-updates/wrangler.toml`, **or** point your Cloudflare Workers directly to your CrowdSec LAPI:
   ```bash
   npx wrangler secret put CROWDSEC_LAPI_URL --config licensing/wrangler.toml
   npx wrangler secret put CROWDSEC_BOUNCER_KEY --config licensing/wrangler.toml
   npx wrangler secret put CROWDSEC_LAPI_URL --config cloudflare/r2-updates/wrangler.toml
   npx wrangler secret put CROWDSEC_BOUNCER_KEY --config cloudflare/r2-updates/wrangler.toml
   ```
