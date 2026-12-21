/* ============================================================================
   📬 NAD MAIL BOXES — Live @alshaabalwaseem.com Email & D1 Database Manager
   Connects directly to Cloudflare Worker + D1 (https://mail.alshaabalwaseem.com)
   ============================================================================ */
(function () {
  const MAIL_API_PRIMARY = 'https://mail.alshaabalwaseem.com';
  const MAIL_API_FALLBACK = 'https://alshaab-mail.nadeemalsaham.workers.dev';
  let MAIL_API = MAIL_API_PRIMARY;
  const TOKEN_KEY = 'nad_mail_bearer_token';

  let me = null;
  let folder = 'inbox';
  let selectedId = null;
  let emails = [];
  let unreadCount = 0;
  let stats = null;
  let activeTab = 'mail'; // 'mail' | 'db'

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (_) { return ''; }
  }
  function setToken(tok) {
    try {
      if (tok) localStorage.setItem(TOKEN_KEY, tok);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (_) {}
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    const tok = getToken();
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
        throw netErr;
      }
    }
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function injectStyles() {
    if (document.getElementById('nadMailStyles')) return;
    const st = document.createElement('style');
    st.id = 'nadMailStyles';
    st.textContent = `
      .nm-wrap { max-width: 1320px; margin: 0 auto; font-family: inherit; }
      .nm-hero { background: linear-gradient(135deg, #0f172a 0%, #0369a1 65%, #0284c7 100%); color: #fff; border-radius: 16px; padding: 20px 24px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 14px; box-shadow: 0 10px 25px rgba(2,132,199,.18); }
      .nm-hero h2 { margin: 0 0 4px 0; font-size: 22px; font-weight: 800; display: flex; align-items: center; gap: 10px; }
      .nm-hero p { margin: 0; font-size: 13px; color: #e0f2fe; }
      .nm-btn { background: #0284c7; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 700; cursor: pointer; }
      .nm-btn:hover { background: #0369a1; }
      .nm-btn-sec { background: #e2e8f0; color: #0f172a; }
      .nm-btn-sec:hover { background: #cbd5e1; }
      .nm-btn-danger { background: #dc2626; color: #fff; }
      .nm-card { background: #fff; border: 1px solid #e2e8f0; border-radius: 14px; padding: 18px; box-shadow: 0 2px 8px rgba(15,23,42,.04); }
      .nm-grid { display: grid; grid-template-columns: 200px 340px 1fr; border: 1px solid #e2e8f0; border-radius: 14px; background: #fff; overflow: hidden; min-height: 560px; }
      @media (max-width: 960px) { .nm-grid { grid-template-columns: 1fr; } }
      .nm-side { background: #f8fafc; border-right: 1px solid #e2e8f0; padding: 14px; display: flex; flex-direction: column; gap: 6px; }
      .nm-nav { padding: 10px 12px; border-radius: 8px; cursor: pointer; font-weight: 700; font-size: 13.5px; display: flex; justify-content: space-between; align-items: center; color: #334155; }
      .nm-nav:hover, .nm-nav.active { background: #e0f2fe; color: #0369a1; }
      .nm-list { border-right: 1px solid #e2e8f0; overflow-y: auto; max-height: 620px; }
      .nm-row { padding: 12px 14px; border-bottom: 1px solid #f1f5f9; cursor: pointer; }
      .nm-row:hover { background: #f8fafc; }
      .nm-row.unread { background: #f0f9ff; font-weight: 700; }
      .nm-row.selected { border-left: 4px solid #0284c7; background: #e0f2fe; }
      .nm-view { padding: 20px; overflow-y: auto; max-height: 620px; }
      .nm-input { width: 100%; padding: 9px 11px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 13.5px; box-sizing: border-box; font-family: inherit; }
      .nm-pass-wrap { position: relative; display: flex; align-items: center; }
      .nm-pass-wrap .nm-input { padding-right: 38px; }
      .nm-eye { position: absolute; right: 8px; background: none; border: 0; cursor: pointer; font-size: 16px; color: #64748b; padding: 4px; line-height: 1; }
      .nm-badge { background: #0284c7; color: #fff; border-radius: 999px; padding: 1px 8px; font-size: 11px; font-weight: 800; }
      .nm-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
      .nm-table th, .nm-table td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; }
      .nm-table th { background: #f8fafc; color: #475569; font-weight: 700; }
    `;
    document.head.appendChild(st);
  }

  function renderLogin(host, errMsg) {
    host.innerHTML = `
      <div class="nm-wrap">
        <div class="nm-hero">
          <div>
            <h2>📬 NAD Mail Boxes <span style="font-size:11px;background:#f97316;padding:3px 10px;border-radius:999px;">CLOUDFLARE D1</span></h2>
            <p>Manage, receive, and send @alshaabalwaseem.com emails directly inside WhatAnAgent.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/mail" target="_blank" rel="noopener" class="nm-btn" style="text-decoration:none;background:#ffffff;color:#0b57d0;">📲 Open Full Mail App ↗</a>
            <a href="${MAIL_API}" target="_blank" rel="noopener" class="nm-btn" style="text-decoration:none;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);">🌐 Webmail Portal ↗</a>
          </div>
        </div>
        <div class="nm-card" style="max-width:440px;margin:24px auto;">
          <h3 style="margin:0 0 6px 0;">🔐 Sign In to Mailbox</h3>
          <p style="margin:0 0 16px 0;font-size:13px;color:#64748b;">Sign in with your <code>@alshaabalwaseem.com</code> email (e.g. <code>info@alshaabalwaseem.com</code>, <code>obaid@</code>, <code>farhan@</code>).</p>
          <form onsubmit="nadMailLogin(event)">
            <label style="font-size:12.5px;font-weight:700;color:#475569;">Email Address</label>
            <input id="nmLoginEmail" class="nm-input" type="email" value="info@alshaabalwaseem.com" required style="margin:4px 0 12px 0;">
            <label style="font-size:12.5px;font-weight:700;color:#475569;">Password</label>
            <div class="nm-pass-wrap" style="margin:4px 0 16px 0;">
              <input id="nmLoginPass" class="nm-input" type="password" required>
              <button type="button" class="nm-eye" onclick="nadMailTogglePass('nmLoginPass', this)" title="Show/Hide Password">👁️</button>
            </div>
            <button class="nm-btn" type="submit" style="width:100%;padding:11px;">Sign In to NAD Mail Boxes</button>
            <div id="nmLoginErr" style="color:#dc2626;font-size:13px;margin-top:10px;">${esc(errMsg || '')}</div>
          </form>
        </div>
      </div>
    `;
  }

  function renderMain(host) {
    const isAdmin = !!(me && me.is_admin);
    const tabsHtml = `
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;align-items:center;justify-content:space-between;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="nm-btn ${activeTab === 'mail' ? '' : 'nm-btn-sec'}" onclick="nadMailSwitchTab('mail')">📥 Inbox &amp; Sent</button>
          ${isAdmin ? `<button class="nm-btn ${activeTab === 'db' ? '' : 'nm-btn-sec'}" onclick="nadMailSwitchTab('db')">🗄️ Mailboxes Database</button>` : ''}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <span style="font-size:13px;color:#475569;">Signed in as <b>${esc(me.email)}</b></span>
          <button class="nm-btn" onclick="nadMailOpenCompose()">✏️ Compose</button>
          <button class="nm-btn nm-btn-sec" onclick="nadMailRefresh()">🔄 Refresh</button>
          <button class="nm-btn nm-btn-sec" onclick="nadMailOpenPass()">🔑 Password</button>
          <button class="nm-btn nm-btn-sec" onclick="nadMailLogout()">🚪 Switch / Logout</button>
        </div>
      </div>
    `;

    let bodyHtml = '';
    if (activeTab === 'db' && isAdmin) {
      const mbs = (stats && stats.mailboxes) || [];
      const counts = (stats && stats.counts) || [];
      const map = {};
      counts.forEach(function (c) {
        if (!map[c.mailbox]) map[c.mailbox] = { inbox: 0, sent: 0, trash: 0, unread: 0 };
        map[c.mailbox][c.folder] = c.cnt;
        if (c.folder === 'inbox') map[c.mailbox].unread = c.unread || 0;
      });
      bodyHtml = `
        <div class="nm-card" style="margin-bottom:16px;">
          <h3 style="margin:0 0 12px 0;">🗄️ @alshaabalwaseem.com Mailboxes Database (Cloudflare D1)</h3>
          <div style="overflow-x:auto;">
            <table class="nm-table">
              <thead>
                <tr><th>Email Address</th><th>Display Name</th><th>Role</th><th>Inbox (Unread)</th><th>Sent</th><th>Trash</th><th>Created</th></tr>
              </thead>
              <tbody>
                ${mbs.map(function (m) {
                  const st = map[m.email] || { inbox: 0, sent: 0, trash: 0, unread: 0 };
                  return `<tr>
                    <td><b>${esc(m.email)}</b></td>
                    <td>${esc(m.display_name)}</td>
                    <td>${m.is_admin ? '<span class="nm-badge" style="background:#f97316;">Admin</span>' : 'User'}</td>
                    <td>${st.inbox} (${st.unread} unread)</td>
                    <td>${st.sent}</td>
                    <td>${st.trash}</td>
                    <td>${esc((m.created_at || '').slice(0, 10))}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
        <div class="nm-card" style="max-width:520px;">
          <h4 style="margin:0 0 10px 0;">➕ Add New Mailbox or Reset Password</h4>
          <p style="margin:0 0 12px 0;font-size:12.5px;color:#64748b;">Note: After adding a new address here, also add its Email Routing rule in Cloudflare (or ask Antigravity to add it).</p>
          <form onsubmit="nadMailSaveMailbox(event)">
            <input id="nmNewEmail" class="nm-input" placeholder="name@alshaabalwaseem.com" required style="margin-bottom:8px;">
            <input id="nmNewName" class="nm-input" placeholder="Display Name (e.g. Sales)" required style="margin-bottom:8px;">
            <div class="nm-pass-wrap" style="margin-bottom:10px;">
              <input id="nmNewPass" class="nm-input" type="password" placeholder="Password (min 6 chars)" minlength="6" required>
              <button type="button" class="nm-eye" onclick="nadMailTogglePass('nmNewPass', this)" title="Show/Hide Password">👁️</button>
            </div>
            <button class="nm-btn" type="submit">Save Mailbox to D1 Database</button>
            <span id="nmDbMsg" style="margin-left:10px;font-size:13px;"></span>
          </form>
        </div>
      `;
    } else {
      const listHtml = emails.length ? emails.map(function (m) {
        return `<div class="nm-row ${m.is_read ? '' : 'unread'} ${selectedId === m.id ? 'selected' : ''}" onclick="nadMailOpenEmail('${esc(m.id)}')">
          <div style="display:flex;justify-content:space-between;gap:8px;">
            <span style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(folder === 'sent' ? m.to_addr : m.from_addr)}</span>
            <span style="font-size:11.5px;color:#64748b;">${esc((m.received_at || '').slice(0, 10))}</span>
          </div>
          <div style="font-size:13px;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(m.subject || '(No Subject)')}</div>
        </div>`;
      }).join('') : `<div style="padding:24px;text-align:center;color:#64748b;font-size:13px;">No emails in ${esc(folder)}</div>`;

      bodyHtml = `
        <div class="nm-grid">
          <div class="nm-side">
            <div class="nm-nav ${folder === 'inbox' ? 'active' : ''}" onclick="nadMailSetFolder('inbox')"><span>📥 Inbox</span>${unreadCount > 0 ? `<span class="nm-badge">${unreadCount}</span>` : ''}</div>
            <div class="nm-nav ${folder === 'sent' ? 'active' : ''}" onclick="nadMailSetFolder('sent')"><span>📤 Sent</span></div>
            <div class="nm-nav ${folder === 'trash' ? 'active' : ''}" onclick="nadMailSetFolder('trash')"><span>🗑️ Trash</span></div>
            <input id="nmSearchBox" class="nm-input" placeholder="Search emails..." oninput="nadMailSearch(this.value)" style="margin-top:10px;">
            ${!me.can_send ? `<div style="margin-top:12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px;font-size:12px;color:#92400e;">Outbound sending needs a free <b>RESEND_API_KEY</b> secret on the <b>alshaab-mail</b> Worker.</div>` : ''}
          </div>
          <div class="nm-list">${listHtml}</div>
          <div class="nm-view" id="nmViewer"><div style="padding:36px;text-align:center;color:#64748b;font-size:13.5px;">Select an email from the list to read it</div></div>
        </div>
      `;
    }

    host.innerHTML = `
      <div class="nm-wrap">
        <div class="nm-hero">
          <div>
            <h2>📬 NAD Mail Boxes <span style="font-size:11px;background:#f97316;padding:3px 10px;border-radius:999px;">LIVE D1 DATABASE</span></h2>
            <p>Receive, read, reply, and manage @alshaabalwaseem.com mailboxes powered by Cloudflare Workers + D1.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a href="/mail" target="_blank" rel="noopener" class="nm-btn" style="text-decoration:none;background:#ffffff;color:#0b57d0;">📲 Open Full Mail App ↗</a>
            <a href="${MAIL_API}" target="_blank" rel="noopener" class="nm-btn" style="text-decoration:none;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.35);">🌐 Standalone Webmail ↗</a>
          </div>
        </div>
        ${tabsHtml}
        ${bodyHtml}
      </div>

      <div id="nmComposeBg" style="display:none;position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:9999;align-items:center;justify-content:center;padding:16px;">
        <div class="nm-card" style="width:100%;max-width:520px;">
          <h3 style="margin:0 0 12px 0;">✏️ Compose Email (${esc(me.email)})</h3>
          <form onsubmit="nadMailSend(event)">
            <input id="nmTo" class="nm-input" type="email" placeholder="Recipient email" required style="margin-bottom:8px;">
            <input id="nmSub" class="nm-input" placeholder="Subject" required style="margin-bottom:8px;">
            <textarea id="nmBody" class="nm-input" rows="6" placeholder="Write your message..." required style="margin-bottom:12px;"></textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;">
              <button type="button" class="nm-btn nm-btn-sec" onclick="document.getElementById('nmComposeBg').style.display='none'">Cancel</button>
              <button class="nm-btn" type="submit">Send Email</button>
            </div>
            <div id="nmSendMsg" style="font-size:13px;margin-top:8px;"></div>
          </form>
        </div>
      </div>

      <div id="nmPassBg" style="display:none;position:fixed;inset:0;background:rgba(15,23,42,.5);z-index:9999;align-items:center;justify-content:center;padding:16px;">
        <div class="nm-card" style="width:100%;max-width:400px;">
          <h3 style="margin:0 0 12px 0;">🔑 Change Password</h3>
          <form onsubmit="nadMailChangePass(event)">
            <div class="nm-pass-wrap" style="margin-bottom:8px;">
              <input id="nmOldP" class="nm-input" type="password" placeholder="Current password" required>
              <button type="button" class="nm-eye" onclick="nadMailTogglePass('nmOldP', this)" title="Show/Hide Password">👁️</button>
            </div>
            <div class="nm-pass-wrap" style="margin-bottom:12px;">
              <input id="nmNewP" class="nm-input" type="password" placeholder="New password (min 6 chars)" minlength="6" required>
              <button type="button" class="nm-eye" onclick="nadMailTogglePass('nmNewP', this)" title="Show/Hide Password">👁️</button>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;">
              <button type="button" class="nm-btn nm-btn-sec" onclick="document.getElementById('nmPassBg').style.display='none'">Cancel</button>
              <button class="nm-btn" type="submit">Update Password</button>
            </div>
            <div id="nmPassMsg" style="font-size:13px;margin-top:8px;"></div>
          </form>
        </div>
      </div>
    `;
  }

  async function refreshData(searchQ) {
    const host = document.getElementById('nadmailSection');
    if (!host) return;
    injectStyles();
    if (!getToken()) {
      me = null;
      renderLogin(host);
      return;
    }
    try {
      me = await api('/api/me');
      const d = await api('/api/emails?folder=' + encodeURIComponent(folder) + '&q=' + encodeURIComponent(searchQ || ''));
      emails = d.emails || [];
      unreadCount = d.unread || 0;
      if (me.is_admin) {
        stats = await api('/api/admin/stats').catch(function () { return null; });
      }
      renderMain(host);
    } catch (err) {
      setToken('');
      me = null;
      renderLogin(host, err.message);
    }
  }

  window.loadNadMailBoxes = function () { refreshData(''); };

  window.nadMailTogglePass = function (inputId, btn) {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    if (btn) btn.textContent = show ? '🙈' : '👁️';
  };

  window.nadMailLogin = async function (e) {
    e.preventDefault();
    const email = (document.getElementById('nmLoginEmail').value || '').trim();
    const password = document.getElementById('nmLoginPass').value || '';
    try {
      const res = await api('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      setToken(res.token || '');
      selectedId = null;
      folder = 'inbox';
      await refreshData('');
    } catch (err) {
      const el = document.getElementById('nmLoginErr');
      if (el) el.textContent = err.message;
    }
  };

  window.nadMailLogout = async function () {
    await api('/api/logout', { method: 'POST' }).catch(function () {});
    setToken('');
    me = null;
    selectedId = null;
    refreshData('');
  };

  window.nadMailSwitchTab = function (t) {
    activeTab = t;
    renderMain(document.getElementById('nadmailSection'));
  };

  window.nadMailSetFolder = function (f) {
    folder = f;
    selectedId = null;
    refreshData('');
  };

  window.nadMailRefresh = function () {
    const q = document.getElementById('nmSearchBox') ? document.getElementById('nmSearchBox').value : '';
    refreshData(q);
  };

  let searchTimer = null;
  window.nadMailSearch = function (q) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { refreshData(q); }, 250);
  };

  window.nadMailOpenEmail = async function (id) {
    selectedId = id;
    const m = await api('/api/emails/' + encodeURIComponent(id));
    await refreshData(document.getElementById('nmSearchBox') ? document.getElementById('nmSearchBox').value : '');
    const viewer = document.getElementById('nmViewer');
    if (!viewer) return;
    const body = m.body_html
      ? '<iframe sandbox style="width:100%;min-height:420px;border:1px solid #e2e8f0;border-radius:8px;margin-top:12px;" srcdoc="' + esc(m.body_html) + '"></iframe>'
      : '<pre style="white-space:pre-wrap;font-family:inherit;line-height:1.55;margin-top:12px;">' + esc(m.body_text || '') + '</pre>';
    viewer.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;border-bottom:1px solid #e2e8f0;padding-bottom:12px;">
        <div>
          <h3 style="margin:0 0 6px 0;">${esc(m.subject || '(No Subject)')}</h3>
          <div style="font-size:12.5px;color:#64748b;">From: <b>${esc(m.from_addr)}</b> &rarr; To: <b>${esc(m.to_addr)}</b> &bull; ${esc(new Date(m.received_at).toLocaleString())}</div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="nm-btn nm-btn-sec" onclick="nadMailReply('${esc(m.from_addr)}','${esc(m.subject)}')">↩️ Reply</button>
          <button class="nm-btn nm-btn-danger" onclick="nadMailDelete('${esc(m.id)}')">🗑️</button>
        </div>
      </div>
      ${body}
    `;
  };

  window.nadMailDelete = async function (id) {
    await api('/api/emails/' + encodeURIComponent(id) + '/delete', { method: 'POST' });
    selectedId = null;
    refreshData('');
  };

  window.nadMailOpenCompose = function () {
    document.getElementById('nmTo').value = '';
    document.getElementById('nmSub').value = '';
    document.getElementById('nmBody').value = '';
    document.getElementById('nmSendMsg').textContent = '';
    document.getElementById('nmComposeBg').style.display = 'flex';
  };

  window.nadMailReply = function (from, sub) {
    document.getElementById('nmTo').value = from;
    document.getElementById('nmSub').value = sub && sub.startsWith('Re:') ? sub : 'Re: ' + (sub || '');
    document.getElementById('nmBody').value = '';
    document.getElementById('nmSendMsg').textContent = '';
    document.getElementById('nmComposeBg').style.display = 'flex';
  };

  window.nadMailSend = async function (e) {
    e.preventDefault();
    const msgEl = document.getElementById('nmSendMsg');
    msgEl.style.color = '#475569';
    msgEl.textContent = 'Sending...';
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
      document.getElementById('nmComposeBg').style.display = 'none';
      refreshData('');
    } catch (err) {
      msgEl.style.color = '#dc2626';
      msgEl.textContent = err.message;
    }
  };

  window.nadMailOpenPass = function () {
    document.getElementById('nmOldP').value = '';
    document.getElementById('nmNewP').value = '';
    document.getElementById('nmPassMsg').textContent = '';
    document.getElementById('nmPassBg').style.display = 'flex';
  };

  window.nadMailChangePass = async function (e) {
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
      msgEl.style.color = '#16a34a';
      msgEl.textContent = 'Password updated!';
      setTimeout(function () { document.getElementById('nmPassBg').style.display = 'none'; }, 700);
    } catch (err) {
      msgEl.style.color = '#dc2626';
      msgEl.textContent = err.message;
    }
  };

  window.nadMailSaveMailbox = async function (e) {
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
      if (msgEl) { msgEl.style.color = '#16a34a'; msgEl.textContent = 'Saved!'; }
      await refreshData('');
    } catch (err) {
      if (msgEl) { msgEl.style.color = '#dc2626'; msgEl.textContent = err.message; }
    }
  };
})();
