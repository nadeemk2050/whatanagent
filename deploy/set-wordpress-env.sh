#!/usr/bin/env bash
# =============================================================================
# Write WordPress credentials into /opt/whatanagent/.env
# =============================================================================
# Called by the deploy workflow with values from repository secrets, so no
# credential is ever committed to this (public) repository.
#
#   bash deploy/set-wordpress-env.sh "hdpe.arabianpolyplast.com" \
#     "aligned-gray-badger-55.hostingersite.com" "admin" "xxxx xxxx xxxx"
#
# Idempotent: an existing KEY=... line is replaced in place; a missing key is
# appended. Nothing is echoed, so the values never reach the CI log.
#
# Two base URLs are stored on purpose:
#   WP_BASE_URL      the final public domain, used once DNS resolves
#   WP_PREVIEW_URL   the Hostinger preview hostname, usable today
# ============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

WP_DOMAIN="${1:-}"
WP_PREVIEW="${2:-}"
WP_USER_VAL="${3:-}"
WP_PASS_VAL="${4:-}"

[ -f "$ENV_FILE" ] || touch "$ENV_FILE"
chmod 600 "$ENV_FILE" 2>/dev/null || true

upsert() {
  local key="$1" val="$2"
  [ -z "$val" ] && return 0
  if grep -q "^${key}=" "$ENV_FILE" 2>/dev/null; then
    # Escape characters that would break sed-free awk substitution. Application
    # passwords are letters and digits separated by spaces, so this is defensive.
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' "$ENV_FILE" > "$ENV_FILE.tmp"
    mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

if [ -n "$WP_DOMAIN" ]; then
  upsert WP_BASE_URL "https://${WP_DOMAIN}"
fi
if [ -n "$WP_PREVIEW" ]; then
  upsert WP_PREVIEW_URL "https://${WP_PREVIEW}"
fi
upsert WP_USER "$WP_USER_VAL"
upsert WP_APP_PASSWORD "$WP_PASS_VAL"

echo "WordPress credentials written to .env"
