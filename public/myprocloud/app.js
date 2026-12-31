/* ============================================================================
 * ☁️ myProCloud — Web App & PWA Client
 * ==========================================================================*/
(function () {
  'use strict';

  const state = {
    user: null,
    token: localStorage.getItem('mpc_token') || '',
    parentId: '',
    breadcrumbs: [],
    items: [],
    filter: 'all',
    sort: localStorage.getItem('mpc_sort') || 'newest',
    selected: new Set(),
    logs: [],
    view: localStorage.getItem('mpc_view') || 'grid',
    search: '',
    deferredInstall: null,
    dirHandle: null
  };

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

  function fileIcon(it) {
    if (it.is_folder) return '📁';
    const m = String(it.mime || '');
    if (m.startsWith('image/')) return '🖼️';
    if (m.startsWith('video/')) return '🎬';
    if (m.startsWith('audio/')) return '🎵';
    if (m.includes('pdf')) return '📕';
    if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return '📊';
    if (m.includes('word') || m.includes('document')) return '📄';
    if (m.includes('zip') || m.includes('rar') || m.includes('tar')) return '🗜️';
    return '📎';
  }

  let toastTimer = null;
  function toast(msg, ms = 3200) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
  }

  async function api(url, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.json);
    }
    const resp = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts, { headers }));
    const ct = resp.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await resp.json() : await resp.text();
    if (!resp.ok) {
      throw new Error((data && data.error) || `Request failed (${resp.status})`);
    }
    return data;
  }

  function openModal(html, wide = false) {
    const root = $('modalRoot');
    root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop"><div class="modal${wide ? ' wide' : ''}">${html}</div></div>`;
    root.classList.remove('hidden');
    $('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });
  }

  function closeModal() {
    $('modalRoot').classList.add('hidden');
    $('modalRoot').innerHTML = '';
  }

  // ── PWA Install, Service Worker & Desktop File Handlers ───────────────────
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/myprocloud/sw.js').catch(() => {});
  }
  const isStandalone = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (isStandalone()) {
    $('installPwaBtn').classList.add('hidden');
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    $('installPwaBtn').classList.remove('hidden');
  });
  window.addEventListener('appinstalled', () => {
    state.deferredInstall = null;
    $('installPwaBtn').classList.add('hidden');
    toast('myProCloud installed! You can now Share/Open files straight into it.');
  });
  $('installPwaBtn').addEventListener('click', async () => {
    if (state.deferredInstall) {
      state.deferredInstall.prompt();
      await state.deferredInstall.userChoice.catch(() => {});
      state.deferredInstall = null;
      return;
    }
    openModal(`
      <h3>📲 Install myProCloud App</h3>
      <p style="font-size:13px;color:var(--muted);margin-top:-4px;">
        Installing adds <b>myProCloud</b> to your device home screen / desktop AND enables direct
        <b>Share → myProCloud</b> (Android) and <b>Open with → myProCloud</b> (Windows/Mac/ChromeOS).
      </p>
      <div class="info-grid">
        <div class="info-tile">
          <div class="k">Android (Chrome / Edge)</div>
          <div style="font-size:12px;margin-top:4px;color:var(--text);">Tap menu <b>⋮</b> → <b>Install app</b> / <b>Add to Home screen</b>.</div>
        </div>
        <div class="info-tile">
          <div class="k">iPhone / iPad (Safari)</div>
          <div style="font-size:12px;margin-top:4px;color:var(--text);">Tap <b>Share</b> icon → <b>Add to Home Screen</b>.</div>
        </div>
        <div class="info-tile">
          <div class="k">Windows / Mac (Chrome / Edge)</div>
          <div style="font-size:12px;margin-top:4px;color:var(--text);">Click the <b>Install icon</b> in the browser address bar (top-right).</div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn primary" id="closeInstallHelpBtn">Got it</button>
      </div>
    `);
    $('closeInstallHelpBtn').addEventListener('click', closeModal);
  });

  // Desktop "Open with -> myProCloud" file handler (Chrome/Edge PWA)
  const pendingLaunchFiles = [];
  if ('launchQueue' in window && typeof window.launchQueue.setConsumer === 'function') {
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams || !launchParams.files || !launchParams.files.length) return;
      const files = [];
      for (const h of launchParams.files) {
        try { files.push(await h.getFile()); } catch (e) {}
      }
      if (!files.length) return;
      if (state.user) {
        await openUploadDialog(files);
      } else {
        pendingLaunchFiles.push(...files);
      }
    });
  }

  // ── Theme Toggle (Light Beige Golden "Roshan" default ↔ Dark) ─────────────
  function applyTheme(theme) {
    const isRoshan = theme !== 'dark';
    if (isRoshan) document.documentElement.setAttribute('data-theme', 'roshan');
    else document.documentElement.removeAttribute('data-theme');
    const meta = document.getElementById('themeColorMeta');
    if (meta) meta.setAttribute('content', isRoshan ? '#f6efe0' : '#0b1120');
    const btn = $('themeToggleBtn');
    if (btn) {
      btn.textContent = isRoshan ? '🌙' : '☀️';
      btn.title = isRoshan ? 'Switch to Dark view' : 'Switch to Light Beige Golden (Roshan) view';
    }
    try { localStorage.setItem('mpc_theme_v2', isRoshan ? 'roshan' : 'dark'); } catch (e) {}
  }
  applyTheme((() => { try { return localStorage.getItem('mpc_theme_v2') || 'roshan'; } catch (e) { return 'roshan'; } })());
  if ($('themeToggleBtn')) {
    $('themeToggleBtn').addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') === 'roshan' ? 'roshan' : 'dark';
      const next = cur === 'roshan' ? 'dark' : 'roshan';
      applyTheme(next);
      toast(next === 'roshan' ? '☀️ Roshan (Light Beige Golden) view ON' : '🌙 Dark view ON');
    });
  }

  // ── Auth ──────────────────────────────────────────────────────────────────
  function renderAuthChrome() {
    const signedIn = !!state.user;
    $('loginCard').classList.toggle('hidden', signedIn);
    $('explorerCard').classList.toggle('hidden', !signedIn);
    $('topExplorerTools').classList.toggle('hidden', !signedIn);
    $('pathBar').classList.toggle('hidden', !signedIn);
    $('userPill').classList.toggle('hidden', !signedIn);
    $('logoutBtn').classList.toggle('hidden', !signedIn);
    if (signedIn) {
      $('userPill').textContent = `● ${state.user.username}`;
      const aco = !!state.user.auto_cloud_only;
      $('autoCloudOnlyToggle').checked = aco;
      $('autoCloudOnlyLabel').classList.toggle('active', aco);
    }
  }

  async function checkSession() {
    try {
      const res = await api('/myprocloud/api/auth/me');
      state.user = res.user;
      state.logs = res.logs || [];
      state.parentId = res.user.gdrive_folder_id;
      renderAuthChrome();
      await loadFiles(state.parentId);
      await consumeSharedInbox();
    } catch (e) {
      state.user = null;
      renderAuthChrome();
    }
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = $('loginError');
    errEl.classList.add('hidden');
    try {
      const res = await api('/myprocloud/api/auth/login', {
        method: 'POST',
        json: {
          username: $('loginUsername').value.trim(),
          password: $('loginPassword').value
        }
      });
      state.token = res.token;
      localStorage.setItem('mpc_token', res.token);
      state.user = res.user;
      state.parentId = res.user.gdrive_folder_id;
      $('loginPassword').value = '';
      renderAuthChrome();
      await loadFiles(state.parentId, true);
      toast(`Welcome, ${res.user.display_name || res.user.username}`);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try { await api('/myprocloud/api/auth/logout', { method: 'POST' }); } catch (e) {}
    state.user = null;
    state.token = '';
    localStorage.removeItem('mpc_token');
    renderAuthChrome();
  });

  $('autoCloudOnlyToggle').addEventListener('change', async (e) => {
    const val = e.target.checked;
    try {
      const res = await api('/myprocloud/api/auth/me/settings', {
        method: 'POST',
        json: { auto_cloud_only: val }
      });
      state.user = res.user;
      $('autoCloudOnlyLabel').classList.toggle('active', val);
      toast(val ? 'Auto Cloud-Only enabled for new uploads' : 'Auto Cloud-Only turned off');
    } catch (err) {
      toast('Error: ' + err.message);
      e.target.checked = !val;
      $('autoCloudOnlyLabel').classList.toggle('active', !val);
    }
  });

  // ── Files Explorer ────────────────────────────────────────────────────────
  function renderQuota() {
    const u = state.user;
    if (!u) return;
    if (u.quota_gb > 0) {
      const max = u.quota_gb * 1024 * 1024 * 1024;
      const pct = Math.min(100, Math.round((u.bytes_used / max) * 100));
      $('quotaText').textContent = `${fmtBytes(u.bytes_used)} / ${u.quota_gb} GB`;
      $('quotaFill').style.width = pct + '%';
    } else {
      $('quotaText').textContent = `${fmtBytes(u.bytes_used)} used`;
      $('quotaFill').style.width = '10%';
    }
  }

  function renderBreadcrumbs() {
    const el = $('breadcrumbs');
    const backBtn = $('pathBackBtn');
    const metaEl = $('pathMeta');

    if (state.search) {
      el.innerHTML = `<span class="crumb" data-id="${esc(state.user.gdrive_folder_id)}">🏠 Root</span> <span class="sep">›</span> <span class="crumb current">Search: "${esc(state.search)}"</span>`;
      if (backBtn) {
        backBtn.classList.remove('hidden');
        backBtn.onclick = () => {
          state.search = '';
          $('searchInput').value = '';
          loadFiles(state.user.gdrive_folder_id);
        };
      }
    } else {
      const crumbs = state.breadcrumbs || [];
      el.innerHTML = crumbs.map((c, idx) => {
        const last = idx === crumbs.length - 1;
        return `<span class="crumb${last ? ' current' : ''}" data-id="${esc(c.id)}" title="${last ? 'Current folder' : 'Jump to ' + esc(c.name)}">${idx === 0 ? '🏠 ' : ''}${esc(c.name)}</span>`;
      }).join(' <span class="sep">›</span> ');

      if (backBtn) {
        if (crumbs.length > 1) {
          const parent = crumbs[crumbs.length - 2];
          backBtn.classList.remove('hidden');
          backBtn.title = `Go back to ${parent.name}`;
          backBtn.onclick = () => loadFiles(parent.id);
        } else {
          backBtn.classList.add('hidden');
          backBtn.onclick = null;
        }
      }
    }

    if (metaEl) {
      const n = state.items.length;
      metaEl.textContent = n === 1 ? '1 item' : `${n} items`;
    }

    el.querySelectorAll('.crumb:not(.current)').forEach((c) => {
      c.addEventListener('click', () => {
        state.search = '';
        $('searchInput').value = '';
        loadFiles(c.dataset.id);
      });
    });
  }

  function getVisibleItems() {
    let list = (state.items || []).slice();
    const f = state.filter || 'all';
    if (f !== 'all' && f !== 'trash') {
      list = list.filter((it) => {
        if (it.is_folder) return false;
        const m = String(it.mime || '').toLowerCase();
        if (f === 'pinned') return !!it.pinned;
        if (f === 'pdf') return m.includes('pdf') || /\.pdf$/i.test(it.name || '');
        if (f === 'image') return m.startsWith('image/');
        if (f === 'video') return m.startsWith('video/');
        if (f === 'audio') return m.startsWith('audio/');
        if (f === 'cloud') return !!it.cloud_only;
        if (f === 'local') return !it.cloud_only;
        return true;
      });
    }
    const sortBy = state.sort || 'newest';
    list.sort((a, b) => {
      if (!!a.is_folder !== !!b.is_folder) return a.is_folder ? -1 : 1;
      if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
      if (sortBy === 'size') return (Number(b.size) || 0) - (Number(a.size) || 0);
      if (sortBy === 'oldest') return String(a.modified_time || '').localeCompare(String(b.modified_time || ''));
      return String(b.modified_time || '').localeCompare(String(a.modified_time || ''));
    });
    return list;
  }

  function updateBulkBar() {
    const bar = $('bulkBar');
    if (!bar) return;
    const count = state.selected.size;
    bar.classList.toggle('hidden', count === 0 || state.filter === 'trash');
    const lbl = $('bulkCount');
    if (lbl) lbl.textContent = `${count} selected`;
  }

  function renderItems() {
    const wrap = $('itemsContainer');
    const visible = getVisibleItems();
    const isTrash = state.filter === 'trash';

    const metaEl = $('pathMeta');
    if (metaEl) {
      const n = visible.length;
      metaEl.textContent = isTrash ? `Trash (${n})` : (n === 1 ? '1 item' : `${n} items`);
    }
    const vb = $('viewToggleBtn');
    vb.textContent = state.view === 'grid' ? '☰' : '⊞';
    vb.title = state.view === 'grid' ? 'Switch to List View' : 'Switch to Grid View';
    updateBulkBar();

    if (!visible.length) {
      wrap.innerHTML = `<div class="empty">
        <div class="big">${isTrash ? '🗑️' : '☁️'}</div>
        <div style="font-size:15px;font-weight:600;color:var(--text);">${isTrash ? 'Trash is empty' : (state.filter === 'all' ? 'This folder is empty' : 'No matching files')}</div>
        <p style="font-size:13px;">${isTrash ? 'Deleted files stay safely here so you can restore them anytime.' : 'Drop files here, click Upload, scan a document to PDF, or sync from Desktop.'}</p>
      </div>`;
      return;
    }

    if (state.view === 'grid') {
      wrap.innerHTML = `<div class="grid">${visible.map((it) => {
        const isImg = !it.is_folder && String(it.mime || '').startsWith('image/');
        const sel = state.selected.has(it.gdrive_file_id);
        const thumb = isImg
          ? `<img src="${esc(it.thumb_url)}" alt="" loading="lazy" onerror="this.outerHTML='<span>${fileIcon(it)}</span>'" />`
          : `<span>${fileIcon(it)}</span>`;
        const badge = (!isTrash && !it.is_folder && it.cloud_only)
          ? `<span class="cloud-badge" title="Cloud Only: thumbnail only on device">☁️ Cloud</span>`
          : '';
        const pinBadge = (!isTrash && it.pinned)
          ? `<span class="pin-badge" title="Pinned Offline Favorite">📌</span>`
          : '';
        const cb = (!isTrash && !it.is_folder)
          ? `<span class="card-select-wrap"><input type="checkbox" class="item-select-cb" data-sel="${esc(it.gdrive_file_id)}" ${sel ? 'checked' : ''} /></span>`
          : '';
        const actionsHtml = isTrash
          ? `<button class="btn sm green" data-untrash="${esc(it.gdrive_file_id)}" title="Restore from Trash">↩ Restore</button>
             <button class="btn sm danger" data-delforever="${esc(it.gdrive_file_id)}" title="Delete Forever">Delete</button>`
          : `${it.is_folder ? '' : `<button class="btn sm" data-dl="${esc(it.gdrive_file_id)}" title="Download">⬇️</button>`}
             ${it.is_folder ? '' : `<button class="btn sm${it.pinned ? ' primary' : ''}" data-pin="${esc(it.gdrive_file_id)}" title="${it.pinned ? 'Unpin favorite' : 'Pin offline favorite (never auto Cloud Only)'}">📌</button>`}
             ${it.is_folder ? '' : (it.cloud_only
               ? `<button class="btn sm green" data-restore="${esc(it.gdrive_file_id)}" title="Keep full copy on device">💾</button>`
               : `<button class="btn sm" data-cloudonly="${esc(it.gdrive_file_id)}" title="Cloud Only (thumbnail only)">☁️</button>`)}
             <button class="btn sm" data-rename="${esc(it.gdrive_file_id)}" title="Rename">✏️</button>
             <button class="btn sm danger" data-del="${esc(it.gdrive_file_id)}" title="Move to Trash">🗑️</button>`;
        return `<div class="item-card${sel ? ' selected' : ''}" data-id="${esc(it.gdrive_file_id)}">
          <div class="thumb-box" data-open="${esc(it.gdrive_file_id)}">${cb}${thumb}${badge}${pinBadge}</div>
          <div class="item-name" data-open="${esc(it.gdrive_file_id)}" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="item-meta">
            <span>${it.is_folder ? 'Folder' : fmtBytes(it.size)}</span>
            <span>${isTrash ? 'In Trash' : (it.pinned ? 'Pinned' : (it.cloud_only ? 'Thumb only' : (it.is_folder ? '' : 'Local+Cloud')))}</span>
          </div>
          <div class="item-actions">${actionsHtml}</div>
        </div>`;
      }).join('')}</div>`;
    } else {
      wrap.innerHTML = `<div class="table-wrap"><table>
        <thead><tr>${isTrash ? '' : '<th style="width:32px;"></th>'}<th>Name</th><th>Type</th><th>Size</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>${visible.map((it) => {
          const sel = state.selected.has(it.gdrive_file_id);
          return `<tr>
          ${isTrash ? '' : `<td>${it.is_folder ? '' : `<input type="checkbox" class="item-select-cb" data-sel="${esc(it.gdrive_file_id)}" ${sel ? 'checked' : ''} />`}</td>`}
          <td><span style="cursor:pointer;font-weight:600;" data-open="${esc(it.gdrive_file_id)}">${fileIcon(it)} ${it.pinned ? '📌 ' : ''}${esc(it.name)}</span></td>
          <td>${it.is_folder ? 'Folder' : esc((it.mime || '').split('/')[1] || 'file')}</td>
          <td>${it.is_folder ? '—' : fmtBytes(it.size)}</td>
          <td>${isTrash ? '<span class="pill red">Trash</span>' : (it.is_folder ? '—' : (it.pinned ? '<span class="pill amber">📌 Pinned</span>' : (it.cloud_only ? '<span class="pill blue">☁️ Cloud Only</span>' : '<span class="pill green">Local + Cloud</span>')))}</td>
          <td style="display:flex;gap:4px;">
            ${isTrash
              ? `<button class="btn sm green" data-untrash="${esc(it.gdrive_file_id)}">↩ Restore</button>
                 <button class="btn sm danger" data-delforever="${esc(it.gdrive_file_id)}">Delete Forever</button>`
              : `${it.is_folder ? '' : `<button class="btn sm" data-dl="${esc(it.gdrive_file_id)}" title="Download">⬇️</button>`}
                 ${it.is_folder ? '' : `<button class="btn sm${it.pinned ? ' primary' : ''}" data-pin="${esc(it.gdrive_file_id)}" title="Pin favorite">📌</button>`}
                 ${it.is_folder ? '' : (it.cloud_only
                   ? `<button class="btn sm green" data-restore="${esc(it.gdrive_file_id)}">Restore Local</button>`
                   : `<button class="btn sm" data-cloudonly="${esc(it.gdrive_file_id)}">Cloud Only</button>`)}
                 <button class="btn sm" data-rename="${esc(it.gdrive_file_id)}">Rename</button>
                 <button class="btn sm danger" data-del="${esc(it.gdrive_file_id)}">Trash</button>`}
          </td>
        </tr>`;
        }).join('')}</tbody>
      </table></div>`;
    }

    const byId = (id) => state.items.find((x) => x.gdrive_file_id === id);

    wrap.querySelectorAll('[data-sel]').forEach((cb) => {
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        const id = cb.dataset.sel;
        if (cb.checked) state.selected.add(id);
        else state.selected.delete(id);
        const card = cb.closest('.item-card');
        if (card) card.classList.toggle('selected', cb.checked);
        updateBulkBar();
      });
    });

    wrap.querySelectorAll('[data-open]').forEach((el) => {
      el.addEventListener('click', () => {
        if (isTrash) return;
        const it = byId(el.dataset.open);
        if (!it) return;
        if (it.is_folder) {
          state.search = '';
          $('searchInput').value = '';
          state.selected.clear();
          loadFiles(it.gdrive_file_id);
        } else {
          showPreview(it, visible.filter((x) => !x.is_folder));
        }
      });
    });

    wrap.querySelectorAll('[data-dl]').forEach((el) => {
      el.addEventListener('click', () => {
        const it = byId(el.dataset.dl);
        if (it) window.open(it.download_url, '_blank');
      });
    });

    wrap.querySelectorAll('[data-pin]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.pin);
        if (!it) return;
        try {
          const res = await api(`/myprocloud/api/files/${it.gdrive_file_id}/pin`, {
            method: 'POST',
            json: { pinned: !it.pinned }
          });
          toast(res.item && res.item.pinned ? `📌 Pinned "${it.name}" (kept offline)` : `Unpinned "${it.name}"`);
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-cloudonly]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.cloudonly);
        if (!it) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}/cloud-only`, { method: 'POST' });
          toast(`☁️ "${it.name}" set to Cloud Only`);
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-restore]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.restore);
        if (!it) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}/restore`, { method: 'POST' });
          toast(`💾 "${it.name}" restored to Local + Cloud`);
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-rename]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.rename);
        if (!it) return;
        const next = prompt('Rename to:', it.name);
        if (!next || next === it.name) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}`, { method: 'PATCH', json: { name: next } });
          toast('Renamed');
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-del]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.del);
        if (!it) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}`, { method: 'DELETE' });
          state.selected.delete(it.gdrive_file_id);
          showUndoToast(`Moved "${it.name}" to Trash`, it.gdrive_file_id);
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-untrash]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.untrash);
        if (!it) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}/untrash`, { method: 'POST' });
          toast(`↩ Restored "${it.name}"`);
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });

    wrap.querySelectorAll('[data-delforever]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.delforever);
        if (!it || !confirm(`Permanently delete "${it.name}"? This cannot be undone.`)) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}?permanent=1`, { method: 'DELETE' });
          toast('Deleted permanently');
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });
  }

  function showUndoToast(message, fileId) {
    const el = $('toast');
    el.innerHTML = `${esc(message)} <button type="button" id="undoTrashBtn" class="btn sm green" style="margin-left:8px;padding:3px 9px;">Undo</button>`;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    $('undoTrashBtn').addEventListener('click', async () => {
      el.classList.add('hidden');
      try {
        await api(`/myprocloud/api/files/${fileId}/untrash`, { method: 'POST' });
        toast('↩ Restored!');
        await loadFiles(state.parentId);
      } catch (e) { toast('Restore failed: ' + e.message); }
    });
    toastTimer = setTimeout(() => el.classList.add('hidden'), 6000);
  }

  let previewKeyHandler = null;
  function showPreview(it, list = []) {
    const peers = list && list.length ? list : [it];
    let idx = peers.findIndex((x) => x.gdrive_file_id === it.gdrive_file_id);
    if (idx < 0) idx = 0;

    const cleanupKey = () => {
      if (previewKeyHandler) {
        document.removeEventListener('keydown', previewKeyHandler);
        previewKeyHandler = null;
      }
    };

    const render = () => {
      const cur = peers[idx];
      const m = String(cur.mime || '');
      let mediaHtml = `<div class="empty"><div class="big">${fileIcon(cur)}</div><div>${esc(cur.name)}</div><div style="font-size:12px;margin-top:6px;">${fmtBytes(cur.size)}</div></div>`;
      if (m.startsWith('image/')) mediaHtml = `<img class="preview-media" src="${esc(cur.preview_url)}" alt="${esc(cur.name)}" />`;
      else if (m.startsWith('video/')) mediaHtml = `<video class="preview-media" src="${esc(cur.preview_url)}" controls></video>`;
      else if (m.startsWith('audio/')) mediaHtml = `<audio src="${esc(cur.preview_url)}" controls style="width:100%;"></audio>`;
      else if (m.includes('pdf')) mediaHtml = `<iframe src="${esc(cur.preview_url)}" style="width:100%;height:62vh;border:0;border-radius:10px;background:#fff;"></iframe>`;

      openModal(`
        <div class="prev-nav-row">
          <button class="btn sm" id="prevFileBtn" ${idx <= 0 ? 'disabled' : ''}>← Prev</button>
          <div style="font-size:12px;color:var(--muted);font-weight:700;">${idx + 1} / ${peers.length}</div>
          <button class="btn sm" id="nextFileBtn" ${idx >= peers.length - 1 ? 'disabled' : ''}>Next →</button>
        </div>
        <h3 style="margin-bottom:4px;">${fileIcon(cur)} ${esc(cur.name)}</h3>
        <div style="margin-bottom:12px;font-size:12px;color:var(--muted);">
          ${fmtBytes(cur.size)} · ${cur.pinned ? '📌 Pinned · ' : ''}${cur.cloud_only ? '☁️ Cloud Only' : '💾 Local + Cloud'}
        </div>
        ${mediaHtml}
        <div class="modal-foot">
          <a class="btn primary" href="${esc(cur.download_url)}" target="_blank">⬇️ Download Full File</a>
          <button class="btn" id="closePrevBtn">Close</button>
        </div>
      `, true);

      $('closePrevBtn').addEventListener('click', () => { cleanupKey(); closeModal(); });
      $('prevFileBtn').addEventListener('click', () => { if (idx > 0) { idx -= 1; render(); } });
      $('nextFileBtn').addEventListener('click', () => { if (idx < peers.length - 1) { idx += 1; render(); } });
    };

    cleanupKey();
    previewKeyHandler = (e) => {
      if ($('modalRoot').classList.contains('hidden')) { cleanupKey(); return; }
      if (e.key === 'ArrowLeft' && idx > 0) { idx -= 1; render(); }
      else if (e.key === 'ArrowRight' && idx < peers.length - 1) { idx += 1; render(); }
      else if (e.key === 'Escape') { cleanupKey(); closeModal(); }
    };
    document.addEventListener('keydown', previewKeyHandler);
    render();
  }

  async function loadFiles(parentId, refresh = false) {
    if (!state.user) return;
    if (state.filter === 'trash') {
      try {
        const res = await api('/myprocloud/api/files/trash');
        state.items = res.items || [];
        renderBreadcrumbs();
        renderItems();
      } catch (err) { toast('Error loading trash: ' + err.message); }
      return;
    }

    const pid = parentId || state.user.gdrive_folder_id;
    state.parentId = pid;
    const params = new URLSearchParams({ parentId: pid });
    if (state.search) params.set('q', state.search);
    if (refresh) params.set('refresh', '1');
    try {
      const res = await api('/myprocloud/api/files/list?' + params.toString());
      state.items = res.items || [];
      state.breadcrumbs = res.breadcrumbs || [];
      if (res.user) state.user = res.user;
      renderQuota();
      renderBreadcrumbs();
      renderItems();
    } catch (err) {
      toast('Error loading files: ' + err.message);
    }
  }

  // Filter Pills & Sort Dropdown
  document.querySelectorAll('.filter-pill[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filter = btn.dataset.filter;
      state.selected.clear();
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      if (state.filter === 'trash') loadFiles(state.parentId);
      else loadFiles(state.parentId);
    });
  });

  if ($('sortSelect')) {
    $('sortSelect').value = state.sort;
    $('sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      try { localStorage.setItem('mpc_sort', state.sort); } catch (err) {}
      renderItems();
    });
  }

  // Multi-Select Bulk Actions
  $('bulkSelectAllBtn').addEventListener('click', () => {
    getVisibleItems().filter((x) => !x.is_folder).forEach((x) => state.selected.add(x.gdrive_file_id));
    renderItems();
  });
  $('bulkClearBtn').addEventListener('click', () => {
    state.selected.clear();
    renderItems();
  });
  async function runBulk(label, fn) {
    const ids = Array.from(state.selected);
    if (!ids.length) return;
    let ok = 0;
    for (const id of ids) {
      try { await fn(id); ok += 1; } catch (e) {}
    }
    state.selected.clear();
    toast(`${label}: ${ok}/${ids.length} item(s)`);
    await loadFiles(state.parentId);
  }
  $('bulkPinBtn').addEventListener('click', () => runBulk('Pinned', (id) => api(`/myprocloud/api/files/${id}/pin`, { method: 'POST', json: { pinned: true } })));
  $('bulkCloudBtn').addEventListener('click', () => runBulk('Cloud Only', (id) => api(`/myprocloud/api/files/${id}/cloud-only`, { method: 'POST' })));
  $('bulkRestoreBtn').addEventListener('click', () => runBulk('Restored Local', (id) => api(`/myprocloud/api/files/${id}/restore`, { method: 'POST' })));
  $('bulkDeleteBtn').addEventListener('click', () => {
    if (!confirm(`Move ${state.selected.size} selected file(s) to Trash?`)) return;
    runBulk('Moved to Trash', (id) => api(`/myprocloud/api/files/${id}`, { method: 'DELETE' }));
  });

  $('refreshBtn').addEventListener('click', () => loadFiles(state.parentId, true));
  $('viewToggleBtn').addEventListener('click', () => {
    state.view = state.view === 'grid' ? 'list' : 'grid';
    localStorage.setItem('mpc_view', state.view);
    renderItems();
  });

  let searchTimer = null;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = e.target.value.trim();
      loadFiles(state.parentId);
    }, 280);
  });

  $('newFolderBtn').addEventListener('click', async () => {
    const name = prompt('New folder name:');
    if (!name || !name.trim()) return;
    try {
      await api('/myprocloud/api/files/folder', {
        method: 'POST',
        json: { parentId: state.parentId, name: name.trim() }
      });
      toast('Folder created');
      await loadFiles(state.parentId);
    } catch (err) { toast('Error: ' + err.message); }
  });

  // ── Recent Upload Locations (Last Saved + 3 Recent) ───────────────────────
  const RECENT_LOCS_KEY = 'mpc_recent_locs_v1';

  function loadRecentLocations() {
    try {
      const raw = JSON.parse(localStorage.getItem(RECENT_LOCS_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((x) => x && x.id).slice(0, 4) : [];
    } catch (e) { return []; }
  }

  function saveRecentLocation(loc) {
    if (!loc || !loc.id) return;
    const label = String(loc.label || loc.path || 'Root').trim() || 'Root';
    const path = String(loc.path || label).trim() || label;
    const list = loadRecentLocations().filter((x) => x.id !== loc.id);
    list.unshift({ id: loc.id, label, path, at: Date.now() });
    try { localStorage.setItem(RECENT_LOCS_KEY, JSON.stringify(list.slice(0, 4))); } catch (e) {}
  }

  function splitExt(name) {
    const s = String(name || 'file');
    const idx = s.lastIndexOf('.');
    if (idx <= 0 || idx === s.length - 1) return { base: s, ext: '' };
    return { base: s.slice(0, idx), ext: s.slice(idx) };
  }

  async function uploadFileList(fileList, opts = {}) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const targetParentId = opts.parentId || state.parentId;
    const customNames = opts.customNames || null;
    const status = $('uploadStatus');
    status.classList.remove('hidden');
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      const orig = files[i];
      const desiredName = (customNames && customNames[i]) ? customNames[i] : orig.name;
      const f = desiredName && desiredName !== orig.name
        ? new File([orig], desiredName, { type: orig.type || 'application/octet-stream' })
        : orig;
      status.textContent = `Uploading ${i + 1}/${files.length}: ${f.name}...`;
      const fd = new FormData();
      fd.append('file', f);
      fd.append('parentId', targetParentId);
      if (orig.webkitRelativePath) fd.append('relativePath', orig.webkitRelativePath);
      if (state.user && state.user.auto_cloud_only) fd.append('cloudOnly', '1');
      try {
        await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
        ok += 1;
      } catch (err) {
        toast(`Failed ${f.name}: ${err.message}`);
      }
    }
    status.classList.add('hidden');
    if (ok > 0 && opts.locationInfo) saveRecentLocation(opts.locationInfo);
    toast(`Uploaded ${ok}/${files.length} file(s) to myProCloud`);
    await loadFiles(state.parentId);
  }

  // Google-Drive-style "Upload to myProCloud" dialog (for Share, Upload Files, Camera, Drop, Open With)
  async function openUploadDialog(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !state.user) return;

    const rootId = state.user.gdrive_folder_id;
    const rootName = state.user.display_name || state.user.username || 'Root';

    // Load all folders for easy dropdown navigation
    let allFolders = [];
    try {
      const tree = await api('/myprocloud/api/files/tree?live=0');
      allFolders = (tree.items || []).filter((x) => x.is_folder);
    } catch (e) { allFolders = []; }

    const folderMap = new Map();
    folderMap.set(rootId, { gdrive_file_id: rootId, parent_gdrive_id: '', name: rootName, rel_path: rootName });
    for (const f of allFolders) folderMap.set(f.gdrive_file_id, f);

    const recentLocs = loadRecentLocations();
    let selectedLoc = (() => {
      // Remember last saved location if it still exists
      const last = recentLocs.find((x) => folderMap.has(x.id));
      if (last) return { id: last.id, label: last.label, path: last.path };
      const curFolder = folderMap.get(state.parentId);
      if (curFolder) return { id: curFolder.gdrive_file_id, label: curFolder.name, path: curFolder.rel_path || curFolder.name };
      return { id: rootId, label: rootName, path: rootName };
    })();

    let pickerOpen = false;
    let browseId = selectedLoc.id;
    const first = files[0];
    const isSingle = files.length === 1;
    const isImg = isSingle && String(first.type || '').startsWith('image/');
    let previewUrl = isImg ? URL.createObjectURL(first) : '';
    const customNames = files.map((f) => f.name);

    const iconForFile = (f) => {
      const m = String(f.type || '');
      if (m.startsWith('image/')) return '🖼️';
      if (m.startsWith('video/')) return '🎬';
      if (m.startsWith('audio/')) return '🎵';
      if (m.includes('pdf')) return '📕';
      if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return '📊';
      if (m.includes('word') || m.includes('document')) return '📄';
      return '📎';
    };

    const cleanup = () => {
      if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch (e) {} previewUrl = ''; }
      closeModal();
    };

    const folderPathOf = (id) => {
      if (id === rootId) return rootName;
      const it = folderMap.get(id);
      if (!it) return rootName;
      return it.rel_path ? `${rootName} / ${it.rel_path}` : it.name;
    };

    const renderDialog = () => {
      const previewHtml = isSingle
        ? (previewUrl
            ? `<div class="upload-preview-box"><img src="${previewUrl}" alt="" /></div>`
            : `<div class="upload-preview-box"><div class="big-icon">${iconForFile(first)}</div><div class="meta">${fmtBytes(first.size)}</div></div>`)
        : `<div class="upload-preview-box"><div class="big-icon">📦</div><div class="meta">${files.length} files selected</div></div>`;

      const nameFieldHtml = isSingle
        ? `<div class="upload-field">
            <span class="uf-label">File name</span>
            <div class="uf-row">
              <span style="font-size:18px;flex-shrink:0;">${iconForFile(first)}</span>
              <input id="udFileName" type="text" dir="auto" value="${esc(customNames[0])}" placeholder="Enter file name" />
              <button type="button" class="uf-clear" id="udSuggestName" title="✨ Smart Auto-Rename">✨</button>
              <button type="button" class="uf-clear" id="udClearName" title="Clear name">✕</button>
            </div>
          </div>
          <div id="udDupWarn" class="pill amber hidden" style="width:100%;justify-content:flex-start;margin:-6px 0 12px;font-size:11px;"></div>`
        : `<div class="multi-files-list">
            ${files.map((f, idx) => `
              <div class="multi-file-row">
                <span style="font-size:15px;">${iconForFile(f)}</span>
                <input type="text" dir="auto" data-mname="${idx}" value="${esc(customNames[idx])}" />
                <span style="font-size:11px;color:var(--muted);white-space:nowrap;">${fmtBytes(f.size)}</span>
              </div>`).join('')}
          </div>`;

      const quickRecents = recentLocs.slice(0, 3);
      const recentsHtml = quickRecents.length
        ? `<div class="recent-locs">
            <div class="rl-title">Recent locations</div>
            <div class="recent-chips">
              ${quickRecents.map((r) => `
                <button type="button" class="recent-chip${r.id === selectedLoc.id ? ' active' : ''}" data-recent="${esc(r.id)}" title="${esc(r.path)}">
                  📁 ${esc(r.label)}
                </button>`).join('')}
            </div>
          </div>`
        : '';

      let pickerHtml = '';
      if (pickerOpen) {
        const cur = folderMap.get(browseId) || folderMap.get(rootId);
        const parentOfBrowse = (cur && cur.parent_gdrive_id && folderMap.has(cur.parent_gdrive_id))
          ? cur.parent_gdrive_id
          : (browseId !== rootId ? rootId : '');
        const children = allFolders
          .filter((f) => f.parent_gdrive_id === browseId)
          .sort((a, b) => a.name.localeCompare(b.name));
        pickerHtml = `
          <div class="folder-picker-wrap">
            <div class="fp-head">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;flex:1;">
                ${parentOfBrowse ? `<button type="button" class="btn sm" id="fpBackBtn">←</button>` : ''}
                <span style="font-size:12px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  📂 ${esc(folderPathOf(browseId))}
                </span>
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="btn sm" id="fpNewFolderBtn">＋ Folder</button>
                <button type="button" class="btn sm green" id="fpSelectHereBtn">Save here</button>
              </div>
            </div>
            <div class="fp-list">
              ${children.length
                ? children.map((c) => `
                  <div class="fp-row" data-fp-enter="${esc(c.gdrive_file_id)}">
                    <span>📁 ${esc(c.name)}</span>
                    <span style="font-size:12px;color:var(--muted);">›</span>
                  </div>`).join('')
                : `<div class="fp-empty">No subfolders inside here. Tap <b>Save here</b> or <b>＋ Folder</b>.</div>`}
            </div>
          </div>`;
      }

      const root = $('modalRoot');
      root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop">
        <div class="modal upload-sheet-modal">
          <div class="upload-sheet-head">
            <div class="left">
              <button type="button" class="icon-btn" id="udCancelBtn" title="Cancel">✕</button>
              <h3>Upload to myProCloud</h3>
            </div>
            <button type="button" class="btn primary sm" id="udUploadBtn" style="border-radius:999px;padding:7px 18px;">Upload</button>
          </div>
          <div style="overflow-y:auto;flex:1;">
            ${previewHtml}
            ${nameFieldHtml}
            <div class="upload-field">
              <span class="uf-label">Location</span>
              <button type="button" class="upload-loc-btn" id="udLocToggle">
                <span>📁</span>
                <span class="loc-path">${esc(selectedLoc.path || selectedLoc.label)}</span>
                <span style="color:var(--muted);">${pickerOpen ? '▴' : '▾'}</span>
              </button>
            </div>
            ${pickerHtml}
            ${recentsHtml}
          </div>
        </div>
      </div>`;
      root.classList.remove('hidden');

      $('modalBackdrop').addEventListener('click', (e) => {
        if (e.target.id === 'modalBackdrop') cleanup();
      });
      $('udCancelBtn').addEventListener('click', cleanup);

      if (isSingle) {
        const inp = $('udFileName');
        inp.addEventListener('input', () => { customNames[0] = inp.value; });
        const sugBtn = $('udSuggestName');
        if (sugBtn) {
          sugBtn.addEventListener('click', () => {
            const clean = suggestCleanName(inp.value || first.name, first.type);
            inp.value = clean;
            customNames[0] = clean;
            toast('✨ Suggested clean name');
          });
        }
        $('udClearName').addEventListener('click', () => {
          const { ext } = splitExt(customNames[0] || first.name);
          inp.value = ext;
          customNames[0] = ext;
          inp.focus();
          inp.setSelectionRange(0, 0);
        });
        // Check duplicate in background (non-blocking)
        const dupEl = $('udDupWarn');
        if (dupEl) {
          api('/myprocloud/api/files/check-duplicate', {
            method: 'POST',
            json: { name: first.name, size: first.size }
          }).then((resp) => {
            if (resp && resp.duplicate && $('udDupWarn')) {
              $('udDupWarn').textContent = `⚠️ Similar file already exists: ${resp.duplicate.rel_path || resp.duplicate.name}`;
              $('udDupWarn').classList.remove('hidden');
            }
          }).catch(() => {});
        }
      } else {
        root.querySelectorAll('[data-mname]').forEach((inp) => {
          inp.addEventListener('input', () => { customNames[Number(inp.dataset.mname)] = inp.value; });
        });
      }

      $('udLocToggle').addEventListener('click', () => {
        pickerOpen = !pickerOpen;
        browseId = selectedLoc.id;
        renderDialog();
      });

      root.querySelectorAll('[data-recent]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const id = chip.dataset.recent;
          const r = recentLocs.find((x) => x.id === id);
          if (!r) return;
          selectedLoc = { id: r.id, label: r.label, path: r.path };
          browseId = r.id;
          pickerOpen = false;
          renderDialog();
        });
      });

      const backBtn = $('fpBackBtn');
      if (backBtn) {
        backBtn.addEventListener('click', () => {
          const cur = folderMap.get(browseId);
          browseId = (cur && cur.parent_gdrive_id && folderMap.has(cur.parent_gdrive_id))
            ? cur.parent_gdrive_id
            : rootId;
          renderDialog();
        });
      }

      const selHere = $('fpSelectHereBtn');
      if (selHere) {
        selHere.addEventListener('click', () => {
          const cur = folderMap.get(browseId) || folderMap.get(rootId);
          selectedLoc = {
            id: cur.gdrive_file_id,
            label: cur.name,
            path: folderPathOf(cur.gdrive_file_id)
          };
          pickerOpen = false;
          renderDialog();
        });
      }

      const newFBtn = $('fpNewFolderBtn');
      if (newFBtn) {
        newFBtn.addEventListener('click', async () => {
          const name = prompt('New folder name:');
          if (!name || !name.trim()) return;
          try {
            const res = await api('/myprocloud/api/files/folder', {
              method: 'POST',
              json: { parentId: browseId, name: name.trim() }
            });
            const created = res.item;
            if (created) {
              allFolders.push(created);
              folderMap.set(created.gdrive_file_id, created);
              browseId = created.gdrive_file_id;
              selectedLoc = {
                id: created.gdrive_file_id,
                label: created.name,
                path: folderPathOf(created.gdrive_file_id)
              };
            }
            toast('Folder created');
            renderDialog();
          } catch (err) { toast('Error: ' + err.message); }
        });
      }

      root.querySelectorAll('[data-fp-enter]').forEach((row) => {
        row.addEventListener('click', () => {
          browseId = row.dataset.fpEnter;
          renderDialog();
        });
      });

      $('udUploadBtn').addEventListener('click', async () => {
        // Ensure extensions are preserved if user removed them accidentally? Keep exact trimmed name.
        const finalNames = files.map((f, idx) => {
          const typed = String(customNames[idx] || '').trim();
          if (!typed) return f.name;
          const origExt = splitExt(f.name).ext;
          if (origExt && !typed.includes('.')) return typed + origExt;
          return typed;
        });
        const chosenLoc = Object.assign({}, selectedLoc);
        cleanup();
        await uploadFileList(files, {
          parentId: chosenLoc.id,
          customNames: finalNames,
          locationInfo: chosenLoc
        });
      });
    };

    renderDialog();
  }

  $('fileInput').addEventListener('change', (e) => { openUploadDialog(e.target.files); e.target.value = ''; });
  $('folderInput').addEventListener('change', (e) => { uploadFileList(e.target.files); e.target.value = ''; });
  $('cameraInput').addEventListener('change', (e) => { openUploadDialog(e.target.files); e.target.value = ''; });

  const dz = $('dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files) openUploadDialog(e.dataTransfer.files);
  });

  // ── Desktop Sync Modal (Download Agent + Browser Folder Sync) ─────────────
  $('desktopSyncBtn').addEventListener('click', () => {
    const canFsApi = typeof window.showDirectoryPicker === 'function';
    openModal(`
      <h3>💻 Desktop Sync — ${esc(state.user.username)}</h3>
      <p style="font-size:13px;color:var(--muted);">
        Connect your <b>Desktop/myProCloud</b> folder directly to your private Google Drive folder.
        Anything added, edited, or deleted syncs both ways. Files marked <b>Cloud Only</b> are deleted from your desktop after upload and replaced with a tiny thumbnail preview!
      </p>
      <div class="card" style="background:var(--surface);margin-bottom:12px;">
        <h4 style="margin:0 0 6px;">Option 1: Background Desktop Sync App (Recommended)</h4>
        <p style="font-size:12px;color:var(--muted);margin:0 0 10px;">
          Download both files into one folder and run <code>start-myprocloud-sync.bat</code> (Windows) or
          <code>python3 myprocloud_sync.py</code> (Mac/Linux). Runs continuously in the background with no extra installs!
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="dlAgentBtn" class="btn green sm">⬇️ Download myprocloud_sync.py</button>
          <button id="dlBatBtn" class="btn sm">⬇️ Download Windows Launcher (.bat)</button>
        </div>
        <div class="code-box" style="margin-top:10px;font-size:11px;">
          python myprocloud_sync.py --cloud-only "Photos/big.mp4" &nbsp;# Free disk space, keep thumbnail<br/>
          python myprocloud_sync.py --restore "Photos/big.mp4" &nbsp;&nbsp;&nbsp;# Restore full file back
        </div>
      </div>
      <div class="card" style="background:var(--surface);">
        <h4 style="margin:0 0 6px;">Option 2: Quick Browser Folder Link (Chrome / Edge)</h4>
        <p style="font-size:12px;color:var(--muted);margin:0 0 10px;">
          ${canFsApi ? 'Pick your Desktop/myProCloud folder to sync right from this tab (no script needed).' : 'Your browser does not support File System Access API. Use Option 1 above (works everywhere).'}
        </p>
        ${canFsApi ? `<button id="linkBrowserFolderBtn" class="btn primary sm">📂 Link Desktop Folder &amp; Sync Now</button>` : ''}
      </div>
      <div class="modal-foot">
        <button class="btn" id="closeSyncModal">Close</button>
      </div>
    `, true);

    $('closeSyncModal').addEventListener('click', closeModal);
    $('dlAgentBtn').addEventListener('click', async () => {
      try {
        const script = await api('/myprocloud/api/desktop-agent');
        downloadText('myprocloud_sync.py', script, 'text/x-python');
        toast('Downloaded personalized myprocloud_sync.py');
      } catch (err) { toast('Error: ' + err.message); }
    });
    $('dlBatBtn').addEventListener('click', async () => {
      try {
        const bat = await api('/myprocloud/api/desktop-agent-win');
        downloadText('start-myprocloud-sync.bat', bat, 'application/x-bat');
        toast('Downloaded start-myprocloud-sync.bat');
      } catch (err) { toast('Error: ' + err.message); }
    });
    const linkBtn = $('linkBrowserFolderBtn');
    if (linkBtn) {
      linkBtn.addEventListener('click', async () => {
        try {
          const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
          state.dirHandle = handle;
          linkBtn.textContent = '⏳ Syncing...';
          linkBtn.disabled = true;
          let uploaded = 0;
          for await (const entry of handle.values()) {
            if (entry.kind === 'file' && !entry.name.startsWith('.') && !entry.name.endsWith('.myprocloud') && !entry.name.endsWith('.thumb.jpg')) {
              const file = await entry.getFile();
              const fd = new FormData();
              fd.append('file', file);
              fd.append('relativePath', entry.name);
              if (state.user && state.user.auto_cloud_only) fd.append('cloudOnly', '1');
              await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
              uploaded += 1;
            }
          }
          toast(`Synced ${uploaded} file(s) from "${handle.name}" to Google Drive`);
          closeModal();
          await loadFiles(state.parentId, true);
        } catch (err) {
          if (err.name !== 'AbortError') toast('Sync error: ' + err.message);
          linkBtn.textContent = '📂 Link Desktop Folder & Sync Now';
          linkBtn.disabled = false;
        }
      });
    }
  });

  function downloadText(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  // ── Android Share Sheet Inbox Uploader ────────────────────────────────────
  const SHARE_CACHE = 'myprocloud-shared-inbox-v1';
  const OFFLINE_CACHE = 'myprocloud-offline-v1';

  async function consumeSharedInbox() {
    if (!state.user || typeof caches === 'undefined') return;
    try {
      const cache = await caches.open(SHARE_CACHE);
      const keys = await cache.keys();
      if (!keys.length) return;
      const files = [];
      for (const req of keys) {
        const resp = await cache.match(req);
        if (!resp) continue;
        const rawName = decodeURIComponent(resp.headers.get('X-Shared-Name') || 'shared-file');
        const blob = await resp.blob();
        files.push(new File([blob], rawName, { type: blob.type || 'application/octet-stream' }));
        await cache.delete(req);
      }
      if (files.length) {
        if (window.location.search.includes('shared=')) {
          window.history.replaceState({}, '', '/myprocloud');
        }
        await openUploadDialog(files);
      }
    } catch (e) { /* ignore */ }
  }

  // Keep only the latest N full files in mobile PWA offline cache (always keep thumbnails)
  async function syncOfflineCache() {
    if (!state.user || typeof caches === 'undefined') return;
    try {
      const tree = await api('/myprocloud/api/files/tree?live=0');
      const items = (tree.items || []).filter((x) => !x.is_folder);
      const keepUrls = new Set();
      for (const it of items) {
        if (it.thumb_url) keepUrls.add(new URL(it.thumb_url, window.location.origin).href);
        if (!it.cloud_only && it.download_url) {
          keepUrls.add(new URL(it.download_url, window.location.origin).href);
        }
      }
      const cache = await caches.open(OFFLINE_CACHE);
      const existing = await cache.keys();
      for (const req of existing) {
        if (!keepUrls.has(req.url)) await cache.delete(req);
      }
    } catch (e) { /* ignore */ }
  }

  // ── Mobile & Desktop Rolling Storage Modal ("Keep Last N Files") ──────────
  $('storageBtn').addEventListener('click', async () => {
    try {
      const info = await api('/myprocloud/api/files/storage-stats');
      const s = info.storage || {};
      const currentKeep = Number(info.keep_local_count ?? 100);
      openModal(`
        <h3>📱 Storage &amp; Keep-Last-N Control</h3>
        <p style="font-size:13px;color:var(--muted);margin-top:-4px;">
          Keep only your <b>newest files</b> on your mobile/desktop device and in Google Drive.
          All older files automatically switch to <b>Cloud Only (thumbnail only on device)</b> and download on demand anytime — freeing up storage automatically!
        </p>

        <div class="info-grid">
          <div class="info-tile">
            <div class="k">Total Files</div>
            <div class="v">${s.total_files || 0}</div>
          </div>
          <div class="info-tile">
            <div class="k">Kept on Device</div>
            <div class="v" style="color:#34d399;">${s.local_files || 0} files</div>
            <div style="font-size:11px;color:var(--muted);">${fmtBytes(s.local_bytes || 0)}</div>
          </div>
          <div class="info-tile">
            <div class="k">Cloud Only (Thumb)</div>
            <div class="v" style="color:#7dd3fc;">${s.cloud_only_files || 0} files</div>
            <div style="font-size:11px;color:var(--muted);">Saved ${fmtBytes(s.saved_bytes || 0)}</div>
          </div>
        </div>

        <div class="field">
          <label for="keepLocalInput">Keep newest files on device (Mobile &amp; Desktop)</label>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
            ${[0, 50, 100, 150, 200, 500].map((n) =>
              `<button type="button" class="btn sm keep-preset" data-n="${n}">${n === 0 ? '0 (All Cloud)' : n}</button>`
            ).join('')}
          </div>
          <input id="keepLocalInput" class="input" type="number" min="0" max="50000" step="10" value="${currentKeep}" />
        </div>

        <div class="card" style="background:var(--surface);margin-top:14px;padding:12px;">
          <div style="font-size:13px;font-weight:600;margin-bottom:4px;">📲 Saving Android Downloads directly to myProCloud</div>
          <p style="font-size:12px;color:var(--muted);margin:0;">
            After installing this app on Android, <b>myProCloud</b> appears in Android's <b>Share menu</b>!
            Open any downloaded image, PDF, or file → tap <b>Share → myProCloud</b> and it uploads straight to your cloud.
            For old files, tap <b>📂 Upload Folder</b> on the toolbar and pick your phone's <b>Download</b> folder.
          </p>
        </div>

        <div class="modal-foot">
          <button class="btn" id="closeStorageBtn">Close</button>
          <button class="btn green" id="applyKeepBtn">Apply &amp; Free Space Now</button>
        </div>
      `, true);

      document.querySelectorAll('.keep-preset').forEach((b) => {
        b.addEventListener('click', () => { $('keepLocalInput').value = b.dataset.n; });
      });
      $('closeStorageBtn').addEventListener('click', closeModal);
      $('applyKeepBtn').addEventListener('click', async () => {
        const btn = $('applyKeepBtn');
        const val = Math.max(0, Math.min(50000, Math.round(Number($('keepLocalInput').value) || 0)));
        btn.disabled = true;
        btn.textContent = 'Applying...';
        try {
          const res = await api('/myprocloud/api/files/apply-retention', {
            method: 'POST',
            json: { keep_local_count: val }
          });
          state.user = res.user;
          await syncOfflineCache();
          const r = res.retention || {};
          toast(`Done! Keeping newest ${r.kept} files on device; ${r.dehydrated} older files are now Cloud Only thumbnails.`);
          closeModal();
          await loadFiles(state.parentId);
        } catch (err) {
          toast('Error: ' + err.message);
          btn.disabled = false;
          btn.textContent = 'Apply & Free Space Now';
        }
      });
    } catch (err) {
      toast('Could not load storage stats: ' + err.message);
    }
  });

  // ── Configuration Modal: Attached Auto-Sync Folders (CRUD -> Cloud) ───────
  const IDB_NAME = 'myprocloud-config-db';
  const IDB_STORE = 'attached_folders';
  let folderSyncBusy = false;

  function openConfigDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGetAllFolders() {
    try {
      const db = await openConfigDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      });
    } catch (e) { return []; }
  }

  async function idbPutFolder(rec) {
    const db = await openConfigDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDeleteFolder(id) {
    const db = await openConfigDb();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function walkDirHandle(dirHandle, prefix = '', out = {}) {
    for await (const entry of dirHandle.values()) {
      const name = entry.name || '';
      if (!name || name.startsWith('.') || name.endsWith('.myprocloud') || name.endsWith('.thumb.jpg') || name.endsWith('.part')) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'directory') {
        await walkDirHandle(entry, rel, out);
      } else if (entry.kind === 'file') {
        out[rel] = entry;
      }
    }
    return out;
  }

  async function syncOneAttachedFolder(rec, requestPerm = false) {
    if (!state.user || !rec || !rec.handle) return { status: 'no-handle', changed: 0 };
    let perm = await rec.handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
    if (perm !== 'granted' && requestPerm) {
      perm = await rec.handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
    }
    if (perm !== 'granted') return { status: 'needs-permission', changed: 0 };

    const filesMap = await walkDirHandle(rec.handle);
    const known = Object.assign({}, rec.known || {});
    const prefix = String(rec.cloud_subfolder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    let changed = 0;

    // Collect only new or changed files first (fast parallel stat check)
    const pending = [];
    const entries = Object.entries(filesMap);
    for (const [rel, fh] of entries) {
      try {
        const file = await fh.getFile();
        const prev = known[rel];
        if (!prev || prev.size !== file.size || prev.lastModified !== file.lastModified) {
          pending.push({ rel, file, prev });
        }
      } catch (e) {}
    }

    // Parallel upload queue (4 concurrent uploads — ~3-4x faster for images!)
    const status = $('uploadStatus');
    if (pending.length) {
      const CONCURRENCY = Math.min(4, pending.length);
      let cursor = 0;
      let done = 0;
      if (status) {
        status.classList.remove('hidden');
        status.textContent = `⚡ Auto-syncing ${rec.label}: 0/${pending.length}...`;
      }

      const worker = async () => {
        while (cursor < pending.length) {
          const job = pending[cursor++];
          const cloudRel = prefix ? `${prefix}/${job.rel}` : job.rel;
          const fd = new FormData();
          fd.append('file', job.file);
          fd.append('relativePath', cloudRel);
          if (state.user && state.user.auto_cloud_only) fd.append('cloudOnly', '1');
          try {
            const resp = await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
            known[job.rel] = {
              size: job.file.size,
              lastModified: job.file.lastModified,
              gdrive_file_id: resp.item ? resp.item.gdrive_file_id : (job.prev ? job.prev.gdrive_file_id : '')
            };
            changed += 1;
          } catch (err) { /* retry automatically on next fast cycle */ }
          done += 1;
          if (status) status.textContent = `⚡ Auto-syncing ${rec.label}: ${done}/${pending.length}...`;
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
      if (status) status.classList.add('hidden');
    }

    // Delete (CRUD sync when a previously synced file is removed locally)
    if (rec.sync_deletes !== false) {
      const removed = Object.keys(known).filter((rel) => !filesMap[rel]);
      for (const rel of removed) {
        const fid = known[rel] && known[rel].gdrive_file_id;
        if (fid) {
          try { await api(`/myprocloud/api/files/${fid}`, { method: 'DELETE' }); } catch (err) {}
        }
        delete known[rel];
        changed += 1;
      }
    }

    rec.known = known;
    rec.last_sync_at = Date.now();
    rec.files_count = entries.length;
    await idbPutFolder(rec);
    return { status: 'synced', changed };
  }

  async function runAutoFolderSync() {
    if (!state.user || folderSyncBusy) return;
    folderSyncBusy = true;
    try {
      const folders = await idbGetAllFolders();
      let anyChanged = false;
      for (const rec of folders) {
        if (rec.auto_sync === false) continue;
        const res = await syncOneAttachedFolder(rec, false);
        if (res.changed > 0) anyChanged = true;
      }
      if (anyChanged) await loadFiles(state.parentId);
    } catch (e) { /* ignore */ }
    finally { folderSyncBusy = false; }
  }

  // Fast automatic background check every 5s + instant sync when returning/reconnecting
  setInterval(runAutoFolderSync, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) runAutoFolderSync(); });
  window.addEventListener('focus', runAutoFolderSync);
  window.addEventListener('online', runAutoFolderSync);

  async function renderConfigModal() {
    const canFsApi = typeof window.showDirectoryPicker === 'function';
    const [browserFolders, serverResp] = await Promise.all([
      idbGetAllFolders(),
      api('/myprocloud/api/auth/me/sync-folders').catch(() => ({ sync_folders: [] }))
    ]);
    const serverFolders = serverResp.sync_folders || [];

    const bRows = browserFolders.length
      ? browserFolders.map((f) => `
        <div class="info-tile" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <div style="font-weight:700;font-size:13px;">📂 ${esc(f.label)} <span class="pill blue" style="font-size:10px;padding:1px 7px;">→ /${esc(f.cloud_subfolder || '')}</span></div>
            <div style="font-size:11px;color:var(--muted);margin-top:3px;">
              ${f.files_count || 0} files tracked · Auto-sync: <b>${f.auto_sync !== false ? 'ON' : 'OFF'}</b> · Sync deletes: <b>${f.sync_deletes !== false ? 'ON' : 'OFF'}</b>
            </div>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button class="btn sm green" data-bf-sync="${esc(f.id)}">↻ Sync Now</button>
            <button class="btn sm" data-bf-toggle="${esc(f.id)}">${f.auto_sync !== false ? 'Pause' : 'Resume'}</button>
            <button class="btn sm danger" data-bf-del="${esc(f.id)}">Remove</button>
          </div>
        </div>`).join('')
      : `<div style="font-size:12px;color:var(--muted);padding:10px 0;">No device folders attached in this browser yet.</div>`;

    const sRows = serverFolders.length
      ? serverFolders.map((f) => `
        <div class="info-tile" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <div style="font-weight:700;font-size:13px;">💻 ${esc(f.label)} <span class="pill green" style="font-size:10px;padding:1px 7px;">→ /${esc(f.cloud_subfolder || '')}</span></div>
            <div style="font-size:11px;color:var(--muted);margin-top:3px;font-family:monospace;">${esc(f.local_path)}</div>
          </div>
          <button class="btn sm danger" data-sf-del="${esc(f.id)}">Remove</button>
        </div>`).join('')
      : `<div style="font-size:12px;color:var(--muted);padding:8px 0;">No background desktop paths added yet.</div>`;

    openModal(`
      <h3>⚙️ Configuration · Auto-Sync Device Folders</h3>
      <p style="font-size:12px;color:var(--muted);margin-top:-4px;">
        Attach folders on your device so any file you <b>add, edit, or delete (CRUD)</b> inside them automatically syncs straight to your Google Drive cloud.
      </p>

      <div class="card" style="background:var(--surface);padding:12px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <b style="font-size:13px;">Live Attached Folders (This Browser)</b>
          ${canFsApi ? `<button id="attachBrowserFolderBtn" class="btn green sm">＋ Attach Device Folder</button>` : `<span class="pill amber">Use Desktop Chrome/Edge</span>`}
        </div>
        ${bRows}
      </div>

      <div class="card" style="background:var(--surface);padding:12px;margin-bottom:12px;">
        <b style="font-size:13px;">Background Desktop Agent Paths (24/7 Sync)</b>
        <p style="font-size:11px;color:var(--muted);margin:4px 0 8px;">
          Saved to your account so <code>myprocloud_sync.py</code> watches these folders even when the browser is closed.
        </p>
        ${sRows}
        <form id="addServerFolderForm" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
          <input id="sfPathInput" class="input" style="flex:2;min-width:170px;padding:7px 10px;font-size:12px;" placeholder="e.g. C:\\Users\\You\\Downloads" required />
          <input id="sfCloudInput" class="input" style="flex:1;min-width:110px;padding:7px 10px;font-size:12px;" placeholder="Cloud folder (opt)" />
          <button type="submit" class="btn primary sm">＋ Add Path</button>
        </form>
      </div>

      <div class="card" style="background:var(--surface);padding:12px;margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <b style="font-size:13px;">🔒 App Lock PIN (Optional Privacy)</b>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;">
              ${hasAppPin() ? 'PIN lock is <b>ENABLED</b> on this device.' : 'Protect myProCloud with a 4–6 digit PIN on shared devices.'}
            </div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn sm primary" id="setPinBtn">${hasAppPin() ? 'Change PIN' : 'Set PIN'}</button>
            ${hasAppPin() ? `<button type="button" class="btn sm danger" id="clearPinBtn">Remove PIN</button>` : ''}
          </div>
        </div>
      </div>

      <div class="card" style="background:var(--surface);padding:12px;">
        <b style="font-size:13px;">📋 Recent Sync &amp; Activity Log</b>
        <div class="log-list" style="margin-top:8px;">
          ${(state.logs && state.logs.length)
            ? state.logs.map((l) => `
              <div class="log-row">
                <span class="act">${esc(l.action)}</span>
                <span class="det" title="${esc(l.detail)}">${esc(l.detail || '')}</span>
                <span class="tm">${new Date(Number(l.at || Date.now())).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              </div>`).join('')
            : `<div style="font-size:12px;color:var(--muted);">No recent activity logged yet.</div>`}
        </div>
      </div>

      <div class="modal-foot">
        <button class="btn" id="closeConfigBtn">Close</button>
      </div>
    `, true);

    $('closeConfigBtn').addEventListener('click', closeModal);

    if ($('setPinBtn')) {
      $('setPinBtn').addEventListener('click', async () => {
        const pin = prompt('Enter a 4 to 6 digit App Lock PIN:');
        if (!pin) return;
        const clean = pin.trim();
        if (!/^\d{4,6}$/.test(clean)) { toast('PIN must be 4–6 digits'); return; }
        await setAppPin(clean);
        toast('🔒 App Lock PIN enabled');
        await renderConfigModal();
      });
    }
    if ($('clearPinBtn')) {
      $('clearPinBtn').addEventListener('click', async () => {
        localStorage.removeItem(PIN_HASH_KEY);
        updateLockBtn();
        toast('PIN lock removed');
        await renderConfigModal();
      });
    }

    const attachBtn = $('attachBrowserFolderBtn');
    if (attachBtn) {
      attachBtn.addEventListener('click', async () => {
        try {
          const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
          const sub = prompt(`Sync "${handle.name}" into which cloud folder? (leave empty for root)`, handle.name);
          if (sub === null) return;
          const rec = {
            id: 'bf_' + Date.now(),
            label: handle.name,
            cloud_subfolder: String(sub || '').trim(),
            handle,
            auto_sync: true,
            sync_deletes: true,
            known: {},
            files_count: 0,
            last_sync_at: 0
          };
          await idbPutFolder(rec);
          toast(`Syncing "${handle.name}"...`);
          const res = await syncOneAttachedFolder(rec, true);
          toast(`Attached "${handle.name}" — synced ${res.changed} change(s)`);
          await loadFiles(state.parentId);
          await renderConfigModal();
        } catch (err) {
          if (err.name !== 'AbortError') toast('Error: ' + err.message);
        }
      });
    }

    document.querySelectorAll('[data-bf-sync]').forEach((b) => {
      b.addEventListener('click', async () => {
        const list = await idbGetAllFolders();
        const rec = list.find((x) => x.id === b.dataset.bfSync);
        if (!rec) return;
        b.disabled = true;
        b.textContent = 'Syncing...';
        const res = await syncOneAttachedFolder(rec, true);
        toast(res.status === 'synced' ? `Synced ${res.changed} change(s)` : 'Permission needed to access folder');
        await loadFiles(state.parentId);
        await renderConfigModal();
      });
    });

    document.querySelectorAll('[data-bf-toggle]').forEach((b) => {
      b.addEventListener('click', async () => {
        const list = await idbGetAllFolders();
        const rec = list.find((x) => x.id === b.dataset.bfToggle);
        if (!rec) return;
        rec.auto_sync = rec.auto_sync === false;
        await idbPutFolder(rec);
        await renderConfigModal();
      });
    });

    document.querySelectorAll('[data-bf-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        await idbDeleteFolder(b.dataset.bfDel);
        toast('Folder detached (your files were kept safe)');
        await renderConfigModal();
      });
    });

    $('addServerFolderForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const lp = $('sfPathInput').value.trim();
      const cs = $('sfCloudInput').value.trim();
      if (!lp) return;
      const next = serverFolders.concat([{
        id: 'sf_' + Date.now(),
        label: lp.split(/[\\/]/).filter(Boolean).pop() || 'Folder',
        local_path: lp,
        cloud_subfolder: cs,
        auto_sync: true,
        sync_deletes: true,
        device: 'desktop'
      }]);
      try {
        await api('/myprocloud/api/auth/me/sync-folders', { method: 'POST', json: { sync_folders: next } });
        toast('Desktop sync path saved!');
        await renderConfigModal();
      } catch (err) { toast('Error: ' + err.message); }
    });

    document.querySelectorAll('[data-sf-del]').forEach((b) => {
      b.addEventListener('click', async () => {
        const next = serverFolders.filter((x) => x.id !== b.dataset.sfDel);
        await api('/myprocloud/api/auth/me/sync-folders', { method: 'POST', json: { sync_folders: next } });
        toast('Path removed');
        await renderConfigModal();
      });
    });
  }

  $('configBtn').addEventListener('click', renderConfigModal);

  // ── Smart Auto-Rename Suggestion ──────────────────────────────────────────
  function suggestCleanName(rawName, mime) {
    const { base, ext } = splitExt(rawName || 'file');
    const cleanExt = ext || (String(mime || '').includes('pdf') ? '.pdf' : '');
    let s = base.trim();
    // WhatsApp Image 2026-12-31 at 14.20.11
    let m = s.match(/WhatsApp\s+(Image|Video|Audio|Document)\s+(\d{4}-\d{2}-\d{2})\s+at\s+(\d{2})[.:](\d{2})/i);
    if (m) return `WA_${m[1]}_${m[2]}_${m[3]}-${m[4]}${cleanExt}`;
    // IMG_20261231_183422 / VID_20261231_183422 / PXL_...
    m = s.match(/^(IMG|VID|PXL|DSC|SCAN|Screenshot)[_-]?(\d{4})(\d{2})(\d{2})[_-]?(\d{2})(\d{2})/i);
    if (m) {
      const label = /^IMG|DSC|PXL/i.test(m[1]) ? 'Photo' : (/^VID/i.test(m[1]) ? 'Video' : (/^SCAN/i.test(m[1]) ? 'Scan' : 'Screenshot'));
      return `${label}_${m[2]}-${m[3]}-${m[4]}_${m[5]}-${m[6]}${cleanExt}`;
    }
    // Strip trailing " (1)", " - Copy", double spaces/underscores
    s = s.replace(/\s*\(\d+\)\s*$/g, '').replace(/\s*-\s*copy(\s*\d+)?$/i, '').replace(/[_\s]{2,}/g, '_').replace(/^[_-]+|[_-]+$/g, '');
    if (!s || /^\d{6,}$/.test(s)) {
      const d = new Date().toISOString().slice(0, 10);
      const kind = String(mime || '').startsWith('image/') ? 'Photo' : (String(mime || '').includes('pdf') ? 'Document' : 'File');
      return `${kind}_${d}${cleanExt}`;
    }
    return s + cleanExt;
  }

  // ── Built-in Scan Document to Multi-Page PDF (Pure JS, Zero Deps) ─────────
  async function imageToEnhancedJpeg(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const maxSide = 1600;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (Math.max(w, h) > maxSide) {
        const scale = maxSide / Math.max(w, h);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      // Light document contrast & brightness boost
      ctx.filter = 'contrast(1.18) brightness(1.06)';
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
      const bin = atob(dataUrl.split(',')[1]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { bytes, w, h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function buildPdfFromJpegs(pages) {
    // Minimal valid PDF 1.4 writer embedding JPEG streams directly (DCTDecode)
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [0];
    let pos = 0;
    const push = (chunk) => {
      const buf = typeof chunk === 'string' ? enc.encode(chunk) : chunk;
      parts.push(buf);
      pos += buf.length;
    };
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    const totalPages = pages.length;
    // Object numbering: 1=Catalog, 2=Pages, then per page: (3+i*3)=Page, (4+i*3)=Content, (5+i*3)=Image
    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
    const addObj = (id, bodyBuilder) => {
      offsets[id] = pos;
      push(`${id} 0 obj\n`);
      bodyBuilder();
      push('\nendobj\n');
    };

    addObj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
    addObj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${totalPages} >>`));

    pages.forEach((p, i) => {
      const pageId = 3 + i * 3;
      const contentId = 4 + i * 3;
      const imgId = 5 + i * 3;
      // Fit onto A4 portrait (595 x 842 pt) or landscape if wider
      const landscape = p.w > p.h;
      const pw = landscape ? 842 : 595;
      const ph = landscape ? 595 : 842;
      const margin = 16;
      const scale = Math.min((pw - margin * 2) / p.w, (ph - margin * 2) / p.h);
      const dw = p.w * scale;
      const dh = p.h * scale;
      const dx = (pw - dw) / 2;
      const dy = (ph - dh) / 2;
      const stream = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /Im0 Do Q\n`;

      addObj(pageId, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
      addObj(contentId, () => push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`));
      addObj(imgId, () => {
        push(`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`);
        push(p.bytes);
        push('\nendstream');
      });
    });

    const xrefPos = pos;
    const totalObjs = 3 + totalPages * 3;
    push(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
    for (let id = 1; id < totalObjs; id++) {
      push(String(offsets[id] || 0).padStart(10, '0') + ' 00000 n \n');
    }
    push(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  if ($('scanPdfInput')) {
    $('scanPdfInput').addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (!files.length) return;
      toast(`🧾 Building PDF from ${files.length} page(s)...`);
      try {
        const pages = [];
        for (const f of files) pages.push(await imageToEnhancedJpeg(f));
        const pdfBlob = buildPdfFromJpegs(pages);
        const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
        const pdfFile = new File([pdfBlob], `Scan_${stamp}.pdf`, { type: 'application/pdf' });
        await openUploadDialog([pdfFile]);
      } catch (err) {
        toast('Scan PDF failed: ' + err.message);
      }
    });
  }

  // ── Optional Local PIN App Lock ───────────────────────────────────────────
  const PIN_HASH_KEY = 'mpc_app_pin_hash';
  const hasAppPin = () => !!localStorage.getItem(PIN_HASH_KEY);

  async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str)));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function setAppPin(pin) {
    const h = await sha256Hex('mpc-pin:' + pin);
    localStorage.setItem(PIN_HASH_KEY, h);
    updateLockBtn();
  }

  function updateLockBtn() {
    const btn = $('lockAppBtn');
    if (btn) btn.classList.toggle('hidden', !hasAppPin());
  }

  function lockApp() {
    if (!hasAppPin()) return;
    $('pinLockOverlay').classList.remove('hidden');
    $('pinUnlockErr').classList.add('hidden');
    $('pinUnlockInput').value = '';
    setTimeout(() => $('pinUnlockInput').focus(), 50);
  }

  if ($('lockAppBtn')) $('lockAppBtn').addEventListener('click', lockApp);
  if ($('pinUnlockForm')) {
    $('pinUnlockForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const typed = $('pinUnlockInput').value.trim();
      const h = await sha256Hex('mpc-pin:' + typed);
      if (h === localStorage.getItem(PIN_HASH_KEY)) {
        $('pinLockOverlay').classList.add('hidden');
        $('pinUnlockErr').classList.add('hidden');
        $('pinUnlockInput').value = '';
      } else {
        $('pinUnlockErr').classList.remove('hidden');
        $('pinUnlockInput').value = '';
      }
    });
  }
  updateLockBtn();
  if (hasAppPin()) lockApp();

  // ── Top-Right Hamburger Menu ──────────────────────────────────────────────
  const hmBtn = $('hamburgerBtn');
  const hmMenu = $('hamburgerMenu');
  const closeHamburger = () => { if (hmMenu) hmMenu.classList.add('hidden'); };
  if (hmBtn && hmMenu) {
    hmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hmMenu.classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!hmMenu.contains(e.target) && e.target !== hmBtn) closeHamburger();
    });
  }
  if ($('menuStorageBtn')) $('menuStorageBtn').addEventListener('click', () => { closeHamburger(); if (state.user) $('storageBtn').click(); else toast('Sign in first'); });
  if ($('menuConfigBtn')) $('menuConfigBtn').addEventListener('click', () => { closeHamburger(); if (state.user) $('configBtn').click(); else toast('Sign in first'); });
  if ($('menuDesktopSyncBtn')) $('menuDesktopSyncBtn').addEventListener('click', () => { closeHamburger(); if (state.user) $('desktopSyncBtn').click(); else toast('Sign in first'); });

  // ── Device File Explorer (Scan, Filter, Sort, Upload+Thumb+Delete, Bulk) ──
  function feFileCategory(name, mime) {
    const m = String(mime || '').toLowerCase();
    const n = String(name || '').toLowerCase();
    if (m.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic|svg)$/.test(n)) return 'image';
    if (m.includes('pdf') || n.endsWith('.pdf')) return 'pdf';
    if (m.includes('word') || m.includes('document') || /\.(docx?|rtf|odt|txt)$/.test(n)) return 'doc';
    if (m.includes('sheet') || m.includes('excel') || m.includes('csv') || /\.(xlsx?|csv|ods)$/.test(n)) return 'excel';
    if (m.startsWith('video/') || /\.(mp4|mov|mkv|avi|webm|3gp)$/.test(n)) return 'video';
    if (m.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|flac)$/.test(n)) return 'audio';
    return 'other';
  }

  function feIsWhatsAppPath(relPath) {
    return /(^|\/)(whatsapp|com\.whatsapp|com\.whatsapp\.w4b|\.thumbnails)(\/|$)/i.test(String(relPath || ''));
  }

  async function feSaveThumbInDir(dirHandle, file, fileName) {
    if (!dirHandle || typeof dirHandle.getFileHandle !== 'function') return false;
    if (!String(file.type || '').startsWith('image/')) return false;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const maxSide = 260;
      let w = img.naturalWidth || img.width;
      let h = img.naturalHeight || img.height;
      if (!w || !h) return false;
      if (Math.max(w, h) > maxSide) {
        const s = maxSide / Math.max(w, h);
        w = Math.max(1, Math.round(w * s));
        h = Math.max(1, Math.round(h * s));
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.68));
      if (!blob) return false;
      const thumbHandle = await dirHandle.getFileHandle(fileName + '.thumb.jpg', { create: true });
      const writable = await thumbHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (e) {
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function feWalkRwHandle(dirHandle, folderLabel = '', out = []) {
    for await (const entry of dirHandle.values()) {
      const name = entry.name || '';
      if (!name || name.startsWith('.') || name.endsWith('.myprocloud') || name.endsWith('.thumb.jpg') || name.endsWith('.part')) continue;
      if (entry.kind === 'directory') {
        const nextLabel = folderLabel ? `${folderLabel}/${name}` : name;
        await feWalkRwHandle(entry, nextLabel, out);
      } else if (entry.kind === 'file') {
        try {
          const f = await entry.getFile();
          const folder = folderLabel || 'Root Folder';
          const relPath = folderLabel ? `${folderLabel}/${name}` : name;
          out.push({
            id: 'fe_' + Math.random().toString(36).slice(2, 10) + '_' + out.length,
            name,
            folder,
            relPath,
            size: f.size || 0,
            type: f.type || 'application/octet-stream',
            cat: feFileCategory(name, f.type),
            file: f,
            parentHandle: dirHandle,
            canDelete: true
          });
        } catch (e) {}
      }
    }
    return out;
  }

  function openDeviceFileExplorer() {
    if (!state.user) { toast('Please sign in to myProCloud first'); return; }

    const canRw = typeof window.showDirectoryPicker === 'function';
    const thumbCache = new Map();
    const getThumbUrl = (it) => {
      if (!it.file || !String(it.type || '').startsWith('image/')) return '';
      if (!thumbCache.has(it.id)) {
        try { thumbCache.set(it.id, URL.createObjectURL(it.file)); } catch (e) { thumbCache.set(it.id, ''); }
      }
      return thumbCache.get(it.id) || '';
    };
    const fe = {
      files: [],
      rootLabel: '',
      typeFilter: 'all',
      sortBy: 'folder',
      skipWa: true,
      searchOpen: false,
      searchQuery: '',
      selected: new Set(),
      busy: false,
      statusText: ''
    };

    const getFiltered = () => {
      const q = String(fe.searchQuery || '').trim().toLowerCase();
      let list = fe.files.filter((it) => {
        if (fe.skipWa && feIsWhatsAppPath(it.relPath)) return false;
        if (fe.typeFilter !== 'all' && it.cat !== fe.typeFilter) return false;
        if (q) {
          const hay = `${it.name} ${it.folder} ${it.relPath}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      if (fe.sortBy === 'alpha') {
        list.sort((a, b) => a.name.localeCompare(b.name));
      } else if (fe.sortBy === 'size-desc') {
        list.sort((a, b) => b.size - a.size);
      } else if (fe.sortBy === 'size-asc') {
        list.sort((a, b) => a.size - b.size);
      } else {
        list.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
      }
      return list;
    };

    const openFeFullPreview = (it) => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(10,10,14,0.97);display:flex;flex-direction:column;';
      const mime = String(it.type || '').toLowerCase();
      const nameL = String(it.name || '').toLowerCase();
      const objUrl = it.file ? URL.createObjectURL(it.file) : '';
      let bodyHtml = '';
      if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(nameL)) {
        bodyHtml = `<img src="${objUrl}" style="max-width:100%;max-height:100%;object-fit:contain;" />`;
      } else if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|3gp)$/.test(nameL)) {
        bodyHtml = `<video src="${objUrl}" controls autoplay style="max-width:100%;max-height:100%;"></video>`;
      } else if (mime.includes('pdf') || nameL.endsWith('.pdf')) {
        bodyHtml = `<iframe src="${objUrl}" style="width:100%;height:100%;border:0;background:#fff;"></iframe>`;
      } else {
        bodyHtml = `<div style="text-align:center;color:#fff;padding:24px;">
          <div style="font-size:64px;margin-bottom:12px;">${fileIcon({ mime: it.type, is_folder: false })}</div>
          <div style="font-size:16px;font-weight:700;">${esc(it.name)}</div>
          <div style="font-size:12px;opacity:.75;margin:6px 0 18px;">${fmtBytes(it.size)}</div>
          <a href="${objUrl}" download="${esc(it.name)}" class="btn primary sm">Download / Open</a>
        </div>`;
      }
      overlay.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;padding:10px 14px;background:rgba(0,0,0,0.65);color:#fff;">
          <button type="button" id="fePrevClose" style="background:none;border:0;color:#fff;font-size:22px;cursor:pointer;">←</button>
          <div style="flex:1;min-width:0;">
            <div style="font-size:14px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.name)}</div>
            <div style="font-size:11px;opacity:.75;">${esc(it.folder)} · ${fmtBytes(it.size)}</div>
          </div>
          <a href="${objUrl}" download="${esc(it.name)}" style="color:#fff;font-size:13px;text-decoration:none;padding:6px 10px;border:1px solid rgba(255,255,255,0.3);border-radius:8px;">⬇</a>
        </div>
        <div style="flex:1;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:0;">${bodyHtml}</div>`;
      document.body.appendChild(overlay);
      overlay.querySelector('#fePrevClose').addEventListener('click', () => {
        try { if (objUrl) URL.revokeObjectURL(objUrl); } catch (e) {}
        overlay.remove();
      });
    };

    const uploadAndReplaceOne = async (it) => {
      const fd = new FormData();
      fd.append('file', it.file);
      fd.append('relativePath', it.relPath);
      fd.append('cloudOnly', '1');
      const resp = await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
      if (!resp || !resp.ok || !resp.item || !resp.item.gdrive_file_id) {
        throw new Error('Upload verification failed');
      }
      // Save lightweight thumbnail + remove original file if read/write permission granted
      let deletedLocal = false;
      if (it.canDelete && it.parentHandle && typeof it.parentHandle.removeEntry === 'function') {
        await feSaveThumbInDir(it.parentHandle, it.file, it.name);
        try {
          await it.parentHandle.removeEntry(it.name);
          deletedLocal = true;
        } catch (e) {}
      }
      return { ok: true, deletedLocal };
    };

    const renderExplorer = () => {
      const filtered = getFiltered();
      const totalBytes = filtered.reduce((s, x) => s + (x.size || 0), 0);
      const selList = filtered.filter((x) => fe.selected.has(x.id));
      const selBytes = selList.reduce((s, x) => s + (x.size || 0), 0);

      let resultsHtml = '';
      if (!fe.files.length) {
        resultsHtml = `<div class="empty" style="padding:36px 16px;">
          <div class="big">📂</div>
          <div style="font-weight:700;color:var(--text);">No device folder scanned yet</div>
          <p style="font-size:12px;">Click <b>📂 Scan Device Folder</b> above to list all files &amp; images from your device, grouped folder-wise. ${canRw ? '' : '<em>(Note: deleting original local files requires Chrome/Edge on Desktop.)</em>'}</p>
        </div>`;
      } else if (!filtered.length) {
        resultsHtml = `<div class="empty" style="padding:28px 16px;">
          <div class="big">🔍</div>
          <div style="font-weight:600;color:var(--text);">No files match this filter</div>
        </div>`;
      } else if (fe.sortBy === 'folder') {
        const groups = new Map();
        for (const it of filtered) {
          if (!groups.has(it.folder)) groups.set(it.folder, []);
          groups.get(it.folder).push(it);
        }
        resultsHtml = Array.from(groups.entries()).map(([folder, items]) => {
          const gBytes = items.reduce((s, x) => s + (x.size || 0), 0);
          return `<div class="fe-folder-group">
            <div class="fe-folder-head">
              <span>📁 ${esc(folder)} <span style="font-weight:500;color:var(--muted);">(${items.length} · ${fmtBytes(gBytes)})</span></span>
              <button type="button" class="btn sm" data-fe-selfolder="${esc(folder)}">Select Folder</button>
            </div>
            ${items.map((it) => renderFileRow(it)).join('')}
          </div>`;
        }).join('');
      } else {
        resultsHtml = `<div class="fe-folder-group">${filtered.map((it) => renderFileRow(it)).join('')}</div>`;
      }

      const selImgCount = selList.filter((x) => x.cat === 'image' || String(x.type || '').startsWith('image/')).length;
      const bulkHtml = selList.length
        ? `<div class="fe-bulk-bar">
            <span style="font-weight:700;font-size:13px;">${selList.length} selected (${fmtBytes(selBytes)})</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${selImgCount > 0 ? `<button type="button" class="btn sm primary" id="feFindSimilarBtn" ${fe.busy ? 'disabled' : ''}>✨ Find Similar (${selImgCount})</button>` : ''}
              <button type="button" class="btn sm green" id="feBulkUploadBtn" ${fe.busy ? 'disabled' : ''}>⬆️ Upload (${selList.length}) to ProDrive</button>
              <button type="button" class="btn sm danger" id="feBulkDeleteBtn" ${fe.busy ? 'disabled' : ''}>🗑️ Delete (${selList.length})</button>
              <button type="button" class="btn sm" id="feBulkClearBtn">Clear</button>
            </div>
          </div>`
        : '';

      const root = $('modalRoot');
      root.innerHTML = `<div class="modal-backdrop" id="modalBackdrop">
        <div class="modal fe-modal">
          <div class="upload-sheet-head" style="margin-bottom:10px;">
            <div class="left">
              <button type="button" class="icon-btn" id="feCloseBtn" title="Close">✕</button>
              <h3>📂 File Explorer</h3>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <button type="button" class="icon-btn" id="feSearchToggleBtn" title="Search / Filter files" style="${fe.searchOpen || fe.searchQuery ? 'color:var(--accent);border-color:var(--accent);' : ''}">🔍</button>
              <button type="button" class="btn primary sm" id="feScanBtn" ${fe.busy ? 'disabled' : ''}>📂 Scan Device Folder</button>
              <input id="feFallbackInput" type="file" webkitdirectory multiple class="hidden" />
            </div>
          </div>

          ${(fe.searchOpen || fe.searchQuery) ? `<div style="display:flex;gap:6px;margin-bottom:10px;align-items:center;">
            <input id="feSearchInput" type="search" value="${esc(fe.searchQuery)}" placeholder="Filter by filename, folder, .pdf, .jpg..." style="flex:1;padding:8px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--text);font-size:13px;" />
            ${fe.searchQuery ? '<button type="button" class="btn sm" id="feSearchClearBtn">✕</button>' : ''}
          </div>` : ''}

          <div class="fe-controls">
            <div class="filter-pills" style="flex:1;">
              ${[['all', 'All'], ['image', '🖼️ Images'], ['pdf', '📕 PDF'], ['doc', '📄 Docs'], ['excel', '📊 Excel'], ['video', '🎬 Video'], ['audio', '🎵 Audio'], ['other', '📎 Other']]
                .map(([k, lbl]) => `<button type="button" class="filter-pill${fe.typeFilter === k ? ' active' : ''}" data-fe-type="${k}">${lbl}</button>`)
                .join('')}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <label class="check-row" style="font-size:12px;" title="Automatically skip WhatsApp folders">
                <input id="feSkipWa" type="checkbox" ${fe.skipWa ? 'checked' : ''} />
                <span>Skip WhatsApp</span>
              </label>
              <select id="feSortSel" class="sort-select" aria-label="Sort device files">
                <option value="folder" ${fe.sortBy === 'folder' ? 'selected' : ''}>Folder-wise</option>
                <option value="alpha" ${fe.sortBy === 'alpha' ? 'selected' : ''}>Alphabet A–Z</option>
                <option value="size-desc" ${fe.sortBy === 'size-desc' ? 'selected' : ''}>Size: Largest</option>
                <option value="size-asc" ${fe.sortBy === 'size-asc' ? 'selected' : ''}>Size: Smallest</option>
              </select>
              ${filtered.length ? `<button type="button" class="btn sm" id="feSelectAllBtn">Select All (${filtered.length})</button>` : ''}
            </div>
          </div>

          ${fe.rootLabel ? `<div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Scanned: <b>${esc(fe.rootLabel)}</b> · Showing <b>${filtered.length}</b> file(s) · Total <b>${fmtBytes(totalBytes)}</b></div>` : ''}
          ${fe.statusText ? `<div class="pill blue" style="margin-bottom:8px;width:100%;justify-content:center;">${esc(fe.statusText)}</div>` : ''}
          ${bulkHtml}

          <div class="fe-results">${resultsHtml}</div>
        </div>
      </div>`;
      root.classList.remove('hidden');

      $('modalBackdrop').addEventListener('click', (e) => { if (e.target.id === 'modalBackdrop') closeModal(); });
      $('feCloseBtn').addEventListener('click', closeModal);

      if ($('feSearchToggleBtn')) {
        $('feSearchToggleBtn').addEventListener('click', () => {
          fe.searchOpen = !fe.searchOpen;
          if (!fe.searchOpen) fe.searchQuery = '';
          renderExplorer();
          if (fe.searchOpen && $('feSearchInput')) $('feSearchInput').focus();
        });
      }
      if ($('feSearchInput')) {
        $('feSearchInput').addEventListener('input', (e) => {
          fe.searchQuery = e.target.value;
          const pos = e.target.selectionStart;
          renderExplorer();
          const el = $('feSearchInput');
          if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (_) {} }
        });
      }
      if ($('feSearchClearBtn')) {
        $('feSearchClearBtn').addEventListener('click', () => {
          fe.searchQuery = '';
          renderExplorer();
          if ($('feSearchInput')) $('feSearchInput').focus();
        });
      }
      root.querySelectorAll('[data-fe-preview]').forEach((el) => {
        el.addEventListener('click', () => {
          const it = fe.files.find((x) => x.id === el.dataset.fePreview);
          if (it) openFeFullPreview(it);
        });
      });

      $('feScanBtn').addEventListener('click', async () => {
        if (canRw) {
          try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            fe.statusText = `Scanning "${handle.name}"...`;
            fe.busy = true;
            renderExplorer();
            const found = await feWalkRwHandle(handle, handle.name, []);
            fe.files = found;
            fe.rootLabel = handle.name;
            fe.selected.clear();
            fe.statusText = '';
            fe.busy = false;
            renderExplorer();
          } catch (err) {
            fe.busy = false;
            fe.statusText = '';
            if (err.name !== 'AbortError') toast('Scan error: ' + err.message);
            renderExplorer();
          }
        } else {
          $('feFallbackInput').click();
        }
      });

      $('feFallbackInput').addEventListener('change', (e) => {
        const picked = Array.from(e.target.files || []);
        e.target.value = '';
        if (!picked.length) return;
        fe.files = picked.map((f, idx) => {
          const rel = f.webkitRelativePath || f.name;
          const parts = rel.split('/');
          const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : 'Selected Files';
          return {
            id: 'fef_' + idx + '_' + Date.now(),
            name: f.name,
            folder,
            relPath: rel,
            size: f.size || 0,
            type: f.type || 'application/octet-stream',
            cat: feFileCategory(f.name, f.type),
            file: f,
            parentHandle: null,
            canDelete: false
          };
        });
        fe.rootLabel = fe.files[0] ? fe.files[0].folder.split('/')[0] : 'Selected';
        fe.selected.clear();
        renderExplorer();
      });

      root.querySelectorAll('[data-fe-type]').forEach((b) => {
        b.addEventListener('click', () => { fe.typeFilter = b.dataset.feType; fe.selected.clear(); renderExplorer(); });
      });
      $('feSkipWa').addEventListener('change', (e) => { fe.skipWa = e.target.checked; fe.selected.clear(); renderExplorer(); });
      $('feSortSel').addEventListener('change', (e) => { fe.sortBy = e.target.value; renderExplorer(); });

      if ($('feSelectAllBtn')) {
        $('feSelectAllBtn').addEventListener('click', () => {
          getFiltered().forEach((x) => fe.selected.add(x.id));
          renderExplorer();
        });
      }
      if ($('feBulkClearBtn')) {
        $('feBulkClearBtn').addEventListener('click', () => { fe.selected.clear(); renderExplorer(); });
      }

      root.querySelectorAll('[data-fe-selfolder]').forEach((b) => {
        b.addEventListener('click', () => {
          const fn = b.dataset.feSelfolder;
          getFiltered().filter((x) => x.folder === fn).forEach((x) => fe.selected.add(x.id));
          renderExplorer();
        });
      });

      root.querySelectorAll('[data-fe-cb]').forEach((cb) => {
        cb.addEventListener('change', () => {
          if (cb.checked) fe.selected.add(cb.dataset.feCb);
          else fe.selected.delete(cb.dataset.feCb);
          renderExplorer();
        });
      });

      // Single: Upload to ProDrive (thumbnail + delete original)
      root.querySelectorAll('[data-fe-upload]').forEach((b) => {
        b.addEventListener('click', async () => {
          const it = fe.files.find((x) => x.id === b.dataset.feUpload);
          if (!it || fe.busy) return;
          fe.busy = true;
          fe.statusText = `Uploading "${it.name}" to ProDrive...`;
          renderExplorer();
          try {
            const res = await uploadAndReplaceOne(it);
            fe.files = fe.files.filter((x) => x.id !== it.id);
            fe.selected.delete(it.id);
            toast(res.deletedLocal ? `✅ Uploaded "${it.name}", kept thumbnail & deleted original` : `✅ Uploaded "${it.name}" to ProDrive (Cloud Only)`);
            await loadFiles(state.parentId);
          } catch (err) {
            toast('Upload failed: ' + err.message);
          } finally {
            fe.busy = false;
            fe.statusText = '';
            renderExplorer();
          }
        });
      });

      // Single: Delete with confirmation
      root.querySelectorAll('[data-fe-del]').forEach((b) => {
        b.addEventListener('click', async () => {
          const it = fe.files.find((x) => x.id === b.dataset.feDel);
          if (!it) return;
          if (!confirm(`Are you sure you want to delete "${it.name}"?`)) return;
          if (it.canDelete && it.parentHandle && typeof it.parentHandle.removeEntry === 'function') {
            try {
              await it.parentHandle.removeEntry(it.name);
              fe.files = fe.files.filter((x) => x.id !== it.id);
              fe.selected.delete(it.id);
              toast(`🗑️ Deleted "${it.name}" from device`);
            } catch (err) {
              toast('Delete failed: ' + err.message);
            }
          } else {
            fe.files = fe.files.filter((x) => x.id !== it.id);
            fe.selected.delete(it.id);
            toast(`Removed "${it.name}" from list (browser cannot delete original directly)`);
          }
          renderExplorer();
        });
      });

      // Find Similar Images (offline perceptual dHash + color + aspect)
      if ($('feFindSimilarBtn')) {
        $('feFindSimilarBtn').addEventListener('click', async () => {
          const seeds = getFiltered().filter((x) => fe.selected.has(x.id) && (x.cat === 'image' || String(x.type || '').startsWith('image/')));
          if (!seeds.length || fe.busy) return;
          fe.busy = true;
          fe.statusText = `Analyzing ${seeds.length} selected image(s) to find similar photos...`;
          renderExplorer();

          const getFp = (file) => new Promise((resolve) => {
            if (!file) return resolve(null);
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
              try {
                const c = document.createElement('canvas');
                c.width = 9; c.height = 8;
                const ctx = c.getContext('2d');
                ctx.drawImage(img, 0, 0, 9, 8);
                const d = ctx.getImageData(0, 0, 9, 8).data;
                let hash = '';
                let rS = 0, gS = 0, bS = 0;
                for (let y = 0; y < 8; y++) {
                  for (let x = 0; x < 8; x++) {
                    const i1 = (y * 9 + x) * 4;
                    const i2 = (y * 9 + x + 1) * 4;
                    const l1 = d[i1] * 0.299 + d[i1 + 1] * 0.587 + d[i1 + 2] * 0.114;
                    const l2 = d[i2] * 0.299 + d[i2 + 1] * 0.587 + d[i2 + 2] * 0.114;
                    hash += l1 > l2 ? '1' : '0';
                    rS += d[i1]; gS += d[i1 + 1]; bS += d[i1 + 2];
                  }
                }
                const aspect = (img.naturalWidth || 1) / (img.naturalHeight || 1);
                URL.revokeObjectURL(url);
                resolve({ hash, r: rS / 64 / 255, g: gS / 64 / 255, b: bS / 64 / 255, aspect });
              } catch (e) { URL.revokeObjectURL(url); resolve(null); }
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
            img.src = url;
          });

          const simScore = (a, b) => {
            let diff = 0;
            for (let i = 0; i < 64; i++) if (a.hash[i] !== b.hash[i]) diff++;
            const struct = 1 - diff / 64;
            const cDist = (Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b)) / 3;
            const color = Math.max(0, 1 - cDist * 2.2);
            const asp = Math.min(a.aspect, b.aspect) / Math.max(a.aspect, b.aspect);
            let s = struct * 0.55 + color * 0.30 + asp * 0.15;
            if (diff <= 6) s = Math.max(s, 0.94);
            return Math.round(Math.min(1, s) * 100);
          };

          const seedFps = (await Promise.all(seeds.map((s) => getFp(s.file)))).filter(Boolean);
          const candidates = fe.files.filter((x) => x.cat === 'image' || String(x.type || '').startsWith('image/'));
          const seedIds = new Set(seeds.map((s) => s.id));
          const matchedIds = new Set();
          for (const c of candidates) {
            if (seedIds.has(c.id)) { matchedIds.add(c.id); continue; }
            const fp = await getFp(c.file);
            if (!fp) continue;
            const best = Math.max(...seedFps.map((sf) => simScore(sf, fp)));
            if (best >= 65) matchedIds.add(c.id);
          }
          fe.selected = matchedIds;
          fe.busy = false;
          fe.statusText = `✨ Found & selected ${matchedIds.size} similar image(s) (65%+ match)`;
          renderExplorer();
        });
      }

      // Bulk: Upload Selected (4x parallel)
      if ($('feBulkUploadBtn')) {
        $('feBulkUploadBtn').addEventListener('click', async () => {
          const batch = getFiltered().filter((x) => fe.selected.has(x.id));
          if (!batch.length || fe.busy) return;
          fe.busy = true;
          let cursor = 0;
          let done = 0;
          let okCount = 0;
          let delCount = 0;
          const okIds = new Set();
          fe.statusText = `Uploading 0/${batch.length} to ProDrive...`;
          renderExplorer();

          const worker = async () => {
            while (cursor < batch.length) {
              const it = batch[cursor++];
              try {
                const res = await uploadAndReplaceOne(it);
                okIds.add(it.id);
                okCount += 1;
                if (res.deletedLocal) delCount += 1;
              } catch (e) {}
              done += 1;
              fe.statusText = `Uploading ${done}/${batch.length} to ProDrive...`;
              const pill = document.querySelector('.fe-modal .pill.blue');
              if (pill) pill.textContent = fe.statusText;
            }
          };

          await Promise.all(Array.from({ length: Math.min(4, batch.length) }, () => worker()));
          fe.files = fe.files.filter((x) => !okIds.has(x.id));
          okIds.forEach((id) => fe.selected.delete(id));
          fe.busy = false;
          fe.statusText = '';
          toast(`✅ Uploaded ${okCount}/${batch.length} to ProDrive${delCount ? ` · deleted ${delCount} original(s)` : ''}`);
          await loadFiles(state.parentId);
          renderExplorer();
        });
      }

      // Bulk: Delete Selected with EXPLICIT QUANTITY confirmation
      if ($('feBulkDeleteBtn')) {
        $('feBulkDeleteBtn').addEventListener('click', async () => {
          const batch = getFiltered().filter((x) => fe.selected.has(x.id));
          const qty = batch.length;
          if (!qty) return;
          if (!confirm(`You are deleting bulk files: ${qty} file(s) selected to be deleted from your device.\n\nAre you sure you want to delete them?`)) return;
          let deleted = 0;
          const removedIds = new Set();
          for (const it of batch) {
            if (it.canDelete && it.parentHandle && typeof it.parentHandle.removeEntry === 'function') {
              try {
                await it.parentHandle.removeEntry(it.name);
                deleted += 1;
                removedIds.add(it.id);
              } catch (e) {}
            } else {
              removedIds.add(it.id);
            }
          }
          fe.files = fe.files.filter((x) => !removedIds.has(x.id));
          removedIds.forEach((id) => fe.selected.delete(id));
          toast(deleted ? `🗑️ Deleted ${deleted}/${qty} file(s) from device` : `Removed ${removedIds.size} file(s) from list`);
          renderExplorer();
        });
      }
    };

    const renderFileRow = (it) => {
      const checked = fe.selected.has(it.id);
      const tUrl = getThumbUrl(it);
      const thumbHtml = tUrl
        ? `<img src="${tUrl}" alt="${esc(it.name)}" data-fe-preview="${esc(it.id)}" style="width:46px;height:46px;object-fit:cover;border-radius:8px;flex-shrink:0;cursor:pointer;border:1px solid var(--border);" />`
        : `<span data-fe-preview="${esc(it.id)}" style="width:46px;height:46px;display:inline-flex;align-items:center;justify-content:center;border-radius:8px;background:var(--surface);border:1px solid var(--border);font-size:22px;flex-shrink:0;cursor:pointer;">${fileIcon({ mime: it.type, is_folder: false })}</span>`;
      return `<div class="fe-file-row${checked ? ' selected' : ''}">
        <div class="fe-file-info">
          <input type="checkbox" class="item-select-cb" data-fe-cb="${esc(it.id)}" ${checked ? 'checked' : ''} />
          ${thumbHtml}
          <div style="min-width:0;flex:1;cursor:pointer;" data-fe-preview="${esc(it.id)}">
            <div class="fe-file-name" title="${esc(it.name)}">${esc(it.name)}</div>
            <div class="fe-file-sub">${esc(it.folder)} · ${fmtBytes(it.size)} · <span style="color:var(--accent);">Tap to view</span></div>
          </div>
        </div>
        <div class="fe-file-actions">
          <button type="button" class="btn sm green" data-fe-upload="${esc(it.id)}" ${fe.busy ? 'disabled' : ''}>Upload to ProDrive</button>
          <button type="button" class="btn sm danger" data-fe-del="${esc(it.id)}" ${fe.busy ? 'disabled' : ''}>Delete</button>
        </div>
      </div>`;
    };

    renderExplorer();
  }

  if ($('menuFileExplorerBtn')) {
    $('menuFileExplorerBtn').addEventListener('click', () => {
      closeHamburger();
      openDeviceFileExplorer();
    });
  }

  // Boot
  checkSession().then(() => {
    if (state.user) {
      runAutoFolderSync();
      if (pendingLaunchFiles.length) {
        const batch = pendingLaunchFiles.splice(0, pendingLaunchFiles.length);
        openUploadDialog(batch);
      }
    }
  });
})();
