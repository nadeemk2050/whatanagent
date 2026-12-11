# 🟢 WhatsApp Web — Features, Rules & Logs

The WhatsApp Web client is a [Baileys](https://github.com/WhiskeySockets/Baileys) multi-device
connection that runs inside the server (`waWebClient.js`). It is the live WhatsApp account the app
uses to read chats, send replies, run the customer AI, and deliver the boss's messages/reminders.

---

## 1. Architecture

```
WhatsApp phone  ⇄  Baileys socket (initWaWeb)
                       │
        ┌──────────────┼───────────────────────────────┐
        │              │                               │
  live events     in-memory store                 persistence
  (sock.ev.on)    waWebState.chats / contacts    Firestore (session + history vault)
```

- `initWaWeb(db)` — boots the socket, restores session/history/knowledge, registers all event
  handlers, and reconnects on close.
- `upsertMessageToChat(msg)` — the single place a message is folded into its chat (dedupe, sort,
  `lastMessage`/`timestamp`, unread count, 200-message window, raw-media cache).
- Session auth files live in `auth_info_baileys/` and are also synced (gzip + encrypted v2) to
  Firestore chunks, so a fresh server can restore without re-scanning the QR.

### Event handlers registered in `initWaWeb`

`creds.update`, `connection.update`, `messaging-history.set`, `contacts.set/upsert/update`,
`chats.phoneNumberShare`, `groups.upsert/update`, `chats.set/upsert`, `messages.upsert`,
`messages.delete`, `chats.delete`, `chats.update`.

---

## 2. Features

- 🟢 **Live chat list & threads** in the dashboard's WhatsApp Web section, with unread counts and
  an SSE push (`/api/wa-web/events`) so a new message appears immediately, not on the next poll.
- 📥 **Paginated history** — first page = last 7 days (min 50, max 1000); older pages on demand via
  `?before=<ts>` (egress saver).
- 🖼️ **Media** — images, documents, audio, stickers; on-demand download
  (`/api/wa-web/download-media`, kept open so `<img>` works without a token).
- 🎙️ **Voice-note transcription** — incoming and owner audio is transcribed and shown inline.
- 💬 **Send messages** to any chat; humanised multi-bubble replies with typing indicators.
- 🤖 **AI auto-reply** with the Contact Brain, per-contact pause/active state, groups, and the
  Office Control gate (emergency stop, limits, hours, draft/alert modes).
- 👥 **Groups** — only answered when explicitly allowed (or when scope is `groups_only`), with
  group etiquette and `NO_REPLY` support.
- 🔗 **LID resolution** — learns LID → real phone mappings from message keys, contact shares and
  seeds, so numbers display correctly.
- 🗄️ **Permanent history vault** — chats persisted to Firestore with a compact chat index and a
  one-time full-archive enrichment, so years of history stay visible without re-reading everything.
  Each chat keeps up to `WA_CHAT_MESSAGE_CAP` messages in memory (default **2000**, override on the
  VPS); each vault document is trimmed to an 850 KB byte budget so it never hits Firestore's hard
  1 MiB per-document limit. The AI prompt only receives the recent tail
  (`WA_PROMPT_TRANSCRIPT_MESSAGES`, default 120) so raising the history cap never inflates token cost.
- 🧾 **Chat actions** — clear / delete chat, delete single message.

---

## 3. REST endpoints (`index.js`)

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/wa-web/status` | Open (status probe / QR) |
| `GET` | `/api/wa-web/events` | SSE stream - pushes `{type:'message', jid, id, fromMe, timestamp}` the moment a live message arrives. `EventSource` sends the admin token as `?token=` |
| `GET` | `/api/wa-web/chats` | Chat list |
| `GET` | `/api/wa-web/messages?jid=&before=&limit=` | Paginated messages |
| `GET` | `/api/wa-web/download-media?jid=&msgId=` | Open (media for `<img>`) |
| `GET` | `/api/wa-web/archive/search?q=` | Global archive search |
| `POST` | `/api/wa-web/send` | `{ to, message }` |
| `POST` | `/api/wa-web/draft-reply` | Draft a reply (no send) from an instruction/voice |
| `POST` | `/api/wa-web/logout` | Log out / clear session |
| `GET` | `/api/wa-web/sync-stats`, `POST /force-sync` | Sync statistics / force sync |
| `POST` | `/api/wa-web/message/delete`, `/chat/clear`, `/chat/delete` | Cleanup |
| `POST` | `/api/wa-web/contact/link-phone`, `/contact/toggle-ai` | Contact helpers |
| `GET/POST` | `/api/wa-web/manager…`, `/api/wa-web/ai-chain` | AI-manager / chain info |

All routes except `/status` and `/download-media` are behind the WhatsApp/Boss admin guard
(`makeAdminGuard({ label: 'wa-web' })`). The SSE route accepts the token as `?token=` (EventSource
cannot set headers) and is excluded from the brute-force IP lockout, because an auto-retrying
stream must never lock the owner out.

### Admin guard behaviour (important)

- If `ADMIN_TOKEN` **is set**: the browser must send `x-admin-token` (the dashboard stores it in
  `localStorage['wat_admin_token']` and prompts once on `401`). This is enforced as before.
- If `ADMIN_TOKEN` **is not set**: the guard now **stays open** and logs a warning, instead of
  returning `503`. Previously a missing token made every chat/message call fail while the open
  `/status` endpoint still showed "connected" — which looked exactly like "live messages stopped
  updating". Set `ADMIN_TOKEN` in the server environment to lock these routes down.

---

## 4. Auto-reply pipeline (order of checks in `messages.upsert`)

1. Fold the message into the chat (`upsertMessageToChat`) and auto-transcribe audio.
2. AlignTasks staff replies (`DONE` / `ON IT` / `SNOOZE`) are handled first.
3. Fetch-group tasks captured (before any scope check).
4. Contact Book auto-fill (debounced).
5. Parse content; skip empty/protocol noise.
6. Identify the **boss** (jid-aware). Boss messages bypass pause/handover/cooldown.
7. **Auto-reply gate:** non-boss messages are skipped when customer auto-reply is off; the boss is
   always allowed through.
8. AI-pause check, human-handover keywords, cooldown.
9. Conditional AlignTask replies and Reminder replies (suppress the normal bot when handled).
10. Boss branch (passcode / relay / reminder / executive command).
11. Customer branch: Contact Brain → Office Control gate → generate → rule-book/script fix →
    language lock → `NO_REPLY` / `ESCALATE` / draft → humanised send → office bookkeeping.

---

## 5. Rules applied to replies (saved rule sets)

- **Rule Book** (`appData/rules`, injected via `ruleBookText('wa')`) — app-wide rules. The primary
  one is **never reply in Devanagari Hindi script; use Roman Hindi/Urdu** (`romaniseScript`).
- **Language lock** — the Contact Brain's language wins over the model's drift
  (`ensureReplyLanguage`); the incoming message's detected language drives the directive.
- **New-contact playbook** — unsaved first-time enquiries are politely asked for name, company,
  country and business activity (`newContactPrompt` or the default playbook), unless family/group.
- **Business Data Tank** — a business enquiry injects the tank as the only source of truth for
  company facts, rates, capacity, etc.; missing figures are never invented.
- **Contact Brain** — per-contact personality, relationship (family vs business), learned style,
  and persona blending, plus `silent` / `alert_only` / `draft_only` modes.
- **Group etiquette** — short, natural, answer the latest message, or `NO_REPLY`.
- **Humanised pacing** — 1–3 short bubbles with typing indicators; optional longer first pause.

---

## 6. Persistence & session

- Auth: `auth_info_baileys/` on disk + Firestore chunks (`waWebSessionChunks`), v2 gzip+encrypted
  when `WA_SESSION_KEY` is present. A restart restores the session so no QR re-scan is needed.
- History: Firestore `waWebChatHistory` vault with a compact chat index; boot restores only the
  newest chats' messages, older chats hydrate on demand. Each chat keeps up to
  `WA_CHAT_MESSAGE_CAP` messages in memory (default 2000, max 10000) and each vault document is
  trimmed to an 850 KB byte budget (Firestore's per-document limit is 1 MiB). AI prompts only take
  the recent tail (`WA_PROMPT_TRANSCRIPT_MESSAGES`, default 120).
- Knowledge base: `appData/waWebKnowledgeBase` (auto-reply settings, rules, boss config, etc.).
- Boss session: `appData/waWebBossAuth` (8h sliding idle window).

---

## 7. Logs (what to watch)

```bash
sudo journalctl -u whatanagent -f
```

| Tag | Meaning |
| --- | --- |
| `[WA-WEB] 🟢 WhatsApp Web connected successfully!` | Socket is live |
| `[WA-WEB] Connection closed (code: …)` | Disconnect (watch `connectionReplaced`/`440`) |
| `[WA-WEB HISTORY] Syncing: …` | History sync progress |
| `[WA-WEB AUTO-REPLY] Generating AI reply for: …` | Customer reply started |
| `[WA-WEB AUTO-REPLY] 🟢 Successfully Auto-replied …` | Reply sent |
| `[WA-WEB AUTO-REPLY] Error processing message: …` | Pipeline error for one message |
| `[WA-WEB BOSS] Message from Boss …` | Boss inbound handled |
| `[WA-WEB MULTIMODAL] 📥 Downloaded … / 🗜️ Downscaled …` | Media processed |
| `[WA-WEB RULEBOOK] 🔤 Devanagari detected …` | Script guard converted the reply |
| `[WA-WEB BRAIN] …` | Contact Brain decisions (silent/draft/escalate) |
| `[WA-WEB] Live message deletion / chat deletion / chats.update` | Live sync from the phone |
| `[WA-WEB LIVE] in: <jid> fromMe=<bool> type=<notify/app…>` | Every inbound upsert — use this to confirm the phone's messages actually reach the server |

---

## 8. Troubleshooting

- **"WhatsApp Web is slow / live messages don't arrive / last half hour isn't updating."**
  1. Check `[WA-WEB] 🟢 connected` is still present; if you see `connectionReplaced`/`440`, a second
     instance owns the session — stop it (run only the VPS copy). If `[WA-WEB LIVE] in: …` lines stop
     appearing while you send from the phone, the server is not receiving — that is almost always a
     second instance (local `node index.js` or an old Railway deploy) sharing the same WhatsApp session.
  2. Check the browser actually receives chat/message data (Network tab → `/api/wa-web/chats`
     returns `200`). If it returns `503`/`401`, that is the admin guard. With `ADMIN_TOKEN` unset it
     now returns `200` (soft guard); with it set, save the token in the dashboard once.
  3. Confirm the client is not mid history-sync after a restart (large accounts take a while).
  4. Live deletions/chat updates from the phone now propagate again — the handlers had been
     registered inside the `catch` block and never ran (fixed — see §9).
- **"Boss orders from WhatsApp don't get a reply."** See `BOSS_AI.md` §8 — boss handling no longer
  depends on the customer auto-reply toggle.
- **QR needed after deploy.** Only happens if the encrypted session could not be restored (missing
  `WA_SESSION_KEY` / cleared chunks); otherwise the session restores automatically.
- **Media won't open later.** WhatsApp media links expire; media is archived on arrival. A document
  not fetched when it arrived cannot be fetched weeks later.

---

## 9. Recent fixes (this change)

- **Live messages are pushed, not polled.** The dashboard used to refresh the open chat on every
  3rd 6-second status poll (≈18s) and the chat list every 5th (≈30s), so messages looked badly
  delayed. A Server-Sent Events stream (`/api/wa-web/events`) now pushes every live
  `messages.upsert` (`fromMe` included) and the browser refreshes just that chat within ~250ms.
  Polling remains as a slower fallback (30s chat / 60s list) when the stream is unavailable.
- **Slow synchronous stats removed.** `calculateSyncStats()` used to `JSON.stringify` the whole
  chat store (messages + thumbnails) and up to 1000 raw media messages on every 10s dashboard
  poll, blocking the socket event loop. It is now cached for 15s and uses cheap byte estimates.
- **History sync no longer freezes the socket.** `messaging-history.set` processes contacts and
  messages in chunks with `setImmediate` yields, so live messages keep flowing during a large
  post-restart replay.
- **One socket only.** A stale socket's `close` handler could start a second socket while a newer
  one was already connected, producing `connectionReplaced` (440) loops that made messages stop.
  Each socket is now generation-guarded, and a new init ends the previous socket first.
- **Unread badge no longer inflates** when WhatsApp redelivers the same message after reconnect.
- **Broken chat-header buttons implemented.** `Mark as Boss`, `Link Phone`, `Edit Name`,
  `Clear Chat`, `Delete Chat` and the per-message delete button referenced functions that did not
  exist (ReferenceError). They now call the existing contact/chat/message APIs.
- **Ribbon fixed.** `All-Time History` was never updated (always `0 msgs`); the fake hard-coded
  Mbps meter was replaced with a real chat counter and a live/offline socket card.
- **Stale-message race fixed.** Switching chats while a messages fetch was in flight could paint
  the previous chat's messages into the newly opened chat. Responses are now discarded when
  `waWebCurrentJid` changed, and concurrent poll fetches are de-duplicated.
- **Chat rows with apostrophes in the name** no longer throw on click (values moved to `data-*`
  attributes instead of being interpolated into the `onclick` JS string).
- **Message cap raised.** The hard-coded 200-message window per chat (which made the dashboard
  "forget" older messages) is now `WA_CHAT_MESSAGE_CAP`, default **2000** (max 10000). AI prompts
  stay bounded via `WA_PROMPT_TRANSCRIPT_MESSAGES` (default 120) and vault documents are trimmed
  to an 850 KB budget to respect Firestore's 1 MiB document limit.
- **LID vs phone chat split — messages hidden in the other copy.** The same person could exist as two
  chat entries (one `<lid>@lid`, one `<phone>@s.whatsapp.net`). A message sent from the phone landed
  under one id while the dashboard had the other open, so it looked like it never arrived. The chat
  list now collapses LID/phone copies of the same number into **one row**, and the message reader
  **merges** messages from every copy (de-duplicated by message id). `waChatAliasKey()` is the single
  place that decides identity (groups never merge).
- **Inbound diagnostic log.** Every live `messages.upsert` now logs `[WA-WEB LIVE] in: <jid> fromMe=…
  type=…`, so the server log proves whether the phone's messages are arriving at all (see §8).
- **Live phone→server sync restored.** `messages.delete`, `chats.delete` and `chats.update` were
  registered inside the `catch (err)` block of `initWaWeb`, so they only ever ran when init *failed*
  — in normal operation deletions/chat updates from the phone never reached the dashboard. They are
  now registered in the `try` block with the other handlers.
- **Admin guard no longer blacks out the WhatsApp Web section** when `ADMIN_TOKEN` is unconfigured
  (soft guard + warning). Enforced normally when the token is set.
- **Boss is always handled** even when customer auto-reply is off (gate moved inside the loop).
