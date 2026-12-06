#!/usr/bin/env bash
# =============================================================================
# Write the Shopify Admin API credentials into /opt/whatanagent/.env
# =============================================================================
# Called by the deploy workflow with values from repository secrets, so no
# credential is ever committed to this (public) repository.
#
#   bash deploy/set-shopify-env.sh "brandspoint.ae" "shpat_xxx" "brandloversofficialpk.com" "brandloversofficial.myshopify.com" "" "client_id" "client_secret" "shptka_xxx" "app_api_secret"
#
# Idempotent: an existing KEY=... line is replaced in place; a missing key is
# appended. Nothing is echoed, so the values never reach the CI log.
# ============================================================================
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

STORE_URL="${1:-}"
ACCESS_TOKEN="${2:-}"
THEME_TOKEN="${8:-}"
# The app's API secret key. Shopify signs webhooks with it, so the main store
# (which authenticates with a static Admin token) needs it for HMAC verification.
SHOPIFY_APP_SECRET="${9:-}"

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

# ── Multi-store registry ────────────────────────────────────────────────────
# The e-commerce agent serves several Shopify stores from one deployment. Each store's
# Admin token stays here; the browser only ever sends the public domain key.
# A store whose token was not supplied is simply left out, so this stays safe before
# the second store's credentials exist.
STORE2_KEY="${3:-}"
STORE2_DOMAIN="${4:-}"
STORE2_TOKEN="${5:-}"
STORE2_CLIENT_ID="${6:-}"
STORE2_CLIENT_SECRET="${7:-}"
# Public key of the default store (its site domain). Overridable from the environment.
STORE_KEY="${STORE_KEY:-brandspoint.ae}"

REGISTRY=""
REG_SEP=""

# Append one store to the JSON registry. A store is included only if it has either a
# static Admin token or a complete client ID + secret pair, so a half-configured store
# can never end up in .env and break the agent.
add_store() {
  key="$1"; domain="$2"; token="$3"; cid="$4"; csecret="$5"
  if [ -z "$key" ] || [ -z "$domain" ]; then
    return 0
  fi
  if [ -n "$token" ]; then
    REGISTRY="${REGISTRY}${REG_SEP}\"${key}\":{\"domain\":\"${domain}\",\"token\":\"${token}\"}"
    REG_SEP=","
  elif [ -n "$cid" ] && [ -n "$csecret" ]; then
    REGISTRY="${REGISTRY}${REG_SEP}\"${key}\":{\"domain\":\"${domain}\",\"clientId\":\"${cid}\",\"clientSecret\":\"${csecret}\"}"
    REG_SEP=","
  fi
}

if [ -n "$STORE_URL" ] && [ -n "$ACCESS_TOKEN" ]; then
  add_store "$STORE_KEY" "$STORE_URL" "$ACCESS_TOKEN" "" ""
fi
add_store "$STORE2_KEY" "$STORE2_DOMAIN" "$STORE2_TOKEN" "$STORE2_CLIENT_ID" "$STORE2_CLIENT_SECRET"

if [ -n "$REGISTRY" ]; then
  upsert SHOPIFY_STORES "{$REGISTRY}"
  upsert SHOPIFY_DEFAULT_STORE "$STORE_KEY"
  COUNT="$(printf '%s' "$REGISTRY" | grep -o '"domain"' | wc -l | tr -d ' ')"
  echo "Multi-store registry written: ${COUNT} store(s)"
else
  echo "No store registry written (no complete store credentials)"
fi

# Also expose each BRAND LOVERS value as its own key, so other tooling running on
# this server (scripts, editors, ad-hoc jobs) can read them without parsing JSON.
# .env is mode 600 and git-ignored; nothing is printed to the log.
upsert BRANDLOVERS_CLIENT_ID "$STORE2_CLIENT_ID"
upsert BRANDLOVERS_CLIENT_SECRET "$STORE2_CLIENT_SECRET"
upsert BRANDLOVERS_STORE_URL "$STORE2_DOMAIN"
upsert BRANDLOVERS_ACCESS_TOKEN "$STORE2_TOKEN"

# Theme Access password (shptka_...). Lets tooling on this server pull and push the
# storefront theme without the app's write_themes scope. Optional: the key is only
# written when a value is supplied, so an unset secret leaves .env untouched.
upsert SHOPIFY_THEME_TOKEN "$THEME_TOKEN"
upsert SHOPIFY_THEME_STORE "${STORE2_DOMAIN:-brandloversofficial.myshopify.com}"
# Used only to verify Shopify webhook signatures (X-Shopify-Hmac-Sha256).
upsert SHOPIFY_CLIENT_SECRET "$SHOPIFY_APP_SECRET"

echo "Shopify credentials written to .env"
