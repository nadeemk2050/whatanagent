#!/usr/bin/env bash
# Read the domain, preview domain, username and application password from stdin,
# one per line. Do not pass credentials in command-line arguments.
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/whatanagent}"
ENV_FILE="$APP_DIR/.env"

IFS= read -r WP_DOMAIN
IFS= read -r WP_PREVIEW
IFS= read -r WP_USER_VAL
IFS= read -r WP_PASS_VAL
WP_PASS_VAL="${WP_PASS_VAL//[[:space:]]/}"

if [[ ! "$WP_DOMAIN" =~ ^[a-zA-Z0-9.-]+$ ]] ||
   [[ -n "$WP_PREVIEW" && ! "$WP_PREVIEW" =~ ^[a-zA-Z0-9.-]+$ ]] ||
   [[ ! "$WP_USER_VAL" =~ ^[a-zA-Z0-9_.@[:space:]-]+$ ]] ||
   [[ ! "$WP_PASS_VAL" =~ ^[a-zA-Z0-9]{24}$ ]]; then
  echo "Invalid WordPress settings; .env was not changed." >&2
  exit 1
fi

tmp=$(mktemp "$ENV_FILE.tmp.XXXXXX")
trap 'rm -f "$tmp"' EXIT

if [ -f "$ENV_FILE" ]; then
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      WP_BASE_URL=*|WP_USER=*|WP_APP_PASSWORD=*) ;;
      WP_PREVIEW_URL=*)
        if [ -z "$WP_PREVIEW" ]; then printf '%s\n' "$line" >> "$tmp"; fi ;;
      *) printf '%s\n' "$line" >> "$tmp" ;;
    esac
  done < "$ENV_FILE"
fi

{
  printf 'WP_BASE_URL="https://%s"\n' "$WP_DOMAIN"
  if [ -n "$WP_PREVIEW" ]; then printf 'WP_PREVIEW_URL="https://%s"\n' "$WP_PREVIEW"; fi
  printf 'WP_USER="%s"\n' "$WP_USER_VAL"
  printf 'WP_APP_PASSWORD="%s"\n' "$WP_PASS_VAL"
} >> "$tmp"
chmod 600 "$tmp"
mv -f "$tmp" "$ENV_FILE"
trap - EXIT
echo "WordPress credentials written to .env"
