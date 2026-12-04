# 👑 Boss AI — Features, Rules & Logs

Boss AI is the owner's private command brain. It lets Mr. Nadeem run the whole app from
**WhatsApp (voice or text)** or from the installable **Boss AI — Live Orders** page, using the
exact same prompt, the same AI engines and the same action executor.

Everything in this file describes code that already exists in the repo — it is an operator
reference, not a plan.

---

## 1. Two front doors, one brain

| Front door | Entry point | Code path |
| --- | --- | --- |
| WhatsApp (his own number / self-chat) | `messages.upsert` in `waWebClient.js` | boss branch → `buildBossExecPrompt()` → `generateWaWebAutoBotReply(..., overridePrompt)` → `executeBossActionBlocks()` |
| Dashboard PWA (`/boss`) | `POST /api/boss-chat` in `index.js` | `runDashboardBossCommand()` → same three helpers |

- Page: `public/boss/index.html` (installable PWA, `public/boss/manifest.webmanifest`, `sw.js`).
- The dashboard and the WhatsApp number share the same **boss memory** (`appData/bossBrain`) and
  the same **boss orders audit trail** (`appData/bossOrders`), so a command given from either
  place is remembered by the other.

### Boss identification (WhatsApp side)

A message is treated as a boss message when the sender matches any of:

- `cleanSenderPhone === '128046178803746'` (own LID for "message yourself"),
- phone ends with `529244592`,
- the configured `bossPhone` / `bossKnowledge.bossPhone` (default `+971529244592`),
- the resolved real phone (LID → phone) matches any of the above.

The boss bypasses: AI-pause, human-handover keywords, and the auto-reply cooldown. Boss messages
are handled **even when customer auto-reply is switched off** (see the gate note in §7).

---

## 2. Authentication / passcode

- The boss verifies **once** with a secret passcode (typed, or spoken inside a voice note).
- Passcode priority: `BOSS_PASSCODE` env var **>** stored `bossPasscode` **>** built-in default.
- The session is a **sliding 8-hour idle window**: every boss message extends it.
- Verification is persisted to Firestore `appData/waWebBossAuth`, so a deploy or restart never
  forces re-verification while the window is still valid.
- Wrong passcodes trigger a temporary lockout. The challenge message never reveals the token.

If the passcode is changed in the environment (`BOSS_PASSCODE`), that value always wins and a copy
is never persisted to the database.

---

## 3. What the boss can do (features)

- 🎙️ **Voice orders** — voice notes are transcribed, then executed like text.
- 💬 **Send WhatsApp messages** to any contact/number on his command (relay).
- ⏰ **Reminders** — "remind me in 30 minutes / at 4 pm: …", delivered through the live session.
- 🗓️ **Scheduled tasks** — one-off sends, template sends, AI tasks, WhatsApp-Web sends, list/cancel.
- 📋 **AlignTasks** — add / list / done, aligned to a real staff member or as "General".
- 📇 **Contact Book** — save / update / delete contacts (name required for a new contact).
- 🥇 **Gold Market** — spot price, alerts, events (via `goldAgent.mjs` `goldBossAction`).
- 🪐 **Antigravity VPS Engine** — dispatch a task to a repo from WhatsApp.
- ⚙️ **Change any rule / setting** — rules, instructions, greetings, products, FAQs, keywords,
  cooldown, AI model, reply scope, his own name/phone/passcode, media AI, new-contact behaviour,
  pause/resume contacts, and the **business bot knowledge**.
- 📊 **Live data questions** — real contacts/chats/stats, websites (SEO agent), gold events,
  recent boss orders, and the live app sitemap/URLs.

### Action tags the model must emit (hidden in the reply)

| Tag | Purpose |
| --- | --- |
| `[SENDMSG: <phone> \| <message>]` | Send a WhatsApp message |
| `[SAVE_CONTACT: <phone> \| <name>]` | Legacy save contact |
| `[CONFIG: {json}]` | Change chat-bot settings/knowledge |
| `[BUSINESS: {json}]` | Change business-bot (Meta knowledge) fields |
| `[TASK: {json}]` / `[TASKCANCEL: {json}]` / `[TASKLIST]` | Schedule / cancel / list tasks |
| `[ALIGNTASK: {json}]` | AlignTasks add / list / done |
| `[CONTACT: {json}]` | Contact Book upsert / delete |
| `[GOLD: {json}]` | Gold action |
| `[ANTIGRAVITY: {json}]` | Dispatch an Antigravity task |

Nothing is sent or changed unless the matching tag is present. Model-written "success" claims are
stripped; only real execution results reach the boss (`stripBossClaimedResults`).

---

## 4. Rule sets saved by us (configuration)

### Chat-bot keys (`BOSS_CONFIG_KEYS`)

`rules`, `rulesAppend`, `systemPromptInstructions`, `customKnowledgeText`, `knowledgeAppend`,
`greetingTemplate`, `humanHandoverKeywords`, `productsCatalog`, `faqs`, `faqAppend`,
`cooldownSeconds`, `autoReplyEnabled`, `autoReplyScope`, `aiModel`, `mediaAiMode`,
`mediaAiAllowed`, `mediaAiReply`, `newContactReplyEnabled`, `newContactPrompt`, `bossPhone`,
`bossPasscode`, `bossName`, `pausedContacts`.

### Business-bot keys (`BOSS_BUSINESS_KEYS`) — stored in `appData/knowledge`

`systemPromptInstructions`, `customKnowledgeText`, `companyProfile`, `timings`,
`locationAndBranches`, `products`, `logistics`, `customRules`, `onboardingPrompt`, `brandVoice`,
`fallbackAction`, `googleMapsLink`, `productsCatalog`, `faqs`, `bossCode`, `bossNumber`,
`bossKnowledge`, `bossDataRules`, `bossAddress`, `bossLanguage`, `bossTone`.

### Where the boss's own rules live

- `appData/waWebKnowledgeBase` — the WhatsApp-Web brain, including `bossKnowledge`
  (permanent boss orders & instructions), `bossPhone`, `bossPasscode`.
- `appData/bossBrain` — last 500 boss/AI turns (behavioral memory).
- `appData/bossOrders` — audit trail of every executed order (config, business, tasks, AlignTasks,
  contacts, gold, Antigravity, dashboard commands).
- `appData/bossAuth` — legacy Meta-flow verification (the WhatsApp-Web flow uses `waWebBossAuth`).

---

## 5. Model routing

- Text is written by **Qwen 3.8 Flash** by default (cheapest capable engine).
- The dashboard model picker offers: Qwen 3.8 Flash, DeepSeek V4.1 Flash, GLM 5.3 Flash,
  GLM 5.3 flagship, GPT-6 Luna (OpenRouter) — `GET /api/boss-chat/models`.
- **Gemini 3.8 Flash is media-only** (PDFs/audio/images). It is deliberately not offered for text.
- All ids come from `aiProviders.mjs`; stored ids are passed through `normaliseModelId()`.
- Boss replies use a larger output cap than customer replies (`Math.max(2500, waReplyMaxTokens())`).

---

## 6. Endpoints

| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/boss`, `/boss/` | Boss AI PWA shell |
| `POST` | `/api/boss-chat` | `{ text }` or `{ audioBase64, mimeType }`, optional `{ model }` |
| `GET` | `/api/boss-chat/models` | Model catalogue + default |

Both API routes sit behind the WhatsApp/Boss admin guard (`makeAdminGuard({ label: 'wa-web' })`).
See §7 for the "token not configured" behaviour.

---

## 7. Logs (what to watch)

Server logs use clear prefixes. Tail them on the VPS:

```bash
sudo journalctl -u whatanagent -f
```

| Tag | Meaning |
| --- | --- |
| `[WA-WEB BOSS] Message from Boss (<jid>): "…"` | Boss message detected |
| `[WA-WEB BOSS] 🟢 Boss authenticated successfully.` | Passcode accepted |
| `[WA-WEB BOSS] Restored boss verification from Firestore …` | Session survived restart |
| `[WA-WEB BOSS CONFIG] Applied -> …` | `[CONFIG]` action applied |
| `[WA-WEB BOSS BUSINESS] Updated business bot knowledge: …` | `[BUSINESS]` action applied |
| `[BOSS DASHBOARD] 🖥️ Executed live order: "…"` | Dashboard command ran |
| `[BOSS DASHBOARD] Error: …` | Dashboard command failed (check AI keys/quota) |
| `[WA-WEB BOSS] Error executing boss command: …` | WhatsApp boss command failed |
| `[BOSS RAW REPLY] …` (index.js Meta path) | Legacy Meta boss reply debug |

---

## 8. Troubleshooting

- **"I send an order from WhatsApp and nothing comes back."**
  1. Confirm the sender is recognised as the boss (§1) — check the `[WA-WEB BOSS] Message from Boss`
     line in the logs.
  2. If the session expired, send the passcode again (silent after 8h idle).
  3. Boss handling is **not** blocked by the customer auto-reply toggle any more (fixed — see §9).
  4. If `[WA-WEB BOSS] Error executing boss command` shows a provider error, the AI key/quota is the
     problem, not the bot.
- **Dashboard/PWA says "Failed" or the buttons do nothing.**
  - If `ADMIN_TOKEN` is unset on the server the guard used to answer `503` and the PWA went dark.
    It now stays open (with a warning log) so the boss keeps working, but you should set
    `ADMIN_TOKEN` to lock it down.
  - If `ADMIN_TOKEN` is set, the browser stores it in `localStorage` (`wat_admin_token`) and the
    page prompts once on a `401`.
- **Two bots answering / flapping.** Only one process may own the WhatsApp session. Running the
  VPS and a local/Railway copy at the same time causes `connectionReplaced`; stop the extra one.

---

## 9. Recent fixes (this change)

- **Boss commands work while customer auto-reply is OFF.** The inbound WhatsApp boss branch used to
  live inside `if (autoReplyEnabled)`, so switching the customer bot off silently locked the boss
  out. Non-boss messages are now skipped at a dedicated gate; the boss is always handled.
- **Dashboard model picker is respected.** `runDashboardBossCommand` was passing the chosen model
  in the `mediaData` slot instead of the `targetModel` slot; the model is now passed correctly.
- **Boss/WhatsApp endpoints stay usable when `ADMIN_TOKEN` is not configured** (soft guard, logged).
  When `ADMIN_TOKEN` *is* set, the guard is enforced exactly as before.
