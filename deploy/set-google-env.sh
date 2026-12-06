#!/usr/bin/env bash
# =============================================================================
# Write Google / SERP credentials into /opt/whatanagent/.env
# =============================================================================
# Called from the deploy workflow (repository secrets) or by hand over SSH, so no
# credential is ever committed to this public repository.
#
#   bash deploy/set-google-env.sh "$GOOGLE_SERVICE_ACCOUNT_JSON" "$SERPAPI_KEY"
#
# GOOGLE_SERVICE_ACCOUNT_JSON may be raw JSON (starts with "{") or base64.
# Idempotent: an existing KEY=... line is replaced in place; a missing key is
# appended. Nothing is echoed, so values never reach a log.
# =============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

SA_JSON="${1:-}"
SERP_KEY="${2:-}"

[ -f "$ENV_FILE" ] || touch "$ENV_FILE"
chmod 600 "$ENV_FILE" 2>/dev/null || true

upsert() {
  local key="$1" val="$2"
  [ -z "$val" ] && return 0
  if grep -q "^${key}=" "$ENV_FILE" 2>/dev/null; then
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {print k "=" v; next} {print}' "$ENV_FILE" > "$ENV_FILE.tmp"
    mv "$ENV_FILE.tmp" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$val" >> "$ENV_FILE"
  fi
}

# Normalise to single-line base64 so the value can never break the .env file,
# then verify it really is a service account before writing it.
if [ -n "$SA_JSON" ]; then
  case "$SA_JSON" in
    \{*) ENCODED="$(printf '%s' "$SA_JSON" | base64 -w0)" ;;
    *)   ENCODED="$SA_JSON" ;;
  esac
  VALID="$(printf '%s' "$ENCODED" | base64 -d 2>/dev/null | node -e '
    let input = "";
    process.stdin.on("data", function (chunk) { input += chunk; });
    process.stdin.on("end", function () {
      try {
        const key = JSON.parse(input);
        if (!key.client_email || !key.private_key) process.exit(1);
        process.stdout.write("valid");
      } catch (_) {
        process.exit(1);
      }
    });
  ' 2>/dev/null || true)"
  if [ "$VALID" != "valid" ]; then
    echo "GOOGLE_SERVICE_ACCOUNT_JSON rejected: not a service-account key"
    exit 0
  fi
  upsert GOOGLE_SERVICE_ACCOUNT_JSON "$ENCODED"
  echo "Google service account written to .env"
fi

if [ -n "$SERP_KEY" ]; then
  upsert SERPAPI_KEY "$SERP_KEY"
  echo "SERPAPI_KEY written to .env"
fi
