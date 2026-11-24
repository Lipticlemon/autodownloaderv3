#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  cp .env.example .env
  PG_PW="$(openssl rand -hex 24)"
  ORIGIN_SECRET="$(openssl rand -hex 32)"
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${PG_PW}|" .env
  sed -i "s|^SAFELINE_ORIGIN_SECRET=.*|SAFELINE_ORIGIN_SECRET=${ORIGIN_SECRET}|" .env
  chmod 600 .env
  echo "[SafeLine] Generated fresh .env with random POSTGRES_PASSWORD and SAFELINE_ORIGIN_SECRET."
fi

# shellcheck disable=SC1091
source .env

if [[ -z "${SAFELINE_ORIGIN_SECRET:-}" ]]; then
  echo "[SafeLine] ERROR: SAFELINE_ORIGIN_SECRET is empty in .env" >&2
  exit 1
fi

mkdir -p "${SAFELINE_DIR:-./data}/postgres" \
         "${SAFELINE_DIR:-./data}/mgt" \
         "${SAFELINE_DIR:-./data}/detector" \
         "${SAFELINE_DIR:-./data}/nginx" \
         "${SAFELINE_DIR:-./data}/logs/nginx" \
         "${SAFELINE_DIR:-./data}/logs/detector" \
         "${SAFELINE_DIR:-./data}/sock"

cat > nginx-origin-secret.conf <<EOF
# Injected by SafeLine Tengine on upstream proxy requests to Clip Downloader Workers.
# Cloudflare Workers reject direct origin bypass when SAFELINE_ORIGIN_SECRET is set.
proxy_set_header X-SafeLine-Origin-Secret "${SAFELINE_ORIGIN_SECRET}";
EOF
chmod 600 nginx-origin-secret.conf

docker compose up -d

echo ""
echo "[SafeLine] Stack is starting!"
echo "  1. Open SafeLine Console over SSH tunnel: https://127.0.0.1:${MGT_PORT:-9443}"
echo "  2. Configure Protected Applications in SafeLine:"
echo "       - api.yourdomain.com     -> https://autodownloader-license.digital-world-9896a4.workers.dev"
echo "       - updates.yourdomain.com -> https://autodownloader-r2.digital-world-9896a4.workers.dev"
echo "  3. Enable strict origin lock on Cloudflare Workers (paste SAFELINE_ORIGIN_SECRET from .env):"
echo "       npx wrangler secret put SAFELINE_ORIGIN_SECRET --config licensing/wrangler.toml"
echo "       npx wrangler secret put SAFELINE_ORIGIN_SECRET --config cloudflare/r2-updates/wrangler.toml"
