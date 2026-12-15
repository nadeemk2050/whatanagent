# Storefront AI Search — VPS setup guide

Search assistant for `brandloversofficialpk.com`, running as a module of the existing
WhatAnAgent server on the Tencent VPS (`storefrontSearch.mjs`, wired in `index.js`).

## What it does

- `GET/POST /api/storefront/ai-search?q=...&limit=8` — text search.
  Normalises → cache → Roman Urdu/Urdu/typo dictionary → local catalog index
  (typo tolerant) or Shopify `/search/suggest.json` → optional Qwen rewrite →
  cache → SQLite log. Answers within ~3 seconds; every response has `fallback`.
- `POST /api/storefront/click` — click tracking (`{query, productId}`), no personal data.
- `POST /api/storefront/voice-search` — multipart field `audio` (≤ 8 MB), transcribed
  with the existing `transcribeAudioBuffer` (Qwen ASR / Gemini) then searched.
- `GET /health` — uptime, cache hit-rate, catalog sync age, daily AI cost, DB mode.
- Admin (requires `x-admin-token: $ADMIN_TOKEN`):
  - `GET  /api/storefront/search/health|stats|report|log|synonyms|pending`
  - `POST /api/storefront/search/synonyms` (`{term, canonical, lang}`)
  - `DELETE /api/storefront/search/synonyms?term=...`
  - `POST /api/storefront/search/pending/:id/approve|reject`
  - `POST /api/storefront/search/sync` — pull the catalog from Shopify Admin now.
- Data: `data/storefront-search/search.db` (SQLite WAL; in-memory fallback if
  `node:sqlite` is missing). Tables: `queries`, `synonyms`, `pending_changes`,
  `products`, `meta`.
- Background catalog sync every 5 minutes (Shopify Admin API, paginated).
- Daily AI cost cap: Qwen rewrite calls stop above `SEARCH_DAILY_COST_CAP_USD` and
  search falls back to dictionary + catalog index.

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `SHOPIFY_STORES` / `SHOPIFY_STORE_URL` + `SHOPIFY_ACCESS_TOKEN` | existing | Admin API token for catalog sync |
| `STOREFRONT_SEARCH_BASE` | `https://brandloversofficialpk.com` | fallback suggest endpoint |
| `STOREFRONT_ALLOWED_ORIGINS` | brandloversofficialpk.com, www, localhost | CORS allowlist |
| `SEARCH_ENABLED` | `true` | `false` → all public searches return `fallback:true` |
| `SEARCH_AI_ENABLED` | `true` | `false` → dictionary + index only |
| `SEARCH_VOICE_ENABLED` | `true` | `false` → voice endpoint returns `fallback:true` |
| `SEARCH_DAILY_COST_CAP_USD` | `1.0` | paid model calls stop above this |
| `SEARCH_CACHE_TTL_MS` | `3600000` | result cache TTL |
| `SEARCH_CACHE_MAX` | `2000` | LRU entries |
| `SEARCH_SYNC_INTERVAL_MS` | `300000` | catalog sync interval |
| `SEARCH_CATALOG_SYNC` | `true` | `false` disables background sync |
| `SEARCH_RATE_LIMIT_PER_MIN` | `60` | in-app limit per IP |
| `SEARCH_VOICE_RATE_LIMIT_PER_MIN` | `6` | in-app limit per IP |

Keys stay in environment variables only (`QWEN_API_KEY` / `DASHSCOPE_API_KEY` are
already used by the existing agent).

## Process manager

The app already runs under systemd via `deploy/whatanagent.service`. If you use PM2:

```bash
pm2 start index.js --name whatanagent --time
pm2 save && pm2 startup
pm2 logs whatanagent --lines 50
```

## Reverse proxy / HTTPS

- **Caddy (current)**: add a rate-limit / host block if you split the API onto a
  subdomain; the existing `deploy/Caddyfile` already terminates HTTPS for the app.
- **Nginx**: see `deploy/storefront-search/nginx-search.conf` (`limit_req_zone` for
  search and voice, body caps, 404 for `/api/storefront/search/` on the public host).
- HTTPS is required for the browser mic (`MediaRecorder`).

## Firewall / hardening checklist

- Only 22 (SSH key-only), 80, 443 open: `ufw allow 22,80,443/tcp && ufw enable`.
- `fail2ban` jails for `sshd` and Nginx abuse.
- App runs as a non-root user; dependencies pinned via `package-lock.json`.
- Nightly backup of `data/storefront-search/search.db` and logs:
  `tar -czf backups/storefront-search-$(date +%F).tar.gz data/storefront-search`.

## Region checks (do once on the VPS)

```bash
curl -sS -o /dev/null -w 'dashscope %{http_code} %{time_total}s\n' \
  https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models
curl -sS -o /dev/null -w 'gemini %{http_code} %{time_total}s\n' \
  https://generativelanguage.googleapis.com/
curl -sS -o /dev/null -w 'storefront %{http_code} %{time_total}s\n' \
  'https://brandloversofficialpk.com/search/suggest.json?q=lipstick&resources[type]=product'
```

If DashScope or Gemini is blocked/slow from the region, set `QWEN_BASE_URL` to the
nearest working endpoint (e.g. the Beijing/Singapore variant) and report it.

## Theme fallback contract

The storefront script should:

1. `fetch('/api/storefront/ai-search?q=...')` with a 3 second `AbortController` timeout.
2. If the request fails, returns `fallback:true`, or returns zero results, run the
   normal Shopify search (`/search?q=...` or `/search/suggest.json`) as before.
3. Never block the header search on the API response.

## Agent integration

The optimisation agent can call `readQueryLog()` / `getWeeklyReport()` from
`storefrontSearch.mjs` (read-only). It may only add proposals to
`pending_changes`; nothing touches Shopify or the synonym dictionary until an
admin approves it via `/api/storefront/search/pending/:id/approve`.
