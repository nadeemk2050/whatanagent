/* ============================================================================
 * ☁️ myProCloud — Web App & PWA Client
 * ==========================================================================*/
(function () {
  'use strict';

  const state = {
    tab: 'cloud',
    user: null,
    token: localStorage.getItem('mpc_token') || '',
    parentId: '',
    breadcrumbs: [],
    items: [],
    view: localStorage.getItem('mpc_view') || 'grid',
    search: '',
    drives: [],
    users: [],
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

  function fmtTime(ms) {
    if (!ms) return 'never';
    const d = new Date(Number(ms));
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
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

  // ── PWA Install & Service Worker ──────────────────────────────────────────
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/myprocloud/sw.js').catch(() => {});
  }
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    $('installPwaBtn').classList.remove('hidden');
  });
  $('installPwaBtn').addEventListener('click', async () => {
    if (!state.deferredInstall) return;
    state.deferredInstall.prompt();
    await state.deferredInstall.userChoice.catch(() => {});
    state.deferredInstall = null;
    $('installPwaBtn').classList.add('hidden');
  });

  // ── Tabs ──────────────────────────────────────────────────────────────────
  document.querySelectorAll('.tab-btn[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  function switchTab(name) {
    state.tab = name;
    document.querySelectorAll('.tab-btn[data-tab]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === name);
    });
    $('tabCloud').classList.toggle('hidden', name !== 'cloud');
    $('tabAdmin').classList.toggle('hidden', name !== 'admin');
    if (name === 'admin') loadAdmin();
    if (name === 'cloud' && state.user) loadFiles(state.parentId);
  }

  // ── Auth ──────────────────────────────────────────────────────────────────
  function renderAuthChrome() {
    const signedIn = !!state.user;
    $('loginCard').classList.toggle('hidden', signedIn);
    $('explorerCard').classList.toggle('hidden', !signedIn);
    $('userPill').classList.toggle('hidden', !signedIn);
    $('desktopSyncBtn').classList.toggle('hidden', !signedIn);
    $('logoutBtn').classList.toggle('hidden', !signedIn);
    if (signedIn) {
      $('userPill').textContent = `● ${state.user.username}`;
      $('autoCloudOnlyToggle').checked = !!state.user.auto_cloud_only;
    }
  }

  async function checkSession() {
    try {
      const res = await api('/myprocloud/api/auth/me');
      state.user = res.user;
      state.parentId = res.user.gdrive_folder_id;
      renderAuthChrome();
      await loadFiles(state.parentId);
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
      toast(val ? 'Auto Cloud-Only enabled for new uploads' : 'Auto Cloud-Only turned off');
    } catch (err) {
      toast('Error: ' + err.message);
      e.target.checked = !val;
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
    if (state.search) {
      el.innerHTML = `<span class="crumb" data-id="${esc(state.user.gdrive_folder_id)}">🏠 Root</span> <span>›</span> <span class="crumb current">Search: "${esc(state.search)}"</span>`;
    } else {
      el.innerHTML = state.breadcrumbs.map((c, idx) => {
        const last = idx === state.breadcrumbs.length - 1;
        return `<span class="crumb${last ? ' current' : ''}" data-id="${esc(c.id)}">${idx === 0 ? '🏠 ' : ''}${esc(c.name)}</span>`;
      }).join(' <span>›</span> ');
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
    $('viewToggleBtn').textContent = state.view === 'grid' ? '☰ List' : '⊞ Grid';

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

  async function uploadFileList(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const status = $('uploadStatus');
    status.classList.remove('hidden');
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      status.textContent = `Uploading ${i + 1}/${files.length}: ${f.name}...`;
      const fd = new FormData();
      fd.append('file', f);
      fd.append('parentId', state.parentId);
      if (f.webkitRelativePath) fd.append('relativePath', f.webkitRelativePath);
      if (state.user && state.user.auto_cloud_only) fd.append('cloudOnly', '1');
      try {
        await api('/myprocloud/api/files/upload', { method: 'POST', body: fd });
        ok += 1;
      } catch (err) {
        toast(`Failed ${f.name}: ${err.message}`);
      }
    }
    status.classList.add('hidden');
    toast(`Uploaded ${ok}/${files.length} file(s) to Google Drive`);
    await loadFiles(state.parentId);
  }

  $('fileInput').addEventListener('change', (e) => { uploadFileList(e.target.files); e.target.value = ''; });
  $('folderInput').addEventListener('change', (e) => { uploadFileList(e.target.files); e.target.value = ''; });
  $('cameraInput').addEventListener('change', (e) => { uploadFileList(e.target.files); e.target.value = ''; });

  const dz = $('dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer && e.dataTransfer.files) uploadFileList(e.dataTransfer.files);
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
      <div class="card" style="background:#0a1020;margin-bottom:12px;">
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
      <div class="card" style="background:#0a1020;">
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

  // ── Admin: Manage Staff Users ─────────────────────────────────────────────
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
      toast('Admin load error: ' + err.message);
    }
  }

  function renderAdmin() {
    const dg = $('driveSummaryGrid');
    dg.innerHTML = state.drives.map((d) => `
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
      <td>${u.auto_cloud_only ? '<span class="pill blue">Auto ON</span>' : 'Manual'}</td>
      <td>${fmtTime(u.last_sync_at)}</td>
      <td><span class="pill ${u.status === 'active' ? 'green' : 'amber'}">${esc(u.status)}</span></td>
      <td style="display:flex;gap:4px;">
        <button class="btn sm" data-rescan="${u.id}">↻ Scan</button>
        <button class="btn sm" data-pw="${u.id}">🔑 Password</button>
        <button class="btn sm" data-pause="${u.id}">${u.status === 'active' ? 'Pause' : 'Resume'}</button>
        <button class="btn sm danger" data-deluser="${u.id}">Delete</button>
      </td>
    </tr>`).join('');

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
        <label class="check-row" style="margin-bottom:10px;">
          <input id="cuAutoCloud" type="checkbox" />
          <span>Auto Cloud-Only (after upload, keep thumbnail only on desktop)</span>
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
        const res = await api('/myprocloud/api/admin/users', {
          method: 'POST',
          json: {
            drive_id: Number($('cuDrive').value),
            username: $('cuUsername').value.trim(),
            display_name: $('cuDisplay').value.trim(),
            password: $('cuPassword').value,
            quota_gb: Number($('cuQuota').value) || 0,
            auto_cloud_only: $('cuAutoCloud').checked
          }
        });
        await loadAdmin();
        openModal(`
          <h3>✅ User Created!</h3>
          <p style="font-size:13px;color:var(--muted);">
            Private Google Drive folder created for <b>${esc(res.user.username)}</b>:
            <a href="${esc(res.user.folder_url)}" target="_blank">Open in Google Drive ↗</a>
          </p>
          <div class="field">
            <label>Desktop Sync Token (saved inside downloaded sync script — shown once)</label>
            <div class="code-box">${esc(res.sync_token)}</div>
          </div>
          <div class="modal-foot">
            <button class="btn primary" id="doneCuBtn">Done</button>
          </div>
        `);
        $('doneCuBtn').addEventListener('click', closeModal);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = 'Create User & GDrive Folder';
      }
    });
  });

  // Boot
  checkSession();
})();
