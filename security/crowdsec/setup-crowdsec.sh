#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "[CrowdSec] Starting CrowdSec IPS engine..."
docker compose up -d crowdsec

echo "[CrowdSec] Waiting for CrowdSec LAPI to become healthy..."
for _ in $(seq 1 20); do
  if docker exec clip-crowdsec cscli lapi status >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if [[ ! -f cloudflare-bouncer.yaml ]]; then
  cp cloudflare-bouncer.yaml.example cloudflare-bouncer.yaml
  BOUNCER_KEY="$(docker exec clip-crowdsec cscli bouncers add clip-cloudflare-worker -o raw)"
  sed -i "s|REPLACE_WITH_CSCLI_BOUNCERS_ADD_KEY|${BOUNCER_KEY}|" cloudflare-bouncer.yaml
  chmod 600 cloudflare-bouncer.yaml
  echo ""
  echo "[CrowdSec] Generated cloudflare-bouncer.yaml with a fresh LAPI bouncer key!"
  echo "  Edit cloudflare-bouncer.yaml to add your Cloudflare Account ID, Zone ID, and API Token,"
  echo "  then run: docker compose up -d crowdsec-cloudflare-worker-bouncer"
  echo ""
  echo "  OR connect your Cloudflare Workers directly to CrowdSec LAPI:"
  echo "    npx wrangler secret put CROWDSEC_LAPI_URL --config licensing/wrangler.toml"
  echo "    npx wrangler secret put CROWDSEC_BOUNCER_KEY --config licensing/wrangler.toml"
else
  docker compose up -d crowdsec-cloudflare-worker-bouncer
  echo "[CrowdSec] IPS + Cloudflare Worker Bouncer are running!"
fi
