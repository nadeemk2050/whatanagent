#!/usr/bin/env bash
# =============================================================================
# Write the Shopify Admin API credentials into /opt/whatanagent/.env
# =============================================================================
# Called by the deploy workflow with values from repository secrets, so no
# credential is ever committed to this (public) repository.
#
#   bash deploy/set-shopify-env.sh "brandspoint.ae" "shpat_xxx"
#
# Idempotent: an existing KEY=... line is replaced in place; a missing key is
# appended. Nothing is echoed, so the values never reach the CI log.
# ============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

STORE_URL="${1:-}"
ACCESS_TOKEN="${2:-}"

[ -f "$ENV_FILE" ] || touch "$ENV_FILE"
chmod 600 "$ENV_FILE" 2>/dev/null || true

upsert() {
  local key="$1" val="$2"
  [ -z "$val" ] && return 0
  if grep -q "^${key}=" "$ENV_FILE" 2>/dev/null; then
    # Use a temp file so a failure can never truncate .env
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' "$ENV_FILE" > "$ENV_FILE.tmp"
    mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

upsert SHOPIFY_STORE_URL "$STORE_URL"
upsert SHOPIFY_ACCESS_TOKEN "$ACCESS_TOKEN"

echo "Shopify credentials written to .env"
