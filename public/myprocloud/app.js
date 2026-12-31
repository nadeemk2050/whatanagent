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

  function renderItems() {
    const wrap = $('itemsContainer');
    const metaEl = $('pathMeta');
    if (metaEl) {
      const n = state.items.length;
      metaEl.textContent = n === 1 ? '1 item' : `${n} items`;
    }
    const vb = $('viewToggleBtn');
    vb.textContent = state.view === 'grid' ? '☰' : '⊞';
    vb.title = state.view === 'grid' ? 'Switch to List View' : 'Switch to Grid View';

    if (!state.items.length) {
      wrap.innerHTML = `<div class="empty">
        <div class="big">☁️</div>
        <div style="font-size:15px;font-weight:600;color:var(--text);">This folder is empty</div>
        <p style="font-size:13px;">Drop files here, click Upload, take a photo on mobile, or sync from your Desktop/myProCloud folder.</p>
      </div>`;
      return;
    }

    if (state.view === 'grid') {
      wrap.innerHTML = `<div class="grid">${state.items.map((it) => {
        const isImg = !it.is_folder && String(it.mime || '').startsWith('image/');
        const thumb = isImg
          ? `<img src="${esc(it.thumb_url)}" alt="" loading="lazy" onerror="this.outerHTML='<span>${fileIcon(it)}</span>'" />`
          : `<span>${fileIcon(it)}</span>`;
        const badge = (!it.is_folder && it.cloud_only)
          ? `<span class="cloud-badge" title="Cloud Only: full file stored on Google Drive, thumbnail only on device">☁️ Cloud Only</span>`
          : '';
        return `<div class="item-card" data-id="${esc(it.gdrive_file_id)}">
          <div class="thumb-box" data-open="${esc(it.gdrive_file_id)}">${thumb}${badge}</div>
          <div class="item-name" data-open="${esc(it.gdrive_file_id)}" title="${esc(it.name)}">${esc(it.name)}</div>
          <div class="item-meta">
            <span>${it.is_folder ? 'Folder' : fmtBytes(it.size)}</span>
            <span>${it.cloud_only ? 'Thumb on device' : (it.is_folder ? '' : 'Local+Cloud')}</span>
          </div>
          <div class="item-actions">
            ${it.is_folder ? '' : `<button class="btn sm" data-dl="${esc(it.gdrive_file_id)}" title="Download">⬇️</button>`}
            ${it.is_folder ? '' : (it.cloud_only
              ? `<button class="btn sm green" data-restore="${esc(it.gdrive_file_id)}" title="Keep full copy on device">💾</button>`
              : `<button class="btn sm" data-cloudonly="${esc(it.gdrive_file_id)}" title="Cloud Only (delete full copy from desktop, keep thumbnail)">☁️</button>`)}
            <button class="btn sm" data-rename="${esc(it.gdrive_file_id)}" title="Rename">✏️</button>
            <button class="btn sm danger" data-del="${esc(it.gdrive_file_id)}" title="Delete">🗑️</button>
          </div>
        </div>`;
      }).join('')}</div>`;
    } else {
      wrap.innerHTML = `<div class="table-wrap"><table>
        <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Sync Mode</th><th>Actions</th></tr></thead>
        <tbody>${state.items.map((it) => `<tr>
          <td><span style="cursor:pointer;font-weight:600;" data-open="${esc(it.gdrive_file_id)}">${fileIcon(it)} ${esc(it.name)}</span></td>
          <td>${it.is_folder ? 'Folder' : esc((it.mime || '').split('/')[1] || 'file')}</td>
          <td>${it.is_folder ? '—' : fmtBytes(it.size)}</td>
          <td>${it.is_folder ? '—' : (it.cloud_only ? '<span class="pill blue">☁️ Cloud Only</span>' : '<span class="pill green">Local + Cloud</span>')}</td>
          <td style="display:flex;gap:4px;">
            ${it.is_folder ? '' : `<button class="btn sm" data-dl="${esc(it.gdrive_file_id)}">Download</button>`}
            ${it.is_folder ? '' : (it.cloud_only
              ? `<button class="btn sm green" data-restore="${esc(it.gdrive_file_id)}">Restore Local</button>`
              : `<button class="btn sm" data-cloudonly="${esc(it.gdrive_file_id)}">Cloud Only</button>`)}
            <button class="btn sm" data-rename="${esc(it.gdrive_file_id)}">Rename</button>
            <button class="btn sm danger" data-del="${esc(it.gdrive_file_id)}">Delete</button>
          </td>
        </tr>`).join('')}</tbody>
      </table></div>`;
    }

    const byId = (id) => state.items.find((x) => x.gdrive_file_id === id);

    wrap.querySelectorAll('[data-open]').forEach((el) => {
      el.addEventListener('click', () => {
        const it = byId(el.dataset.open);
        if (!it) return;
        if (it.is_folder) {
          state.search = '';
          $('searchInput').value = '';
          loadFiles(it.gdrive_file_id);
        } else {
          showPreview(it);
        }
      });
    });

    wrap.querySelectorAll('[data-dl]').forEach((el) => {
      el.addEventListener('click', () => {
        const it = byId(el.dataset.dl);
        if (it) window.open(it.download_url, '_blank');
      });
    });

    wrap.querySelectorAll('[data-cloudonly]').forEach((el) => {
      el.addEventListener('click', async () => {
        const it = byId(el.dataset.cloudonly);
        if (!it) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}/cloud-only`, { method: 'POST' });
          toast(`☁️ "${it.name}" set to Cloud Only (desktop keeps thumbnail only)`);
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
        if (!it || !confirm(`Move "${it.name}" to Google Drive Trash?`)) return;
        try {
          await api(`/myprocloud/api/files/${it.gdrive_file_id}`, { method: 'DELETE' });
          toast('Moved to Drive Trash');
          await loadFiles(state.parentId);
        } catch (err) { toast('Error: ' + err.message); }
      });
    });
  }

  function showPreview(it) {
    const m = String(it.mime || '');
    let mediaHtml = `<div class="empty"><div class="big">${fileIcon(it)}</div><div>${esc(it.name)}</div><div style="font-size:12px;margin-top:6px;">${fmtBytes(it.size)}</div></div>`;
    if (m.startsWith('image/')) mediaHtml = `<img class="preview-media" src="${esc(it.preview_url)}" alt="${esc(it.name)}" />`;
    else if (m.startsWith('video/')) mediaHtml = `<video class="preview-media" src="${esc(it.preview_url)}" controls></video>`;
    else if (m.startsWith('audio/')) mediaHtml = `<audio src="${esc(it.preview_url)}" controls style="width:100%;"></audio>`;
    else if (m.includes('pdf')) mediaHtml = `<iframe src="${esc(it.preview_url)}" style="width:100%;height:62vh;border:0;border-radius:10px;background:#fff;"></iframe>`;

    openModal(`
      <h3>${fileIcon(it)} ${esc(it.name)}</h3>
      <div style="margin-bottom:12px;font-size:12px;color:var(--muted);">
        ${fmtBytes(it.size)} · ${it.cloud_only ? '☁️ Cloud Only (thumbnail only on desktop)' : '💾 Local + Cloud'}
      </div>
      ${mediaHtml}
      <div class="modal-foot">
        <a class="btn primary" href="${esc(it.download_url)}" target="_blank">⬇️ Download Full File</a>
        <button class="btn" id="closePrevBtn">Close</button>
      </div>
    `, true);
    $('closePrevBtn').addEventListener('click', closeModal);
  }

  async function loadFiles(parentId, refresh = false) {
    if (!state.user) return;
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
              <button type="button" class="uf-clear" id="udClearName" title="Clear name">✕</button>
            </div>
          </div>`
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
        $('udClearName').addEventListener('click', () => {
          const { ext } = splitExt(customNames[0] || first.name);
          inp.value = ext;
          customNames[0] = ext;
          inp.focus();
          inp.setSelectionRange(0, 0);
        });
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

    // Create / Update
    for (const [rel, fh] of Object.entries(filesMap)) {
      const file = await fh.getFile();
      const prev = known[rel];
      if (!prev || prev.size !== file.size || prev.lastModified !== file.lastModified) {
        const cloudRel = prefix ? `${prefix}/${rel}` : rel;
        const fd = new FormData();
        fd.append('file', file);
        fd.append('relativePath', cloudRel);
        if (state.user.auto_cloud_only) fd.append('cloudOnly', '1');
        try {
          const resp = await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
          known[rel] = {
            size: file.size,
            lastModified: file.lastModified,
            gdrive_file_id: resp.item ? resp.item.gdrive_file_id : (prev ? prev.gdrive_file_id : '')
          };
          changed += 1;
        } catch (err) { /* retry next cycle */ }
      }
    }

    // Delete (CRUD sync when a previously synced file is removed locally)
    if (rec.sync_deletes !== false) {
      for (const rel of Object.keys(known)) {
        if (!filesMap[rel]) {
          const fid = known[rel] && known[rel].gdrive_file_id;
          if (fid) {
            try { await api(`/myprocloud/api/files/${fid}`, { method: 'DELETE' }); } catch (err) {}
          }
          delete known[rel];
          changed += 1;
        }
      }
    }

    rec.known = known;
    rec.last_sync_at = Date.now();
    rec.files_count = Object.keys(filesMap).length;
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

  setInterval(runAutoFolderSync, 20000);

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

      <div class="card" style="background:var(--surface);padding:12px;">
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

      <div class="modal-foot">
        <button class="btn" id="closeConfigBtn">Close</button>
      </div>
    `, true);

    $('closeConfigBtn').addEventListener('click', closeModal);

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

  // Boot
  checkSession().then(() => {
    if (state.user && pendingLaunchFiles.length) {
      const batch = pendingLaunchFiles.splice(0, pendingLaunchFiles.length);
      openUploadDialog(batch);
    }
  });
})();
