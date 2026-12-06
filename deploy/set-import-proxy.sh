#!/usr/bin/env bash
# Read the proxy URL and optional host list from stdin, two lines:
#   http://user:pass@proxy-host:port
#   dwatson.pk,caretobeauty.com,drnutrition.com
# Credentials are read from stdin, never from command-line arguments.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

IFS= read -r PROXY_URL || true
IFS= read -r PROXY_HOSTS || true

if [ -z "$PROXY_URL" ]; then
  echo "No proxy URL provided; .env was not changed." >&2
  exit 1
fi

case "$PROXY_URL" in
  http://*|https://*) ;;
  *)
    echo "Proxy URL must start with http:// or https://" >&2
    exit 1
    ;;
esac

if [[ "$PROXY_URL" =~ [[:space:]] ]]; then
  echo "Proxy URL must not contain spaces." >&2
  exit 1
fi

if [[ -n "$PROXY_HOSTS" && ! "$PROXY_HOSTS" =~ ^[a-zA-Z0-9.,-]+$ ]]; then
  echo "Invalid host list; use comma-separated hostnames." >&2
  exit 1
fi

tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX")
trap 'rm -f "$tmp"' EXIT

if [ -f "$ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      CATALOG_IMPORT_PROXY=*|CATALOG_IMPORT_PROXY_HOSTS=*) ;;
      *) printf '%s\n' "$line" >> "$tmp" ;;
    esac
  done < "$ENV_FILE"
fi

{
  printf 'CATALOG_IMPORT_PROXY="%s"\n' "$PROXY_URL"
  if [ -n "$PROXY_HOSTS" ]; then printf 'CATALOG_IMPORT_PROXY_HOSTS="%s"\n' "$PROXY_HOSTS"; fi
} >> "$tmp"

chmod 600 "$tmp"
mv -f "$tmp" "$ENV_FILE"
trap - EXIT
echo "Import proxy written to .env"
