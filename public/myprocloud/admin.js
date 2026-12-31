/* ============================================================================
 * 🗂️ myProCloud — Boss / Admin Control Centre
 * ==========================================================================*/
(function () {
  'use strict';

  const state = { drives: [], users: [] };
  const STAFF_APP_URL = window.location.origin + '/myprocloud';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function fmtBytes(n) {
    const b = Number(n) || 0;
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
    return (b / 1073741824).toFixed(2) + ' GB';
  }

  function fmtTime(ms) {
    if (!ms) return 'never';
    return new Date(Number(ms)).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  let toastTimer = null;
  function toast(msg, ms = 3200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  async function copyText(text, okMsg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg || 'Copied!');
    } catch (e) {
      prompt('Copy this:', text);
    }
  }

  async function api(url, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
    }
    const resp = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts, { headers }));
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || `Request failed (${resp.status})`);
    return data;
  }

  function openModal(html) {
    const root = $('modalRoot');
    root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop"><div class="modal">${html}</div></div>`;
    root.classList.remove('hidden');
    $('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });
  }

  function closeModal() {
    $('modalRoot').classList.add('hidden');
    $('modalRoot').innerHTML = '';
  }

  // ── Shareable Staff App Link ──────────────────────────────────────────────
  $('staffAppUrlBox').textContent = STAFF_APP_URL;
  $('openAppUrlBtn').href = STAFF_APP_URL;
  $('whatsappShareBtn').href = 'https://wa.me/?text=' + encodeURIComponent(
    `Open and install your private myProCloud app here:\n${STAFF_APP_URL}\n\nSign in with your username and password.`
  );
  $('copyAppUrlBtn').addEventListener('click', () => {
    copyText(STAFF_APP_URL, 'Staff app link copied!');
  });

  function promptAdminLogin(msg = '') {
    openModal(`
      <h3>🔐 Boss Admin Sign In</h3>
      <p style="font-size:12px;color:var(--muted);margin-top:-6px;">
        Separate Boss Admin role required. Staff logins are rejected server-side.
      </p>
      ${msg ? `<div class="pill red" style="width:100%;justify-content:center;margin-bottom:10px;">${esc(msg)}</div>` : ''}
      <form id="adminLoginForm">
        <div class="field">
          <label>Boss Admin Password / Token</label>
          <input id="adminPwInput" class="input" type="password" placeholder="Enter Boss Admin password" required />
        </div>
        <div class="modal-foot">
          <button type="submit" class="btn primary">Sign In as Boss Admin</button>
        </div>
      </form>
    `);
    $('adminLoginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/myprocloud/api/admin/login', {
          method: 'POST',
          json: { password: $('adminPwInput').value }
        });
        closeModal();
        await loadAdmin();
      } catch (err) {
        promptAdminLogin(err.message);
      }
    });
  }

  // ── Load & Render Admin Data ──────────────────────────────────────────────
  async function loadAdmin() {
    try {
      const [drivesRes, usersRes] = await Promise.all([
        api('/myprocloud/api/admin/drives'),
        api('/myprocloud/api/admin/users')
      ]);
      state.drives = drivesRes.drives || [];
      state.users = usersRes.users || [];
      renderAdmin();
    } catch (err) {
      if (/auth|admin|401|403|role/i.test(err.message)) {
        promptAdminLogin(err.message);
      } else {
        toast('Error loading admin data: ' + err.message);
      }
    }
  }

  function renderAdmin() {
    $('driveSummaryGrid').innerHTML = state.drives.map((d) => `
      <div class="info-tile">
        <div class="k">Drive #${d.id} · ${esc(d.status)}</div>
        <div class="v">${esc(d.email || d.alias)}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">
          ${fmtBytes(d.quota_used)} / ${d.quota_total ? fmtBytes(d.quota_total) : 'Unlimited'} ·
          <span style="color:${d.last_health === 'ok' ? '#34d399' : '#fbbf24'};">${esc(d.last_health || 'unknown')}</span>
        </div>
      </div>
    `).join('') || `<div class="info-tile"><div class="k">No Drive Connected</div><div class="v"><a href="/gdrive-service">Connect in GDrive API Service Centre →</a></div></div>`;

    const tb = $('usersTbody');
    if (!state.users.length) {
      tb.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:32px;">No staff users yet. Click <b>+ Create New myProCloud User</b> above to create your first staff cloud folder.</td></tr>`;
      return;
    }

    tb.innerHTML = state.users.map((u) => `<tr>
      <td><b>${esc(u.display_name)}</b><div style="font-size:11px;color:var(--muted);">@${esc(u.username)}</div></td>
      <td>${esc(u.drive_email || ('Drive #' + u.drive_id))}</td>
      <td>${u.folder_url ? `<a href="${esc(u.folder_url)}" target="_blank">myProCloud/${esc(u.username)} ↗</a>` : '—'}</td>
      <td>${fmtBytes(u.bytes_used)}${u.quota_gb ? ` / ${u.quota_gb} GB` : ''}</td>
      <td>${u.files_count} files · ${u.folders_count} folders</td>
      <td><button class="btn sm" data-keep="${u.id}" title="Click to change how many newest files stay on device">${u.auto_cloud_only ? '0 (All Cloud)' : `Last ${u.keep_local_count ?? 100}`}</button></td>
      <td>${fmtTime(u.last_sync_at)}</td>
      <td><span class="pill ${u.status === 'active' ? 'green' : 'amber'}">${esc(u.status)}</span></td>
      <td style="display:flex;gap:4px;flex-wrap:wrap;">
        <button class="btn sm green" data-share="${u.id}" title="Copy app link & username for this user">📲 Share</button>
        <button class="btn sm" data-devices="${u.id}" title="View & revoke sync agent devices">📱 Devices</button>
        <button class="btn sm" data-audit="${u.id}" title="View security & cross-user audit log">🛡️ Audit</button>
        <button class="btn sm" data-rescan="${u.id}">↻ Scan</button>
        <button class="btn sm" data-pw="${u.id}">🔑 Password</button>
        <button class="btn sm" data-pause="${u.id}">${u.status === 'active' ? 'Pause' : 'Resume'}</button>
        <button class="btn sm danger" data-deluser="${u.id}">Delete</button>
      </td>
    </tr>`).join('');

    tb.querySelectorAll('[data-share]').forEach((b) => {
      b.addEventListener('click', () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.share);
        if (!u) return;
        const msg = `myProCloud App Link: ${STAFF_APP_URL}\nUsername: ${u.username}\n\nOpen the link in Chrome/Edge (desktop) or Safari/Chrome (mobile) and tap Install App.`;
        copyText(msg, `Copied invite for @${u.username}`);
      });
    });

    tb.querySelectorAll('[data-devices]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.devices);
        if (!u) return;
        const renderDevices = async () => {
          try {
            const res = await api(`/myprocloud/api/admin/users/${u.id}/devices`);
            const list = res.devices || [];
            const rows = list.length
              ? list.map((d) => `<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;">
                  <div>
                    <div style="font-weight:700;font-size:13px;">${esc(d.device_label)} <span style="color:var(--muted);font-weight:500;">${esc(d.token_hint)}</span></div>
                    <div style="font-size:11px;color:var(--muted);">Created ${fmtTime(d.created_at)} · Last used ${fmtTime(d.last_used_at)}</div>
                  </div>
                  ${d.revoked_at
                    ? `<span class="pill red">Revoked</span>`
                    : `<button class="btn sm danger" data-revoke-tok="${d.id}">Revoke</button>`}
                </div>`).join('')
              : `<p style="font-size:12px;color:var(--muted);">No sync agent devices registered yet.</p>`;
            openModal(`
              <h3>📱 Sync Devices — @${esc(u.username)}</h3>
              <p style="font-size:12px;color:var(--muted);margin-top:-6px;">Each device gets its own revocable token scoped ONLY to @${esc(u.username)}.</p>
              <div style="max-height:320px;overflow:auto;">${rows}</div>
              <div class="modal-foot">
                <button class="btn primary" id="devCloseBtn">Close</button>
              </div>
            `);
            $('devCloseBtn').addEventListener('click', closeModal);
            $('modalRoot').querySelectorAll('[data-revoke-tok]').forEach((rb) => {
              rb.addEventListener('click', async () => {
                if (!confirm('Revoke this device sync token immediately?')) return;
                await api(`/myprocloud/api/admin/users/${u.id}/devices/${rb.dataset.revokeTok}/revoke`, { method: 'POST' });
                toast('Device token revoked');
                await renderDevices();
              });
            });
          } catch (err) { toast('Error: ' + err.message); }
        };
        await renderDevices();
      });
    });

    tb.querySelectorAll('[data-audit]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.audit);
        if (!u) return;
        try {
          const res = await api(`/myprocloud/api/admin/audit?owner_id=${u.id}&limit=80`);
          const logs = res.logs || [];
          const rows = logs.length
            ? logs.map((l) => `<div style="padding:7px 9px;border-bottom:1px solid var(--border);font-size:12px;">
                <div><b>${esc(l.action)}</b> · <span style="color:var(--muted);">${esc(l.actor_role)} (${esc(l.actor_name)})</span></div>
                <div style="color:var(--muted);font-size:11px;">${fmtTime(l.at)} · ${esc(l.target_file_id || '—')} · ${esc(l.reason || '')}</div>
              </div>`).join('')
            : `<p style="font-size:12px;color:var(--muted);">No audit entries recorded for @${esc(u.username)} yet.</p>`;
          openModal(`
            <h3>🛡️ Audit Log — @${esc(u.username)}</h3>
            <div style="max-height:360px;overflow:auto;">${rows}</div>
            <div class="modal-foot"><button class="btn primary" id="auditCloseBtn">Close</button></div>
          `);
          $('auditCloseBtn').addEventListener('click', closeModal);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    tb.querySelectorAll('[data-keep]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.keep);
        if (!u) return;
        const raw = prompt(`Keep how many newest files on device for @${u.username}?\n(Older files become Cloud Only thumbnails; 0 = All Cloud Only)`, String(u.keep_local_count ?? 100));
        if (raw === null) return;
        const val = Math.max(0, Math.min(50000, Math.round(Number(raw) || 0)));
        try {
          await api(`/myprocloud/api/admin/users/${u.id}`, {
            method: 'PATCH',
            json: { keep_local_count: val, auto_cloud_only: val === 0 }
          });
          toast(`Updated @${u.username} to keep newest ${val} files on device`);
          await loadAdmin();
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    tb.querySelectorAll('[data-rescan]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          await api(`/myprocloud/api/admin/users/${b.dataset.rescan}/rescan`, { method: 'POST' });
          toast('Folder rescanned from Google Drive');
          await loadAdmin();
        } catch (err) { toast('Error: ' + err.message); }
        finally { b.disabled = false; }
      });
    });

    tb.querySelectorAll('[data-pw]').forEach((b) => {
      b.addEventListener('click', async () => {
        const pw = prompt('Enter new password (min 4 chars):');
        if (!pw) return;
        try {
          await api(`/myprocloud/api/admin/users/${b.dataset.pw}`, { method: 'PATCH', json: { password: pw } });
          toast('Password updated');
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    tb.querySelectorAll('[data-pause]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.pause);
        if (!u) return;
        try {
          await api(`/myprocloud/api/admin/users/${u.id}`, {
            method: 'PATCH',
            json: { status: u.status === 'active' ? 'paused' : 'active' }
          });
          await loadAdmin();
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    tb.querySelectorAll('[data-deluser]').forEach((b) => {
      b.addEventListener('click', async () => {
        const u = state.users.find((x) => String(x.id) === b.dataset.deluser);
        if (!u || !confirm(`Remove myProCloud login for "${u.username}"?\n(Their Google Drive folder and files will be kept SAFE.)`)) return;
        try {
          await api(`/myprocloud/api/admin/users/${u.id}`, { method: 'DELETE' });
          toast('User removed (Google Drive folder kept safe)');
          await loadAdmin();
        } catch (err) { toast('Error: ' + err.message); }
      });
    });
  }

  $('refreshUsersBtn').addEventListener('click', loadAdmin);

  $('openCreateUserBtn').addEventListener('click', () => {
    const driveOpts = state.drives.map((d) =>
      `<option value="${d.id}">#${d.id} · ${esc(d.email || d.alias)} (${esc(d.status)})</option>`
    ).join('');

    openModal(`
      <h3>＋ Create New myProCloud User</h3>
      <p style="font-size:12px;color:var(--muted);margin-top:-6px;">
        A private Google Drive folder <code>myProCloud/&lt;username&gt;</code> will be created immediately. Only that user can see or sync it.
      </p>
      <form id="createUserForm">
        <div class="field">
          <label>Google Drive Account (from GDrive API Service Centre)</label>
          <select id="cuDrive" required>${driveOpts}</select>
        </div>
        <div class="field">
          <label>Username (folder name, lowercase letters/numbers)</label>
          <input id="cuUsername" class="input" placeholder="e.g. ahmed or sales-team" required />
        </div>
        <div class="field">
          <label>Display Name</label>
          <input id="cuDisplay" class="input" placeholder="e.g. Ahmed Khan" />
        </div>
        <div class="field">
          <label>Password</label>
          <input id="cuPassword" class="input" type="password" minlength="4" placeholder="Set login password" required />
        </div>
        <div class="field">
          <label>Storage Quota in GB (0 = Unlimited / share Drive 5 TB)</label>
          <input id="cuQuota" class="input" type="number" min="0" step="1" value="0" />
        </div>
        <div class="field">
          <label>Keep newest files on device (Mobile &amp; Desktop — older become thumbnail-only)</label>
          <input id="cuKeepLocal" class="input" type="number" min="0" max="50000" step="10" value="100" />
        </div>
        <label class="check-row" style="margin-bottom:10px;">
          <input id="cuAutoCloud" type="checkbox" />
          <span>Auto Cloud-Only (0 files kept locally — all become thumbnail-only after upload)</span>
        </label>
        <div id="cuError" class="pill red hidden" style="width:100%;justify-content:center;margin-bottom:10px;"></div>
        <div class="modal-foot">
          <button type="button" class="btn" id="cuCancel">Cancel</button>
          <button type="submit" class="btn green" id="cuSubmit">Create User &amp; GDrive Folder</button>
        </div>
      </form>
    `);

    $('cuCancel').addEventListener('click', closeModal);
    $('createUserForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('cuSubmit');
      const errEl = $('cuError');
      errEl.classList.add('hidden');
      btn.disabled = true;
      btn.textContent = 'Creating folder on Google Drive...';
      try {
        const username = $('cuUsername').value.trim();
        const password = $('cuPassword').value;
        const autoCloud = $('cuAutoCloud').checked;
        const keepLocal = autoCloud ? 0 : Math.max(0, Math.min(50000, Math.round(Number($('cuKeepLocal').value) || 100)));
        const res = await api('/myprocloud/api/admin/users', {
          method: 'POST',
          json: {
            drive_id: Number($('cuDrive').value),
            username,
            display_name: $('cuDisplay').value.trim(),
            password,
            quota_gb: Number($('cuQuota').value) || 0,
            keep_local_count: keepLocal,
            auto_cloud_only: autoCloud
          }
        });
        await loadAdmin();
        const invite = `myProCloud App Link: ${STAFF_APP_URL}\nUsername: ${res.user.username}\nPassword: ${password}\n\nOpen the link and sign in (you can install it as an app on desktop or mobile).`;
        openModal(`
          <h3>✅ User Created!</h3>
          <p style="font-size:13px;color:var(--muted);">
            Private Google Drive folder created for <b>${esc(res.user.username)}</b>:
            <a href="${esc(res.user.folder_url)}" target="_blank">Open in Google Drive ↗</a>
          </p>
          <div class="field">
            <label>Share with Staff (App URL + Username + Password)</label>
            <div class="code-box" style="white-space:pre-line;color:#e2e8f0;">${esc(invite)}</div>
          </div>
          <p style="font-size:12px;color:var(--muted);margin:8px 0 0;">
            <b>Note:</b> The staff user does <u>not</u> need any API/sync token. When they click
            <b>Desktop Sync → Download myprocloud_sync.py</b> inside the app, a fresh sync token is automatically embedded inside their script.
          </p>
          <div class="modal-foot">
            <button class="btn green" id="copyInviteBtn">📋 Copy Staff Invite</button>
            <button class="btn primary" id="doneCuBtn">Done</button>
          </div>
        `);
        $('copyInviteBtn').addEventListener('click', () => copyText(invite, 'Staff invite copied!'));
        $('doneCuBtn').addEventListener('click', closeModal);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Create User & GDrive Folder';
      }
    });
  });

  loadAdmin();
})();
