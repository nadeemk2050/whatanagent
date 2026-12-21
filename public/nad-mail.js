/* ============================================================================
   NAD Mail — Standalone Gmail-style Webmail & Installable PWA
   Talks directly to Cloudflare Worker + D1 (mail.alshaabalwaseem.com)
   ============================================================================ */
(function () {
  'use strict';

  const MAIL_API_PRIMARY = 'https://mail.alshaabalwaseem.com';
  const MAIL_API_FALLBACK = 'https://alshaab-mail.nadeemalsaham.workers.dev';
  let MAIL_API = MAIL_API_PRIMARY;

  const TOKEN_KEY = 'nad_mail_bearer_token';
  const ACCOUNTS_KEY = 'nad_mail_saved_accounts_v1';
  const SIG_PREFIX = 'nad_mail_sig_';
  const RAIL_KEY = 'nad_mail_rail_collapsed';

  // App state
  let me = null;
  let folder = 'inbox'; // 'inbox' | 'sent' | 'trash'
  let view = 'list';    // 'list' | 'reader' | 'db'
  let emails = [];
  let emailMap = Object.create(null);
  let selectedIds = new Set();
  let currentEmail = null;
  let unreadCount = 0;
  let searchQuery = '';
  let stats = null;
  let searchTimer = null;
  let pollTimer = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let shellMounted = false;
  let isLoading = false;

  // ---------- Storage Helpers ----------
  function lsGet(k, fallback) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? fallback : v;
    } catch (_) {
      return fallback;
    }
  }
  function lsSet(k, v) {
    try {
      if (v == null || v === '') localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    } catch (_) {}
  }

  function getToken() { return lsGet(TOKEN_KEY, ''); }
  function setToken(tok) { lsSet(TOKEN_KEY, tok || ''); }

  function getSavedAccounts() {
    try {
      const arr = JSON.parse(lsGet(ACCOUNTS_KEY, '[]'));
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }
  function saveAccountEntry(profile, token) {
    if (!profile || !profile.email || !token) return;
    const list = getSavedAccounts().filter((a) => a.email !== profile.email);
    list.unshift({
      email: profile.email,
      display_name: profile.display_name || profile.email.split('@')[0],
      is_admin: !!profile.is_admin,
      token: token,
      last_used: Date.now()
    });
    lsSet(ACCOUNTS_KEY, JSON.stringify(list.slice(0, 8)));
  }
  function removeSavedAccount(email) {
    const list = getSavedAccounts().filter((a) => a.email !== email);
    lsSet(ACCOUNTS_KEY, JSON.stringify(list));
  }

  function getSignature(email) {
    return email ? lsGet(SIG_PREFIX + email.toLowerCase(), '') : '';
  }
  function setSignature(email, sig) {
    if (!email) return;
    lsSet(SIG_PREFIX + email.toLowerCase(), sig || '');
  }

  // ---------- Formatting & DOM Helpers ----------
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  const AVATAR_COLORS = ['#0b57d0', '#c5221f', '#137333', '#b06000', '#7627bb', '#007b83', '#d01884', '#3c4043'];
  function avatarColor(str) {
    let h = 0;
    const s = String(str || 'N');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }
  function initials(str) {
    const clean = String(str || '?').replace(/<[^>]*>/g, '').replace(/["']/g, '').trim();
    const parts = clean.split(/[\s.@_-]+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase().slice(0, 2);
  }
  function senderShort(addr) {
    const raw = String(addr || '').trim();
    const m = raw.match(/^"?([^"<]+)"?\s*<([^>]+)>$/);
    if (m && m[1].trim()) return m[1].trim();
    const at = raw.indexOf('@');
    return at > 0 ? raw.slice(0, at) : (raw || 'Unknown');
  }
  function smartDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 10);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    }
    if (d.getFullYear() === now.getFullYear()) {
      return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: '2-digit' });
  }
  function stripHtml(html) {
    return String(html || '')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function snippetOf(m) {
    const txt = (m.body_text || stripHtml(m.body_html) || m.snippet || '').replace(/\s+/g, ' ').trim();
    return txt.slice(0, 110);
  }

  function showToast(msg, ms) {
    const el = document.getElementById('nmToast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 3000);
  }

  // ---------- Icons (clean inline SVGs) ----------
  const ICONS = {
    menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="20" height="20"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    compose: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 4h16v12l-3 4H7l-3-4V4Z"/><path d="M4 13h4l2 3h4l2-3h4"/></svg>',
    sent: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
    db: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>',
    reply: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>',
    forward: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="m15 17 5-5-5-5"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/></svg>',
    print: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
    install: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 3h7v7"/><path d="M10 14 21 3"/><path d="M21 14v7H3V3h7"/></svg>'
  };

  // ---------- API Client ----------
  async function api(path, opts, tokenOverride) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    const tok = tokenOverride !== undefined ? tokenOverride : getToken();
    if (tok) headers['Authorization'] = 'Bearer ' + tok;
    const reqOpts = Object.assign({}, opts, { headers });

    let res;
    try {
      res = await fetch(MAIL_API + path, reqOpts);
    } catch (netErr) {
      if (MAIL_API !== MAIL_API_FALLBACK) {
        MAIL_API = MAIL_API_FALLBACK;
        res = await fetch(MAIL_API + path, reqOpts);
      } else {
        throw new Error('Network error reaching mail server.');
      }
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------- Boot & PWA ----------
  function hideBoot() {
    const boot = document.getElementById('nmBoot');
    const app = document.getElementById('nmApp');
    if (boot) {
      boot.hidden = true;
      boot.style.display = 'none';
    }
    if (app) {
      app.hidden = false;
      app.style.display = '';
    }
  }

  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/nad-mail-sw.js', { scope: '/mail' }).catch(() => {
        navigator.serviceWorker.register('/nad-mail-sw.js').catch(() => {});
      });
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = document.getElementById('nmInstallBtn');
    if (btn) btn.hidden = false;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    const btn = document.getElementById('nmInstallBtn');
    if (btn) btn.hidden = true;
    showToast('NAD Mail installed on your device!');
  });

  async function triggerInstall() {
    if (!deferredInstallPrompt) {
      showToast('Use your browser menu → "Install app" or "Add to Home Screen".', 4000);
      return;
    }
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    const btn = document.getElementById('nmInstallBtn');
    if (btn) btn.hidden = true;
  }

  // ---------- Auth Screen ----------
  function renderAuth(errMsg) {
    shellMounted = false;
    stopPolling();
    const app = document.getElementById('nmApp');
    const saved = getSavedAccounts();
    const savedHtml = saved.length ? `
      <div class="nm-auth-saved">
        <div class="nm-auth-saved-label">Saved Mailboxes</div>
        ${saved.map((a) => `
          <button type="button" class="nm-saved-chip" data-switch-email="${esc(a.email)}">
            <span class="nm-avatar nm-avatar-sm" style="background:${avatarColor(a.email)}">${esc(initials(a.display_name || a.email))}</span>
            <span style="min-width:0;flex:1;">
              <div style="font-size:13.5px;font-weight:600;color:#1f1f1f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.display_name)}</div>
              <div style="font-size:12px;color:#6e7378;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.email)}</div>
            </span>
          </button>
        `).join('')}
      </div>
    ` : '';

    app.innerHTML = `
      <div class="nm-auth-page">
        <div class="nm-auth-card">
          <div class="nm-auth-brand">
            <img src="/nad-mail-icon.svg" alt="NAD Mail">
            <div class="nm-auth-brand-text">
              <h1>NAD Mail</h1>
              <span>@alshaabalwaseem.com</span>
            </div>
          </div>
          <p class="nm-auth-subtitle">Sign in with your mailbox address and password to access your inbox, sent mail, and admin tools.</p>
          <form id="nmLoginForm">
            <div class="nm-field">
              <label for="nmLoginEmail">Email address</label>
              <input id="nmLoginEmail" class="nm-input" type="email" value="${esc(saved[0] ? saved[0].email : 'info@alshaabalwaseem.com')}" autocomplete="username" required>
            </div>
            <div class="nm-field">
              <label for="nmLoginPass">Password</label>
              <div class="nm-pass-wrap">
                <input id="nmLoginPass" class="nm-input" type="password" autocomplete="current-password" required>
                <button type="button" class="nm-eye" data-toggle-pass="nmLoginPass" title="Show or hide password">👁️</button>
              </div>
            </div>
            <button id="nmLoginSubmit" class="nm-btn-primary" type="submit">Sign in</button>
            <div id="nmLoginErr" class="nm-auth-err">${esc(errMsg || '')}</div>
          </form>
          ${savedHtml}
        </div>
        <div class="nm-auth-foot">
          <a href="/admin.html">← Back to WhatAnAgent</a>
          <span>•</span>
          <a href="${esc(MAIL_API_PRIMARY)}" target="_blank" rel="noopener">Worker Portal ↗</a>
        </div>
      </div>
    `;

    hideBoot();

    app.querySelectorAll('[data-toggle-pass]').forEach((btn) => {
      btn.addEventListener('click', () => togglePassInput(btn.getAttribute('data-toggle-pass'), btn));
    });

    app.querySelectorAll('[data-switch-email]').forEach((btn) => {
      btn.addEventListener('click', () => switchAccount(btn.getAttribute('data-switch-email')));
    });

    const form = document.getElementById('nmLoginForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = (document.getElementById('nmLoginEmail').value || '').trim();
      const password = document.getElementById('nmLoginPass').value || '';
      const submitBtn = document.getElementById('nmLoginSubmit');
      const errEl = document.getElementById('nmLoginErr');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';
      errEl.textContent = '';
      try {
        const res = await api('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        }, '');
        const tok = res.token || '';
        setToken(tok);
        me = await api('/api/me', {}, tok);
        saveAccountEntry(me, tok);
        folder = 'inbox';
        view = 'list';
        currentEmail = null;
        selectedIds.clear();
        mountShell();
        await loadEmails(true);
        startPolling();
        handleUrlParams();
      } catch (err) {
        errEl.textContent = err.message || 'Sign in failed';
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Sign in';
      }
    });
  }

  function togglePassInput(id, btn) {
    const inp = document.getElementById(id);
    if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    if (btn) btn.textContent = show ? '🙈' : '👁️';
  }

  async function switchAccount(email) {
    const acct = getSavedAccounts().find((a) => a.email === email);
    if (!acct || !acct.token) {
      showToast('Session expired. Please sign in again.');
      renderAuth();
      return;
    }
    try {
      const profile = await api('/api/me', {}, acct.token);
      setToken(acct.token);
      me = profile;
      saveAccountEntry(me, acct.token);
      folder = 'inbox';
      view = 'list';
      currentEmail = null;
      selectedIds.clear();
      searchQuery = '';
      closeAccountMenu();
      mountShell();
      await loadEmails(true);
      showToast('Switched to ' + me.email);
    } catch (err) {
      if (err.status === 401) {
        removeSavedAccount(email);
        showToast('Saved session expired for ' + email + '. Please sign in again.');
        if (me) renderAccountMenu();
        else renderAuth('Session expired for ' + email);
      } else {
        showToast(err.message);
      }
    }
  }

  // ---------- Main Gmail Shell (Mounted ONCE per session) ----------
  function mountShell() {
    const app = document.getElementById('nmApp');
    if (lsGet(RAIL_KEY, '') === '1') app.classList.add('rail-collapsed');
    else app.classList.remove('rail-collapsed');

    const isAdmin = !!(me && me.is_admin);
    const avColor = avatarColor(me.email);
    const avText = initials(me.display_name || me.email);

    app.innerHTML = `
      <header class="nm-topbar">
        <div class="nm-topbar-left">
          <button type="button" id="nmMenuBtn" class="nm-icon-btn" title="Main menu" aria-label="Menu">${ICONS.menu}</button>
          <a href="/mail" class="nm-brand" title="NAD Mail">
            <img src="/nad-mail-icon.svg" alt="NAD Mail">
            <span class="nm-brand-name"><b>NAD</b> Mail</span>
          </a>
        </div>
        <div class="nm-search-wrap">
          <span class="nm-search-icon">${ICONS.search}</span>
          <input id="nmSearchInput" class="nm-search-input" type="search" placeholder="Search mail" autocomplete="off" value="${esc(searchQuery)}">
          <button type="button" id="nmSearchClear" class="nm-search-clear" title="Clear search" aria-label="Clear search">✕</button>
        </div>
        <div class="nm-topbar-right">
          <button type="button" id="nmInstallBtn" class="nm-install-btn" hidden>${ICONS.install}<span>Install app</span></button>
          <a href="/admin.html" class="nm-icon-btn" title="WhatAnAgent Dashboard" aria-label="Dashboard">${ICONS.external}</a>
          <button type="button" id="nmAvatarBtn" class="nm-avatar-btn" title="${esc(me.email)}" aria-label="Account">
            <span class="nm-avatar" style="background:${avColor}">${esc(avText)}</span>
          </button>
        </div>
      </header>

      <div id="nmAccountMenu" class="nm-account-menu" role="dialog" aria-label="Account menu"></div>
      <div id="nmDrawerBg" class="nm-drawer-bg"></div>

      <div class="nm-shell">
        <aside id="nmRail" class="nm-rail">
          <button type="button" id="nmComposeBtn" class="nm-compose-btn">
            ${ICONS.compose}
            <span class="nm-compose-label">Compose</span>
          </button>

          <nav class="nm-nav" aria-label="Mail folders">
            <button type="button" class="nm-nav-item active" data-folder="inbox">
              ${ICONS.inbox}
              <span class="nm-nav-label">Inbox</span>
              <span id="nmUnreadBadge" class="nm-nav-badge"></span>
            </button>
            <button type="button" class="nm-nav-item" data-folder="sent">
              ${ICONS.sent}
              <span class="nm-nav-label">Sent</span>
            </button>
            <button type="button" class="nm-nav-item" data-folder="trash">
              ${ICONS.trash}
              <span class="nm-nav-label">Trash</span>
            </button>
          </nav>

          ${isAdmin ? `
            <div class="nm-rail-divider"></div>
            <div class="nm-rail-section-label">Admin</div>
            <nav class="nm-nav">
              <button type="button" class="nm-nav-item" id="nmDbNavBtn">
                ${ICONS.db}
                <span class="nm-nav-label">Mailboxes DB</span>
              </button>
            </nav>
          ` : ''}

          ${!me.can_send ? `
            <div class="nm-rail-note">
              <b>Sending disabled:</b> add a free <code>RESEND_API_KEY</code> secret to the <b>alshaab-mail</b> Worker to enable outbound mail.
            </div>
          ` : ''}
        </aside>

        <main class="nm-main">
          <div id="nmToolbar" class="nm-toolbar"></div>
          <div id="nmContent" style="flex:1;min-height:0;display:flex;flex-direction:column;"></div>
        </main>
      </div>

      <button type="button" id="nmFab" class="nm-fab">${ICONS.compose}<span>Compose</span></button>

      <!-- Floating Compose Window -->
      <section id="nmComposeWin" class="nm-compose-win" aria-label="Compose email">
        <div id="nmComposeHead" class="nm-compose-head">
          <span id="nmComposeTitle">New Message</span>
          <div class="nm-compose-head-btns">
            <button type="button" id="nmComposeMin" title="Minimize">_</button>
            <button type="button" id="nmComposeExp" title="Full screen">⤢</button>
            <button type="button" id="nmComposeClose" title="Close">✕</button>
          </div>
        </div>
        <form id="nmComposeForm" class="nm-compose-form">
          <div class="nm-compose-from">From: <b>${esc(me.email)}</b></div>
          <input id="nmTo" class="nm-compose-line" type="email" placeholder="To" required>
          <input id="nmSub" class="nm-compose-line" type="text" placeholder="Subject" required>
          <textarea id="nmBody" class="nm-compose-body" placeholder="Write your message..." required></textarea>
          ${!me.can_send ? `<div class="nm-compose-warn">Outbound sending needs <b>RESEND_API_KEY</b> configured on the <b>alshaab-mail</b> Cloudflare Worker.</div>` : ''}
          <div class="nm-compose-foot">
            <button id="nmSendBtn" class="nm-send-btn" type="submit" ${!me.can_send ? 'disabled' : ''}>Send</button>
            <button type="button" id="nmInsertSigBtn" class="nm-btn-secondary" style="padding:6px 12px;font-size:12px;">Signature</button>
            <span id="nmComposeStatus" class="nm-compose-status"></span>
          </div>
        </form>
      </section>

      <!-- Change Password Modal -->
      <div id="nmPassModal" class="nm-modal-bg">
        <div class="nm-modal">
          <h3>Change password</h3>
          <p>Update the password for <b>${esc(me.email)}</b></p>
          <form id="nmPassForm">
            <div class="nm-field">
              <label for="nmOldP">Current password</label>
              <div class="nm-pass-wrap">
                <input id="nmOldP" class="nm-input" type="password" required>
                <button type="button" class="nm-eye" data-toggle-pass="nmOldP">👁️</button>
              </div>
            </div>
            <div class="nm-field">
              <label for="nmNewP">New password (min 6 chars)</label>
              <div class="nm-pass-wrap">
                <input id="nmNewP" class="nm-input" type="password" minlength="6" required>
                <button type="button" class="nm-eye" data-toggle-pass="nmNewP">👁️</button>
              </div>
            </div>
            <div id="nmPassMsg" style="font-size:13px;min-height:18px;"></div>
            <div class="nm-modal-foot">
              <button type="button" class="nm-btn-secondary" id="nmPassCancel">Cancel</button>
              <button type="submit" class="nm-btn-primary" style="width:auto;">Update</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Signature Modal -->
      <div id="nmSigModal" class="nm-modal-bg">
        <div class="nm-modal">
          <h3>Email signature</h3>
          <p>Automatically appended to new emails and replies from <b>${esc(me.email)}</b> (saved on this device).</p>
          <form id="nmSigForm">
            <textarea id="nmSigText" class="nm-input" rows="5" placeholder="Best regards,&#10;Your Name&#10;Al Shaab Al Waseem"></textarea>
            <div class="nm-modal-foot">
              <button type="button" class="nm-btn-secondary" id="nmSigCancel">Cancel</button>
              <button type="submit" class="nm-btn-primary" style="width:auto;">Save signature</button>
            </div>
          </form>
        </div>
      </div>
    `;

    shellMounted = true;
    hideBoot();
    bindShellEvents();
    renderAccountMenu();
    updateNavActive();
    renderToolbar();
    if (deferredInstallPrompt) {
      const btn = document.getElementById('nmInstallBtn');
      if (btn) btn.hidden = false;
    }
  }

  function bindShellEvents() {
    document.getElementById('nmMenuBtn').addEventListener('click', () => {
      if (window.innerWidth <= 860) {
        toggleMobileDrawer();
      } else {
        const app = document.getElementById('nmApp');
        const collapsed = app.classList.toggle('rail-collapsed');
        lsSet(RAIL_KEY, collapsed ? '1' : '0');
      }
    });

    document.getElementById('nmDrawerBg').addEventListener('click', () => toggleMobileDrawer(false));

    document.getElementById('nmInstallBtn').addEventListener('click', triggerInstall);

    document.getElementById('nmAvatarBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      renderAccountMenu();
      document.getElementById('nmAccountMenu').classList.toggle('open');
    });

    document.addEventListener('click', (e) => {
      const menu = document.getElementById('nmAccountMenu');
      const avBtn = document.getElementById('nmAvatarBtn');
      if (menu && menu.classList.contains('open') && !menu.contains(e.target) && !avBtn.contains(e.target)) {
        menu.classList.remove('open');
      }
    });

    // Search (debounced, never unmounts input!)
    const sInp = document.getElementById('nmSearchInput');
    const sClr = document.getElementById('nmSearchClear');
    const updateClear = () => sClr.classList.toggle('show', !!sInp.value);
    sInp.addEventListener('input', () => {
      searchQuery = sInp.value;
      updateClear();
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (view !== 'list') {
          view = 'list';
          currentEmail = null;
        }
        loadEmails(false);
      }, 260);
    });
    sClr.addEventListener('click', () => {
      sInp.value = '';
      searchQuery = '';
      updateClear();
      view = 'list';
      currentEmail = null;
      loadEmails(false);
      sInp.focus();
    });
    updateClear();

    // Folders
    document.querySelectorAll('[data-folder]').forEach((btn) => {
      btn.addEventListener('click', () => {
        folder = btn.getAttribute('data-folder');
        view = 'list';
        currentEmail = null;
        selectedIds.clear();
        toggleMobileDrawer(false);
        updateNavActive();
        loadEmails(true);
      });
    });

    const dbBtn = document.getElementById('nmDbNavBtn');
    if (dbBtn) {
      dbBtn.addEventListener('click', async () => {
        view = 'db';
        currentEmail = null;
        toggleMobileDrawer(false);
        updateNavActive();
        renderToolbar();
        await loadAdminStats();
      });
    }

    // Compose triggers
    document.getElementById('nmComposeBtn').addEventListener('click', () => openCompose({ mode: 'new' }));
    document.getElementById('nmFab').addEventListener('click', () => openCompose({ mode: 'new' }));
    document.getElementById('nmComposeMin').addEventListener('click', (e) => {
      e.stopPropagation();
      const w = document.getElementById('nmComposeWin');
      w.classList.remove('expanded');
      w.classList.toggle('minimized');
    });
    document.getElementById('nmComposeExp').addEventListener('click', (e) => {
      e.stopPropagation();
      const w = document.getElementById('nmComposeWin');
      w.classList.remove('minimized');
      w.classList.toggle('expanded');
    });
    document.getElementById('nmComposeClose').addEventListener('click', (e) => {
      e.stopPropagation();
      closeCompose();
    });
    document.getElementById('nmComposeHead').addEventListener('click', () => {
      const w = document.getElementById('nmComposeWin');
      if (w.classList.contains('minimized')) w.classList.remove('minimized');
    });
    document.getElementById('nmComposeForm').addEventListener('submit', sendEmail);
    document.getElementById('nmInsertSigBtn').addEventListener('click', () => {
      const sig = getSignature(me.email);
      if (!sig) {
        openSigModal();
        return;
      }
      const bodyEl = document.getElementById('nmBody');
      bodyEl.value = (bodyEl.value ? bodyEl.value + '\n\n' : '') + '-- \n' + sig;
      bodyEl.focus();
    });

    // Modals
    document.getElementById('nmPassCancel').addEventListener('click', () => closeModal('nmPassModal'));
    document.getElementById('nmPassForm').addEventListener('submit', submitChangePassword);
    document.getElementById('nmSigCancel').addEventListener('click', () => closeModal('nmSigModal'));
    document.getElementById('nmSigForm').addEventListener('submit', (e) => {
      e.preventDefault();
      setSignature(me.email, document.getElementById('nmSigText').value);
      closeModal('nmSigModal');
      showToast('Signature saved');
    });

    document.querySelectorAll('[data-toggle-pass]').forEach((btn) => {
      btn.addEventListener('click', () => togglePassInput(btn.getAttribute('data-toggle-pass'), btn));
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', handleKeydown);
  }

  function handleKeydown(e) {
    if (!me) return;
    if (e.key === 'Escape') {
      closeAccountMenu();
      closeModal('nmPassModal');
      closeModal('nmSigModal');
      return;
    }
    const tag = (e.target && e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') {
      e.preventDefault();
      const s = document.getElementById('nmSearchInput');
      if (s) s.focus();
    } else if (e.key === 'c') {
      e.preventDefault();
      openCompose({ mode: 'new' });
    } else if (e.key === 'r') {
      e.preventDefault();
      if (view === 'db') loadAdminStats();
      else loadEmails(true);
    }
  }

  function toggleMobileDrawer(force) {
    const rail = document.getElementById('nmRail');
    const bg = document.getElementById('nmDrawerBg');
    if (!rail || !bg) return;
    const open = force !== undefined ? force : !rail.classList.contains('mobile-open');
    rail.classList.toggle('mobile-open', open);
    bg.classList.toggle('open', open);
  }

  function closeAccountMenu() {
    const m = document.getElementById('nmAccountMenu');
    if (m) m.classList.remove('open');
  }

  function renderAccountMenu() {
    const menu = document.getElementById('nmAccountMenu');
    if (!menu || !me) return;
    const others = getSavedAccounts().filter((a) => a.email !== me.email);
    menu.innerHTML = `
      <div class="nm-acct-current">
        <span class="nm-avatar nm-avatar-lg" style="background:${avatarColor(me.email)}">${esc(initials(me.display_name || me.email))}</span>
        <div class="nm-acct-meta">
          <div class="nm-acct-name">${esc(me.display_name || me.email)}</div>
          <div class="nm-acct-email">${esc(me.email)}</div>
        </div>
      </div>
      ${others.length ? `
        <div class="nm-acct-list">
          ${others.map((a) => `
            <button type="button" class="nm-acct-item" data-acct-switch="${esc(a.email)}">
              <span class="nm-avatar nm-avatar-sm" style="background:${avatarColor(a.email)}">${esc(initials(a.display_name || a.email))}</span>
              <span style="min-width:0;flex:1;">
                <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.display_name)}</div>
                <div style="font-size:11.5px;color:#6e7378;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(a.email)}</div>
              </span>
            </button>
          `).join('')}
        </div>
      ` : ''}
      <div class="nm-acct-actions">
        <button type="button" class="nm-acct-action-btn" id="nmAcctAddBtn">➕ Add mailbox</button>
        <button type="button" class="nm-acct-action-btn" id="nmAcctSigBtn">✍️ Signature</button>
        <button type="button" class="nm-acct-action-btn" id="nmAcctPassBtn">🔑 Password</button>
        <button type="button" class="nm-acct-action-btn" id="nmAcctOutBtn" style="color:#b3261e;">🚪 Sign out</button>
      </div>
    `;

    menu.querySelectorAll('[data-acct-switch]').forEach((btn) => {
      btn.addEventListener('click', () => switchAccount(btn.getAttribute('data-acct-switch')));
    });
    document.getElementById('nmAcctAddBtn').addEventListener('click', () => {
      closeAccountMenu();
      renderAuth();
    });
    document.getElementById('nmAcctSigBtn').addEventListener('click', () => {
      closeAccountMenu();
      openSigModal();
    });
    document.getElementById('nmAcctPassBtn').addEventListener('click', () => {
      closeAccountMenu();
      openPassModal();
    });
    document.getElementById('nmAcctOutBtn').addEventListener('click', signOut);
  }

  async function signOut() {
    closeAccountMenu();
    const curEmail = me ? me.email : '';
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    removeSavedAccount(curEmail);
    setToken('');
    me = null;
    currentEmail = null;
    selectedIds.clear();
    renderAuth();
  }

  function updateNavActive() {
    document.querySelectorAll('[data-folder]').forEach((btn) => {
      btn.classList.toggle('active', view !== 'db' && btn.getAttribute('data-folder') === folder);
    });
    const dbBtn = document.getElementById('nmDbNavBtn');
    if (dbBtn) dbBtn.classList.toggle('active', view === 'db');

    const badge = document.getElementById('nmUnreadBadge');
    if (badge) badge.textContent = unreadCount > 0 ? String(unreadCount) : '';

    const label = folder.charAt(0).toUpperCase() + folder.slice(1);
    document.title = (unreadCount > 0 ? `(${unreadCount}) ` : '') + `${label} — NAD Mail`;
  }

  // ---------- Data Loading ----------
  async function loadEmails(showSpinner) {
    if (!shellMounted) return;
    isLoading = true;
    if (showSpinner && view === 'list') {
      const c = document.getElementById('nmContent');
      if (c && !emails.length) {
        c.innerHTML = `<div class="nm-empty"><div class="nm-spinner" style="margin:0 auto 12px;"></div><p>Loading ${esc(folder)}...</p></div>`;
      }
    }
    try {
      const d = await api('/api/emails?folder=' + encodeURIComponent(folder) + '&q=' + encodeURIComponent(searchQuery || ''));
      emails = d.emails || [];
      emailMap = Object.create(null);
      emails.forEach((m) => { emailMap[m.id] = m; });
      unreadCount = typeof d.unread === 'number' ? d.unread : emails.filter((m) => !m.is_read).length;
      updateNavActive();
      if (view === 'list') {
        renderToolbar();
        renderList();
      }
    } catch (err) {
      if (err.status === 401) {
        removeSavedAccount(me && me.email);
        setToken('');
        me = null;
        renderAuth('Your session expired. Please sign in again.');
      } else {
        showToast('Could not refresh mail: ' + err.message);
      }
    } finally {
      isLoading = false;
    }
  }

  async function loadAdminStats() {
    const c = document.getElementById('nmContent');
    if (c) c.innerHTML = `<div class="nm-empty"><div class="nm-spinner" style="margin:0 auto 12px;"></div><p>Loading Cloudflare D1 database...</p></div>`;
    try {
      stats = await api('/api/admin/stats');
      if (view === 'db') renderDbView();
    } catch (err) {
      if (err.status === 401) {
        setToken('');
        me = null;
        renderAuth('Session expired');
      } else {
        showToast('Failed to load DB stats: ' + err.message);
        if (c) c.innerHTML = `<div class="nm-empty"><p>${esc(err.message)}</p></div>`;
      }
    }
  }

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => {
      if (!me || document.visibilityState !== 'visible' || isLoading) return;
      if (view === 'list') loadEmails(false);
    }, 60000);
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  // ---------- Toolbar ----------
  function renderToolbar() {
    const tb = document.getElementById('nmToolbar');
    if (!tb) return;

    if (view === 'reader' && currentEmail) {
      tb.innerHTML = `
        <button type="button" id="nmBackBtn" class="nm-icon-btn" title="Back to ${esc(folder)}">${ICONS.back}</button>
        <button type="button" id="nmDelCurBtn" class="nm-icon-btn" title="Delete">${ICONS.trash}</button>
        <button type="button" id="nmPrintBtn" class="nm-icon-btn" title="Print">${ICONS.print}</button>
        <span class="nm-toolbar-meta">${esc(folder.toUpperCase())}</span>
      `;
      document.getElementById('nmBackBtn').addEventListener('click', () => {
        view = 'list';
        currentEmail = null;
        renderToolbar();
        renderList();
      });
      document.getElementById('nmDelCurBtn').addEventListener('click', () => deleteEmailIds([currentEmail.id], true));
      document.getElementById('nmPrintBtn').addEventListener('click', () => window.print());
      return;
    }

    if (view === 'db') {
      tb.innerHTML = `
        <button type="button" id="nmDbRefreshBtn" class="nm-icon-btn" title="Refresh DB">${ICONS.refresh}</button>
        <span class="nm-toolbar-title">Mailboxes Database (Cloudflare D1)</span>
      `;
      document.getElementById('nmDbRefreshBtn').addEventListener('click', loadAdminStats);
      return;
    }

    const allChecked = emails.length > 0 && selectedIds.size === emails.length;
    const folderLabel = folder.charAt(0).toUpperCase() + folder.slice(1);
    tb.innerHTML = `
      <input type="checkbox" id="nmSelectAll" class="nm-row-check" style="margin:0 8px 0 4px;" ${allChecked ? 'checked' : ''} title="Select all">
      <button type="button" id="nmRefreshBtn" class="nm-icon-btn" title="Refresh">${ICONS.refresh}</button>
      ${selectedIds.size > 0 ? `<button type="button" id="nmBulkDelBtn" class="nm-icon-btn" title="Delete selected (${selectedIds.size})">${ICONS.trash}</button>` : ''}
      <span class="nm-toolbar-title">${selectedIds.size > 0 ? selectedIds.size + ' selected' : esc(folderLabel)}</span>
      <span class="nm-toolbar-meta">${emails.length} message${emails.length === 1 ? '' : 's'}</span>
    `;

    document.getElementById('nmSelectAll').addEventListener('change', (e) => {
      if (e.target.checked) emails.forEach((m) => selectedIds.add(m.id));
      else selectedIds.clear();
      renderToolbar();
      renderList();
    });
    document.getElementById('nmRefreshBtn').addEventListener('click', () => loadEmails(true));
    const bulkBtn = document.getElementById('nmBulkDelBtn');
    if (bulkBtn) {
      bulkBtn.addEventListener('click', () => deleteEmailIds(Array.from(selectedIds), false));
    }
  }

  // ---------- Mail List View ----------
  function renderList() {
    const c = document.getElementById('nmContent');
    if (!c) return;
    const app = document.getElementById('nmApp');
    if (app) app.classList.remove('in-reader');
    if (!emails.length) {
      const msg = searchQuery
        ? `No messages matching "${searchQuery}"`
        : `Your ${folder} is empty`;
      c.innerHTML = `<div class="nm-empty">${ICONS.inbox}<p>${esc(msg)}</p></div>`;
      return;
    }

    c.innerHTML = `<div class="nm-list-wrap">${emails.map((m) => {
      const party = folder === 'sent' ? ('To: ' + senderShort(m.to_addr)) : senderShort(m.from_addr);
      const snip = snippetOf(m);
      const isSel = selectedIds.has(m.id);
      return `
        <div class="nm-mail-row ${m.is_read ? '' : 'unread'} ${isSel ? 'selected' : ''}" data-open-id="${esc(m.id)}">
          <input type="checkbox" class="nm-row-check" data-check-id="${esc(m.id)}" ${isSel ? 'checked' : ''} aria-label="Select email">
          <div class="nm-row-sender">${esc(party)}</div>
          <div class="nm-row-content">
            <span class="nm-row-subject">${esc(m.subject || '(No Subject)')}</span>
            ${snip ? `<span class="nm-row-snippet">— ${esc(snip)}</span>` : ''}
          </div>
          <div class="nm-row-date">${esc(smartDate(m.received_at))}</div>
        </div>
      `;
    }).join('')}</div>`;

    c.querySelectorAll('[data-check-id]').forEach((cb) => {
      cb.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = cb.getAttribute('data-check-id');
        if (cb.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        cb.closest('.nm-mail-row').classList.toggle('selected', cb.checked);
        renderToolbar();
      });
    });

    c.querySelectorAll('[data-open-id]').forEach((row) => {
      row.addEventListener('click', () => openEmail(row.getAttribute('data-open-id')));
    });
  }

  // ---------- Reader View ----------
  async function openEmail(id) {
    view = 'reader';
    const c = document.getElementById('nmContent');
    if (c) c.innerHTML = `<div class="nm-empty"><div class="nm-spinner" style="margin:0 auto 12px;"></div><p>Opening message...</p></div>`;
    try {
      const m = await api('/api/emails/' + encodeURIComponent(id));
      currentEmail = m;
      // Mark locally read without re-rendering full page
      if (emailMap[id] && !emailMap[id].is_read) {
        emailMap[id].is_read = 1;
        unreadCount = Math.max(0, unreadCount - 1);
        updateNavActive();
      }
      renderToolbar();
      renderReader(m);
    } catch (err) {
      if (err.status === 401) {
        setToken('');
        me = null;
        renderAuth('Session expired');
      } else {
        showToast('Could not open email: ' + err.message);
        view = 'list';
        renderToolbar();
        renderList();
      }
    }
  }

  function cleanEmailHtml(raw) {
    let html = String(raw || '');
    // Fix common UTF-8 NBSP (0xC2 0xA0) mis-decoded as Latin-1 ("Â ")
    html = html.replace(/Â\u00a0/g, ' ').replace(/Â /g, ' ').replace(/\u00c2(?=\s|<|$)/g, '');
    if (!/<meta[^>]+charset/i.test(html)) {
      html = '<meta charset="utf-8">' + html;
    }
    return html;
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderAttachmentsHtml(m) {
    const list = Array.isArray(m.attachments) ? m.attachments : [];
    const hasCid = /src\s*=\s*["']?cid:/i.test(m.body_html || '');
    if (!list.length && !hasCid) return '';
    if (!list.length && hasCid) {
      return `
        <div class="nm-attach-notice">
          📎 This email contains inline image(s) / attachment(s) referenced inside the message, but the <b>alshaab-mail</b> Worker does not currently store or return attachment files yet.
        </div>
      `;
    }
    const items = list.map((att, idx) => {
      const name = att.filename || att.name || ('Attachment ' + (idx + 1));
      const size = att.size ? formatBytes(att.size) : '';
      const url = att.url || (att.download_url || '');
      const hasContent = !!(att.content_base64 || att.data || att.content);
      return `
        <div class="nm-attach-chip">
          <span class="nm-attach-icon">📎</span>
          <span class="nm-attach-meta">
            <span class="nm-attach-name">${esc(name)}</span>
            ${size ? `<span class="nm-attach-size">${esc(size)}</span>` : ''}
          </span>
          ${(url || hasContent) ? `<button type="button" class="nm-btn-secondary nm-attach-btn" data-dl-att="${idx}">Open</button>` : ''}
        </div>
      `;
    }).join('');
    return `<div class="nm-attach-bar"><div class="nm-attach-title">Attachments (${list.length})</div><div class="nm-attach-list">${items}</div></div>`;
  }

  function downloadAttachment(att) {
    if (!att) return;
    const name = att.filename || att.name || 'attachment';
    const mime = att.content_type || att.mime_type || att.type || 'application/octet-stream';
    if (att.url || att.download_url) {
      const u = att.url || att.download_url;
      window.open(u.startsWith('http') ? u : (MAIL_API + u), '_blank', 'noopener');
      return;
    }
    const b64 = att.content_base64 || att.data || att.content || '';
    if (!b64) {
      showToast('Attachment file is not available from server');
      return;
    }
    try {
      const bin = atob(String(b64).replace(/^data:[^;]+;base64,/, ''));
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const blob = new Blob([arr], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err) {
      showToast('Could not open attachment: ' + err.message);
    }
  }

  function renderReader(m) {
    const c = document.getElementById('nmContent');
    if (!c) return;
    const app = document.getElementById('nmApp');
    if (app) app.classList.add('in-reader');

    const fromLabel = senderShort(m.from_addr);
    const fullDate = m.received_at ? new Date(m.received_at).toLocaleString() : '';

    let rawHtml = m.body_html || '';
    // Resolve cid: inline images if server provides matching attachments with content_id + base64/url
    if (rawHtml && Array.isArray(m.attachments)) {
      m.attachments.forEach((att) => {
        const cid = (att.content_id || att.cid || '').replace(/[<>]/g, '');
        if (!cid) return;
        const mime = att.content_type || att.mime_type || 'image/png';
        const src = att.url
          ? (att.url.startsWith('http') ? att.url : MAIL_API + att.url)
          : (att.content_base64 ? `data:${mime};base64,${String(att.content_base64).replace(/^data:[^;]+;base64,/, '')}` : '');
        if (src) {
          rawHtml = rawHtml.split('cid:' + cid).join(src);
        }
      });
    }

    const bodyHtml = rawHtml
      ? `<iframe id="nmMailFrame" sandbox="allow-same-origin" class="nm-reader-iframe" srcdoc="${esc(cleanEmailHtml(rawHtml))}"></iframe>`
      : `<pre class="nm-reader-pre">${esc(String(m.body_text || '').replace(/Â\u00a0/g, ' ').replace(/Â /g, ' '))}</pre>`;

    c.innerHTML = `
      <div class="nm-reader">
        <h2 class="nm-reader-subject">${esc(m.subject || '(No Subject)')}</h2>
        <div class="nm-reader-meta">
          <span class="nm-avatar" style="background:${avatarColor(m.from_addr)}">${esc(initials(fromLabel))}</span>
          <div class="nm-reader-from-wrap">
            <div class="nm-reader-from-line">
              <span class="nm-reader-from">${esc(m.from_addr)}</span>
              <span class="nm-reader-date">${esc(fullDate)}</span>
            </div>
            <div class="nm-reader-to">to ${esc(m.to_addr)}</div>
          </div>
        </div>
        ${renderAttachmentsHtml(m)}
        <div class="nm-reader-body">${bodyHtml}</div>
        <div class="nm-reader-actions">
          <button type="button" id="nmReplyBtn" class="nm-btn-secondary">${ICONS.reply} Reply</button>
          <button type="button" id="nmFwdBtn" class="nm-btn-secondary">${ICONS.forward} Forward</button>
          <button type="button" id="nmReaderDelBtn" class="nm-btn-secondary" style="color:#b3261e;">Delete</button>
        </div>
      </div>
    `;

    c.querySelectorAll('[data-dl-att]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-dl-att'));
        downloadAttachment((m.attachments || [])[idx]);
      });
    });

    // Auto-height sandboxed iframe nicely
    const frame = document.getElementById('nmMailFrame');
    if (frame) {
      frame.addEventListener('load', () => {
        try {
          const doc = frame.contentWindow.document;
          // Hide ugly broken-image icon for unresolved cid: images inside the body
          doc.querySelectorAll('img[src^="cid:"]').forEach((img) => {
            img.alt = img.alt || '[inline image unavailable]';
            img.style.display = 'none';
          });
          const h = doc.documentElement.scrollHeight;
          if (h > 200) frame.style.height = Math.min(h + 24, 1400) + 'px';
        } catch (_) {}
      });
    }

    document.getElementById('nmReplyBtn').addEventListener('click', () => openCompose({ mode: 'reply', email: m }));
    document.getElementById('nmFwdBtn').addEventListener('click', () => openCompose({ mode: 'forward', email: m }));
    document.getElementById('nmReaderDelBtn').addEventListener('click', () => deleteEmailIds([m.id], true));
  }

  async function deleteEmailIds(ids, backToList) {
    if (!ids.length) return;
    try {
      await Promise.all(ids.map((id) => api('/api/emails/' + encodeURIComponent(id) + '/delete', { method: 'POST' })));
      ids.forEach((id) => selectedIds.delete(id));
      if (backToList) {
        view = 'list';
        currentEmail = null;
      }
      showToast(ids.length === 1 ? 'Moved to Trash' : `${ids.length} messages moved to Trash`);
      await loadEmails(false);
    } catch (err) {
      showToast('Delete failed: ' + err.message);
    }
  }

  // ---------- Admin DB View ----------
  function renderDbView() {
    const c = document.getElementById('nmContent');
    if (!c) return;
    const mbs = (stats && stats.mailboxes) || [];
    const counts = (stats && stats.counts) || [];
    const map = {};
    let totalInbox = 0, totalUnread = 0, totalSent = 0;

    counts.forEach((row) => {
      if (!map[row.mailbox]) map[row.mailbox] = { inbox: 0, sent: 0, trash: 0, unread: 0 };
      map[row.mailbox][row.folder] = row.cnt;
      if (row.folder === 'inbox') {
        map[row.mailbox].unread = row.unread || 0;
        totalInbox += row.cnt || 0;
        totalUnread += row.unread || 0;
      }
      if (row.folder === 'sent') totalSent += row.cnt || 0;
    });

    c.innerHTML = `
      <div class="nm-db-wrap">
        <div class="nm-stats-grid">
          <div class="nm-stat-card"><div class="nm-stat-val">${mbs.length}</div><div class="nm-stat-lbl">Mailboxes</div></div>
          <div class="nm-stat-card"><div class="nm-stat-val">${totalInbox}</div><div class="nm-stat-lbl">Inbox Emails</div></div>
          <div class="nm-stat-card"><div class="nm-stat-val">${totalUnread}</div><div class="nm-stat-lbl">Unread</div></div>
          <div class="nm-stat-card"><div class="nm-stat-val">${totalSent}</div><div class="nm-stat-lbl">Sent Emails</div></div>
        </div>

        <div class="nm-db-section">
          <h3>@alshaabalwaseem.com Mailboxes</h3>
          <div style="overflow-x:auto;">
            <table class="nm-table">
              <thead>
                <tr>
                  <th>Email Address</th>
                  <th>Display Name</th>
                  <th>Role</th>
                  <th>Inbox (Unread)</th>
                  <th>Sent</th>
                  <th>Trash</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${mbs.map((m) => {
                  const st = map[m.email] || { inbox: 0, sent: 0, trash: 0, unread: 0 };
                  return `
                    <tr>
                      <td><b>${esc(m.email)}</b></td>
                      <td>${esc(m.display_name)}</td>
                      <td>${m.is_admin ? '<span class="nm-pill-admin">Admin</span>' : '<span class="nm-pill-user">User</span>'}</td>
                      <td>${st.inbox} (${st.unread})</td>
                      <td>${st.sent}</td>
                      <td>${st.trash}</td>
                      <td style="white-space:nowrap;">
                        <button type="button" class="nm-btn-secondary" style="padding:5px 10px;font-size:12px;" data-copy-email="${esc(m.email)}">Copy</button>
                        <button type="button" class="nm-btn-secondary" style="padding:5px 10px;font-size:12px;" data-reset-email="${esc(m.email)}" data-reset-name="${esc(m.display_name)}">Reset pass</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="nm-db-section" style="max-width:520px;">
          <h3>Add Mailbox or Reset Password</h3>
          <p style="font-size:12.5px;color:#6e7378;margin:0 0 12px;">After adding a new address, also add its Email Routing rule in Cloudflare so incoming mail routes to the <b>alshaab-mail</b> Worker.</p>
          <form id="nmDbForm">
            <div class="nm-field">
              <label for="nmNewEmail">Email address</label>
              <input id="nmNewEmail" class="nm-input" placeholder="name@alshaabalwaseem.com" required>
            </div>
            <div class="nm-field">
              <label for="nmNewName">Display name</label>
              <input id="nmNewName" class="nm-input" placeholder="e.g. Sales" required>
            </div>
            <div class="nm-field">
              <label for="nmNewPass">Password (min 6 chars)</label>
              <div class="nm-pass-wrap">
                <input id="nmNewPass" class="nm-input" type="password" minlength="6" required>
                <button type="button" class="nm-eye" data-toggle-pass="nmNewPass">👁️</button>
              </div>
            </div>
            <button class="nm-btn-primary" type="submit" style="width:auto;">Save to D1 Database</button>
            <span id="nmDbMsg" style="margin-left:10px;font-size:13px;"></span>
          </form>
        </div>
      </div>
    `;

    c.querySelectorAll('[data-copy-email]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-copy-email');
        if (navigator.clipboard) navigator.clipboard.writeText(val).catch(() => {});
        showToast('Copied ' + val);
      });
    });

    c.querySelectorAll('[data-reset-email]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const emailEl = document.getElementById('nmNewEmail');
        const nameEl = document.getElementById('nmNewName');
        const passEl = document.getElementById('nmNewPass');
        emailEl.value = btn.getAttribute('data-reset-email');
        nameEl.value = btn.getAttribute('data-reset-name') || '';
        passEl.value = '';
        passEl.focus();
        emailEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    c.querySelectorAll('[data-toggle-pass]').forEach((btn) => {
      btn.addEventListener('click', () => togglePassInput(btn.getAttribute('data-toggle-pass'), btn));
    });

    document.getElementById('nmDbForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const msgEl = document.getElementById('nmDbMsg');
      try {
        await api('/api/admin/mailboxes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: document.getElementById('nmNewEmail').value.trim(),
            display_name: document.getElementById('nmNewName').value.trim(),
            password: document.getElementById('nmNewPass').value
          })
        });
        msgEl.style.color = '#137333';
        msgEl.textContent = 'Saved!';
        showToast('Mailbox saved to D1');
        await loadAdminStats();
      } catch (err) {
        msgEl.style.color = '#b3261e';
        msgEl.textContent = err.message;
      }
    });
  }

  // ---------- Floating Compose ----------
  function openCompose(opts) {
    opts = opts || { mode: 'new' };
    const win = document.getElementById('nmComposeWin');
    const title = document.getElementById('nmComposeTitle');
    const toEl = document.getElementById('nmTo');
    const subEl = document.getElementById('nmSub');
    const bodyEl = document.getElementById('nmBody');
    const statusEl = document.getElementById('nmComposeStatus');
    if (!win) return;

    const sig = getSignature(me && me.email);
    const sigBlock = sig ? `\n\n-- \n${sig}` : '';
    statusEl.textContent = '';

    if (opts.mode === 'reply' && opts.email) {
      const m = opts.email;
      const addrMatch = String(m.from_addr || '').match(/<([^>]+)>/);
      title.textContent = 'Reply';
      toEl.value = addrMatch ? addrMatch[1].trim() : String(m.from_addr || '').trim();
      subEl.value = m.subject && /^re:/i.test(m.subject) ? m.subject : 'Re: ' + (m.subject || '');
      const quotedText = (m.body_text || stripHtml(m.body_html) || '').slice(0, 1800);
      bodyEl.value = `${sigBlock}\n\nOn ${m.received_at ? new Date(m.received_at).toLocaleString() : ''}, ${m.from_addr} wrote:\n> ${quotedText.replace(/\n/g, '\n> ')}`;
    } else if (opts.mode === 'forward' && opts.email) {
      const m = opts.email;
      title.textContent = 'Forward';
      toEl.value = '';
      subEl.value = m.subject && /^fwd:/i.test(m.subject) ? m.subject : 'Fwd: ' + (m.subject || '');
      const origText = (m.body_text || stripHtml(m.body_html) || '').slice(0, 3000);
      bodyEl.value = `${sigBlock}\n\n---------- Forwarded message ---------\nFrom: ${m.from_addr}\nDate: ${m.received_at ? new Date(m.received_at).toLocaleString() : ''}\nSubject: ${m.subject || ''}\nTo: ${m.to_addr}\n\n${origText}`;
    } else {
      title.textContent = 'New Message';
      toEl.value = '';
      subEl.value = '';
      bodyEl.value = sigBlock;
    }

    win.classList.remove('minimized');
    win.classList.add('open');
    setTimeout(() => {
      if (toEl.value) { bodyEl.focus(); bodyEl.setSelectionRange(0, 0); }
      else toEl.focus();
    }, 30);
  }

  function closeCompose() {
    const win = document.getElementById('nmComposeWin');
    if (win) win.classList.remove('open', 'minimized', 'expanded');
  }

  async function sendEmail(e) {
    e.preventDefault();
    const sendBtn = document.getElementById('nmSendBtn');
    const statusEl = document.getElementById('nmComposeStatus');
    sendBtn.disabled = true;
    statusEl.style.color = '#444746';
    statusEl.textContent = 'Sending...';
    try {
      await api('/api/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: document.getElementById('nmTo').value.trim(),
          subject: document.getElementById('nmSub').value,
          text: document.getElementById('nmBody').value
        })
      });
      closeCompose();
      showToast('Message sent');
      if (folder === 'sent') loadEmails(false);
    } catch (err) {
      statusEl.style.color = '#b3261e';
      statusEl.textContent = err.message;
    } finally {
      if (me && me.can_send) sendBtn.disabled = false;
    }
  }

  // ---------- Modals ----------
  function openPassModal() {
    document.getElementById('nmOldP').value = '';
    document.getElementById('nmNewP').value = '';
    document.getElementById('nmPassMsg').textContent = '';
    document.getElementById('nmPassModal').classList.add('open');
  }
  function openSigModal() {
    document.getElementById('nmSigText').value = getSignature(me && me.email);
    document.getElementById('nmSigModal').classList.add('open');
  }
  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  async function submitChangePassword(e) {
    e.preventDefault();
    const msgEl = document.getElementById('nmPassMsg');
    try {
      await api('/api/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          oldPassword: document.getElementById('nmOldP').value,
          newPassword: document.getElementById('nmNewP').value
        })
      });
      msgEl.style.color = '#137333';
      msgEl.textContent = 'Password updated!';
      showToast('Password updated');
      setTimeout(() => closeModal('nmPassModal'), 700);
    } catch (err) {
      msgEl.style.color = '#b3261e';
      msgEl.textContent = err.message;
    }
  }

  function handleUrlParams() {
    const params = new URLSearchParams(location.search);
    const f = params.get('folder');
    if (f === 'inbox' || f === 'sent' || f === 'trash') {
      folder = f;
      updateNavActive();
      loadEmails(false);
    }
    if (params.get('compose') === '1') {
      openCompose({ mode: 'new' });
    }
  }

  // ---------- Initial Boot ----------
  async function boot() {
    registerSW();
    const tok = getToken();
    if (!tok) {
      renderAuth();
      return;
    }
    try {
      me = await api('/api/me', {}, tok);
      saveAccountEntry(me, tok);
      mountShell();
      await loadEmails(true);
      startPolling();
      handleUrlParams();
    } catch (err) {
      if (err.status === 401) {
        setToken('');
        renderAuth('Session expired. Please sign in again.');
      } else {
        // Keep token intact on temporary network issue
        renderAuth('Could not reach mail server: ' + err.message);
      }
    }
  }

  boot();
})();
