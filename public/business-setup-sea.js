/* ================= BUSINESS SETUP IN MALAYSIA & INDONESIA (Frontend) ================= */
(function () {
  const IS_FIREBASE_HOST = /\.(web\.app|firebaseapp\.com)$/i.test(location.hostname);
  const API_BASE = IS_FIREBASE_HOST ? 'https://whatanagent.duckdns.org' : '';
  const TOKEN_KEY = 'wat_admin_token';
  const LEGACY_TOKEN_KEY = 'whatanagent_admin_token';

  const state = {
    tab: 'overview',
    country: 'ALL',
    search: '',
    summary: null,
    enquiries: [],
    research: [],
    customers: [],
    charges: [],
    decisions: [],
    plan: [],
    activeEnquiryId: null,
    activeMessages: [],
    discussHistory: [],
    aiModels: [],
    aiChats: [],
    activeAiChatId: null,
    activeAiMessages: [],
    pendingAttachments: [],
    sumCtx: { country: 'BOTH', messages: [], chatId: null, sourceLabel: 'AI Chat' },
    lastExtracted: null,
    modal: { type: null, id: null }
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const countryLabel = (c) => (c === 'MY' ? '🇲🇾 MY' : c === 'ID' ? '🇮🇩 ID' : 'MY & ID');
  const getToken = () => {
    try {
      return localStorage.getItem(TOKEN_KEY) || localStorage.getItem(LEGACY_TOKEN_KEY) || '';
    } catch {
      return '';
    }
  };
  const setToken = (val) => {
    try {
      if (val && val.trim()) localStorage.setItem(TOKEN_KEY, val.trim());
      else localStorage.removeItem(TOKEN_KEY);
    } catch { /* ignore storage errors */ }
  };

  let toastTimer = null;
  function toast(msg, isErr = false) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3000);
  }

  async function copyText(text, label = 'Copied to clipboard') {
    try {
      await navigator.clipboard.writeText(String(text || ''));
      toast(label);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = String(text || '');
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(label);
    }
  }

  async function api(path, opts = {}, retried = false) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    const t = getToken();
    if (t) headers['x-admin-token'] = t;
    const res = await fetch(API_BASE + path, Object.assign({}, opts, { headers }));
    if (res.status === 401) {
      if (!retried) {
        const entered = prompt('Admin token required (same ADMIN_TOKEN as main dashboard):', t);
        if (entered && entered.trim()) {
          setToken(entered.trim());
          return api(path, opts, true);
        }
      }
      toast('Admin token required — click 🔑 Token to set it.', true);
      throw new Error('Unauthorized (401)');
    }
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function matchFilters(item) {
    if (state.country !== 'ALL' && item.country !== state.country && item.country !== 'BOTH') return false;
    const q = state.search.trim().toLowerCase();
    if (!q) return true;
    return JSON.stringify(item).toLowerCase().includes(q);
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll('#mainTabs button').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    document.querySelectorAll('.section').forEach((s) => {
      s.classList.toggle('active', s.id === 'tab-' + tab);
    });
  }
  window.switchTab = switchTab;

  // ==================== DATA LOADING ====================
  async function loadAll() {
    try {
      const [summary, enq, res, cust, chg, dec, pl] = await Promise.all([
        api('/api/sea-setup/summary'),
        api('/api/sea-setup/enquiries'),
        api('/api/sea-setup/research'),
        api('/api/sea-setup/customers'),
        api('/api/sea-setup/charges'),
        api('/api/sea-setup/decisions'),
        api('/api/sea-setup/plan')
      ]);
      state.summary = summary;
      state.enquiries = enq.items || [];
      state.research = res.items || [];
      state.customers = cust.items || [];
      state.charges = chg.items || [];
      state.decisions = dec.items || [];
      state.plan = pl.items || [];
      renderAll();
    } catch (e) {
      toast('Load error: ' + e.message, true);
    }
  }

  function renderAll() {
    renderOverview();
    renderEnquiries();
    renderResearch();
    renderCustomers();
    renderCharges();
    renderDecisionsAndPlan();
  }

  // ==================== OVERVIEW ====================
  function renderOverview() {
    const c = state.summary?.counts || {};
    $('kpiGrid').innerHTML = [
      { label: 'Enquiries & Chats', val: c.enquiries || 0, hint: 'Conversations saved' },
      { label: 'Info & Research', val: c.research || 0, hint: `${c.verifiedResearch || 0} verified` },
      { label: 'Customers & Contacts', val: c.customers || 0, hint: 'Leads, agents, lawyers' },
      { label: 'Charges & Quotes', val: c.charges || 0, hint: 'Fee items tracked' },
      { label: 'Decisions', val: c.decisions || 0, hint: `${c.approvedDecisions || 0} approved` },
      { label: 'Action Plan', val: `${c.planDone || 0}/${c.plan || 0}`, hint: 'Completed items' }
    ].map((k) => `<div class="kpi"><div class="label">${esc(k.label)}</div><div class="val">${esc(k.val)}</div><div class="hint">${esc(k.hint)}</div></div>`).join('');

    const myC = state.summary?.countryCounts?.MY || {};
    const idC = state.summary?.countryCounts?.ID || {};
    const fmtTotals = (obj) => {
      const entries = Object.entries(obj || {}).filter(([, v]) => v > 0);
      return entries.length ? entries.map(([cur, v]) => `${cur} ${Number(v).toLocaleString()}`).join(' · ') : 'None yet';
    };

    $('mySnapshot').innerHTML =
      `Enquiries: ${myC.enquiries || 0}  |  Research: ${myC.research || 0}  |  Contacts: ${myC.customers || 0}\n` +
      `Decisions: ${myC.decisions || 0}  |  Plan Items: ${myC.plan || 0}\n` +
      `Charges: ${esc(fmtTotals(state.summary?.totalsByCountryCurrency?.MY))}`;

    $('idSnapshot').innerHTML =
      `Enquiries: ${idC.enquiries || 0}  |  Research: ${idC.research || 0}  |  Contacts: ${idC.customers || 0}\n` +
      `Decisions: ${idC.decisions || 0}  |  Plan Items: ${idC.plan || 0}\n` +
      `Charges: ${esc(fmtTotals(state.summary?.totalsByCountryCurrency?.ID))}`;

    $('ovChargeTotals').innerHTML = esc(fmtTotals(state.summary?.totalsByCurrency));

    const totalP = c.plan || 0;
    const doneP = c.planDone || 0;
    const pct = totalP ? Math.round((doneP / totalP) * 100) : 0;
    $('ovPlanProgress').innerHTML = totalP
      ? `<strong>${doneP} of ${totalP}</strong> completed (${pct}%)<div class="progress-bar"><div style="width:${pct}%"></div></div>`
      : 'No action plan items yet.';
  }

  // ==================== ENQUIRIES & CHATS ====================
  function renderEnquiries() {
    const list = state.enquiries.filter(matchFilters);
    if (!list.length) {
      $('enqList').innerHTML = '<div class="empty">No enquiries saved yet. Click <strong>+ New Enquiry</strong> to begin.</div>';
    } else {
      $('enqList').innerHTML = list.map((e) => `
        <div class="enq-item ${e.id === state.activeEnquiryId ? 'active' : ''}" data-enq-id="${esc(e.id)}">
          <div style="display:flex; justify-content:space-between; gap:6px;">
            <strong style="font-size:14px;">${esc(e.title)}</strong>
            <span class="badge ${esc(e.country)}">${esc(countryLabel(e.country))}</span>
          </div>
          <div style="font-size:12px; color:var(--muted); margin-top:4px;">
            ${esc(e.contactName || e.company || 'No contact name')} · ${esc(e.channel)} · ${esc(e.status)}
          </div>
          ${e.summary ? `<div style="font-size:12px; margin-top:5px; color:#c8dbe2;">${esc(e.summary.slice(0, 110))}${e.summary.length > 110 ? '…' : ''}</div>` : ''}
        </div>
      `).join('');
      $('enqList').querySelectorAll('[data-enq-id]').forEach((el) => {
        el.onclick = () => selectEnquiry(el.dataset.enqId);
      });
    }
    renderEnquiryDetail();
  }

  async function selectEnquiry(id) {
    state.activeEnquiryId = id;
    renderEnquiries();
    try {
      const data = await api(`/api/sea-setup/enquiries/${encodeURIComponent(id)}/messages`);
      state.activeMessages = data.messages || [];
      renderEnquiryDetail();
    } catch (e) {
      toast('Could not load chat history: ' + e.message, true);
    }
  }

  function renderEnquiryDetail() {
    const enq = state.enquiries.find((x) => x.id === state.activeEnquiryId);
    if (!enq) {
      $('enqDetail').innerHTML = '<div class="empty">Select an enquiry on the left, or click <strong>+ New Enquiry</strong> to start saving chat history.</div>';
      return;
    }

    const msgsHtml = state.activeMessages.length
      ? state.activeMessages.map((m) => `
          <div class="msg ${esc(m.role || 'in')}">
            <div class="msg-head">
              <span><strong>${esc(m.sender || m.role)}</strong> · ${new Date(m.timestamp || Date.now()).toLocaleString()}</span>
              <span class="actions">
                <button class="btn btn-sm" data-copy-msg="${esc(m.id)}">Copy</button>
                <button class="btn btn-sm btn-danger" data-del-msg="${esc(m.id)}">✕</button>
              </span>
            </div>
            <div class="pre-text" style="margin:0;">${esc(m.text)}</div>
          </div>
        `).join('')
      : '<div class="empty">No messages in this thread yet. Add a message or paste the full chat below.</div>';

    $('enqDetail').innerHTML = `
      <div class="card-head">
        <div>
          <h3 class="card-title">${esc(enq.title)}</h3>
          <div class="meta">
            <span class="badge ${esc(enq.country)}">${esc(countryLabel(enq.country))}</span>
            <span class="badge">${esc(enq.channel)}</span>
            <span class="badge ok">${esc(enq.status)}</span>
            ${enq.contactName ? `<span class="badge">👤 ${esc(enq.contactName)}</span>` : ''}
            ${enq.company ? `<span class="badge">🏢 ${esc(enq.company)}</span>` : ''}
            ${enq.phone ? `<span class="badge">📞 ${esc(enq.phone)}</span>` : ''}
            ${enq.email ? `<span class="badge">✉ ${esc(enq.email)}</span>` : ''}
          </div>
        </div>
        <div class="actions">
          <button class="btn btn-sm" id="btnEnqCopyAll">Copy Thread</button>
          <button class="btn btn-sm btn-primary" id="btnEnqSummarize">📝 Summarize &amp; Save</button>
          <button class="btn btn-sm" id="btnEnqExtract">✨ Extract Info (AI)</button>
          <button class="btn btn-sm" id="btnEnqEdit">Edit</button>
          <button class="btn btn-sm btn-danger" id="btnEnqDel">Delete</button>
        </div>
      </div>
      ${enq.summary ? `<div style="background:var(--panel-2); border:1px solid var(--border); padding:9px 11px; border-radius:8px; font-size:13px; margin-bottom:8px;"><strong>Summary:</strong> ${esc(enq.summary)}</div>` : ''}
      ${enq.notes ? `<div style="font-size:12px; color:var(--muted); margin-bottom:8px;">${esc(enq.notes)}</div>` : ''}

      <div class="chat-box" id="enqChatBox">${msgsHtml}</div>

      <div class="form-grid" style="margin-top:8px;">
        <label class="field">Type
          <select id="newMsgRole">
            <option value="in">Incoming (Contact / Agent)</option>
            <option value="out">Outgoing (Me)</option>
            <option value="note">Internal Note / Pasted Transcript</option>
          </select>
        </label>
        <label class="field">Sender Name
          <input id="newMsgSender" placeholder="e.g. Mr. Ahmad / Me" value="${esc(enq.contactName || '')}">
        </label>
        <label class="field full">Message or Paste Full Chat History
          <textarea id="newMsgText" rows="3" placeholder="Type a message or paste an entire WhatsApp/email conversation..."></textarea>
        </label>
      </div>
      <div class="actions">
        <button class="btn btn-primary" id="btnAddMsg">Save Message / Chat</button>
      </div>
    `;

    $('btnEnqEdit').onclick = () => openModal('enquiries', enq);
    $('btnEnqDel').onclick = () => deleteItem('enquiries', enq.id, () => { state.activeEnquiryId = null; state.activeMessages = []; });
    $('btnEnqCopyAll').onclick = () => {
      const full = [
        `${enq.title} [${enq.country}]`,
        `${enq.contactName || ''} ${enq.phone || ''} ${enq.email || ''}`.trim(),
        '---',
        ...state.activeMessages.map((m) => `[${new Date(m.timestamp || Date.now()).toLocaleString()}] ${m.sender}: ${m.text}`)
      ].join('\n');
      copyText(full, 'Full chat thread copied');
    };
    $('btnEnqSummarize').onclick = () => {
      if (!state.activeMessages.length) return toast('Add some messages first.', true);
      openSummarizeModal({
        country: enq.country || 'BOTH',
        messages: state.activeMessages.map((m) => ({ role: m.role === 'out' ? 'user' : 'assistant', sender: m.sender, text: m.text })),
        chatId: null,
        sourceLabel: `Enquiry: ${enq.title}`
      });
    };
    $('btnEnqExtract').onclick = () => {
      const transcript = state.activeMessages.map((m) => `${m.sender}: ${m.text}`).join('\n');
      if (!transcript.trim()) return toast('Add some messages first.', true);
      $('qpCountry').value = enq.country || 'BOTH';
      $('qpHint').value = `Enquiry: ${enq.title} (${enq.contactName || ''})`;
      $('qpText').value = transcript;
      switchTab('quick');
      runExtract();
    };
    $('btnAddMsg').onclick = async () => {
      const text = $('newMsgText').value.trim();
      if (!text) return toast('Enter or paste a message first.', true);
      try {
        await api(`/api/sea-setup/enquiries/${encodeURIComponent(enq.id)}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            role: $('newMsgRole').value,
            sender: $('newMsgSender').value.trim() || ($('newMsgRole').value === 'out' ? 'Me' : (enq.contactName || 'Contact')),
            text,
            source: 'manual'
          })
        });
        toast('Message saved');
        await selectEnquiry(enq.id);
      } catch (e) {
        toast(e.message, true);
      }
    };
    $('enqDetail').querySelectorAll('[data-copy-msg]').forEach((b) => {
      b.onclick = () => {
        const m = state.activeMessages.find((x) => x.id === b.dataset.copyMsg);
        if (m) copyText(m.text, 'Message copied');
      };
    });
    $('enqDetail').querySelectorAll('[data-del-msg]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Delete this message?')) return;
        try {
          await api(`/api/sea-setup/enquiries/${encodeURIComponent(enq.id)}/messages/${encodeURIComponent(b.dataset.delMsg)}`, { method: 'DELETE' });
          toast('Message deleted');
          await selectEnquiry(enq.id);
        } catch (e) { toast(e.message, true); }
      };
    });
  }

  // ==================== RESEARCH ====================
  function renderResearch() {
    const catFilter = $('researchCatFilter').value;
    const list = state.research.filter((r) => matchFilters(r) && (!catFilter || r.category === catFilter));
    if (!list.length) {
      $('researchList').innerHTML = '<div class="empty">No research notes yet. Click <strong>+ Add Research Info</strong> or use <strong>Quick Paste &amp; AI</strong>.</div>';
      return;
    }
    $('researchList').innerHTML = list.map((r) => `
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">${esc(r.title)}</h3>
            <div class="meta">
              <span class="badge ${esc(r.country)}">${esc(countryLabel(r.country))}</span>
              <span class="badge">${esc(r.category)}</span>
              ${r.verified ? '<span class="badge ok">✓ Verified</span>' : '<span class="badge warn">Unverified</span>'}
              ${r.sourceType ? `<span class="badge">${esc(r.sourceType)}</span>` : ''}
            </div>
          </div>
          <div class="actions">
            <button class="btn btn-sm" data-res-copy="${esc(r.id)}">Copy</button>
            <button class="btn btn-sm" data-res-verify="${esc(r.id)}">${r.verified ? 'Unverify' : 'Verify'}</button>
            <button class="btn btn-sm" data-res-edit="${esc(r.id)}">Edit</button>
            <button class="btn btn-sm btn-danger" data-res-del="${esc(r.id)}">Delete</button>
          </div>
        </div>
        <div class="pre-text">${esc(r.details)}</div>
        ${r.sourceRef ? `<div style="margin-top:8px; font-size:12px; color:var(--muted);">Source: ${/^https?:\/\//i.test(r.sourceRef) ? `<a href="${esc(r.sourceRef)}" target="_blank" style="color:var(--accent);">${esc(r.sourceRef)}</a>` : esc(r.sourceRef)}</div>` : ''}
      </div>
    `).join('');

    $('researchList').querySelectorAll('[data-res-copy]').forEach((b) => {
      b.onclick = () => {
        const r = state.research.find((x) => x.id === b.dataset.resCopy);
        if (r) copyText(`${r.title} [${r.country} - ${r.category}]\n${r.details}${r.sourceRef ? '\nSource: ' + r.sourceRef : ''}`);
      };
    });
    $('researchList').querySelectorAll('[data-res-verify]').forEach((b) => {
      b.onclick = async () => {
        const r = state.research.find((x) => x.id === b.dataset.resVerify);
        if (!r) return;
        await api(`/api/sea-setup/research/${encodeURIComponent(r.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ verified: !r.verified })
        });
        toast(r.verified ? 'Marked unverified' : 'Marked verified');
        loadAll();
      };
    });
    $('researchList').querySelectorAll('[data-res-edit]').forEach((b) => {
      b.onclick = () => openModal('research', state.research.find((x) => x.id === b.dataset.resEdit));
    });
    $('researchList').querySelectorAll('[data-res-del]').forEach((b) => {
      b.onclick = () => deleteItem('research', b.dataset.resDel);
    });
  }

  // ==================== CUSTOMERS ====================
  function renderCustomers() {
    const typeFilter = $('customerTypeFilter').value;
    const list = state.customers.filter((c) => matchFilters(c) && (!typeFilter || c.type === typeFilter));
    if (!list.length) {
      $('customersBody').innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--muted); padding:20px;">No contacts or customers saved yet.</td></tr>';
      return;
    }
    $('customersBody').innerHTML = list.map((c) => `
      <tr>
        <td><span class="badge ${esc(c.country)}">${esc(countryLabel(c.country))}</span></td>
        <td><strong>${esc(c.name)}</strong>${c.company ? `<div style="font-size:12px; color:var(--muted);">${esc(c.company)}</div>` : ''}${c.city ? `<div style="font-size:11px; color:var(--muted);">${esc(c.city)}</div>` : ''}</td>
        <td><span class="badge">${esc(c.type)}</span></td>
        <td>${c.phone ? `<div>📞 ${esc(c.phone)}</div>` : ''}${c.email ? `<div>✉ ${esc(c.email)}</div>` : ''}</td>
        <td><span class="badge ok">${esc(c.status || 'Active')}</span>${c.notes ? `<div class="pre-text" style="font-size:12px;">${esc(c.notes)}</div>` : ''}</td>
        <td>
          <div class="actions">
            <button class="btn btn-sm" data-cust-copy="${esc(c.id)}">Copy</button>
            <button class="btn btn-sm" data-cust-edit="${esc(c.id)}">Edit</button>
            <button class="btn btn-sm btn-danger" data-cust-del="${esc(c.id)}">Del</button>
          </div>
        </td>
      </tr>
    `).join('');

    $('customersBody').querySelectorAll('[data-cust-copy]').forEach((b) => {
      b.onclick = () => {
        const c = state.customers.find((x) => x.id === b.dataset.custCopy);
        if (c) copyText(`${c.name} (${c.type})${c.company ? ' - ' + c.company : ''}\n${c.phone || ''} ${c.email || ''}\n${c.city || ''}\n${c.notes || ''}`.trim());
      };
    });
    $('customersBody').querySelectorAll('[data-cust-edit]').forEach((b) => {
      b.onclick = () => openModal('customers', state.customers.find((x) => x.id === b.dataset.custEdit));
    });
    $('customersBody').querySelectorAll('[data-cust-del]').forEach((b) => {
      b.onclick = () => deleteItem('customers', b.dataset.custDel);
    });
  }

  // ==================== CHARGES ====================
  function renderCharges() {
    const list = state.charges.filter(matchFilters);
    const totals = {};
    list.forEach((ch) => {
      const cur = ch.currency || 'USD';
      totals[cur] = (totals[cur] || 0) + (Number(ch.amount) || 0);
    });
    const totStr = Object.entries(totals).map(([cur, val]) => `<span class="badge ok" style="font-size:13px;">${esc(cur)} ${Number(val).toLocaleString()}</span>`).join(' ');
    $('chargesSummaryBar').innerHTML = `<strong>Filtered Total (${list.length} items):</strong> ${totStr || '<span style="color:var(--muted);">No charges yet</span>'}`;

    if (!list.length) {
      $('chargesBody').innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--muted); padding:20px;">No charges or quotes saved yet.</td></tr>';
      return;
    }
    $('chargesBody').innerHTML = list.map((ch) => `
      <tr>
        <td><span class="badge ${esc(ch.country)}">${esc(countryLabel(ch.country))}</span></td>
        <td><strong>${esc(ch.title)}</strong><div style="font-size:11px; color:var(--muted);">${esc(ch.category)}</div></td>
        <td><strong>${esc(ch.currency)} ${Number(ch.amount || 0).toLocaleString()}</strong></td>
        <td><span class="badge">${esc(ch.frequency)}</span> <span class="badge ${ch.status === 'Paid' || ch.status === 'Approved' ? 'ok' : 'warn'}">${esc(ch.status)}</span></td>
        <td>${ch.vendor ? `<div><strong>${esc(ch.vendor)}</strong></div>` : ''}${ch.notes ? `<div style="font-size:12px; color:var(--muted);">${esc(ch.notes)}</div>` : ''}</td>
        <td>
          <div class="actions">
            <button class="btn btn-sm" data-chg-copy="${esc(ch.id)}">Copy</button>
            <button class="btn btn-sm" data-chg-edit="${esc(ch.id)}">Edit</button>
            <button class="btn btn-sm btn-danger" data-chg-del="${esc(ch.id)}">Del</button>
          </div>
        </td>
      </tr>
    `).join('');

    $('chargesBody').querySelectorAll('[data-chg-copy]').forEach((b) => {
      b.onclick = () => {
        const ch = state.charges.find((x) => x.id === b.dataset.chgCopy);
        if (ch) copyText(`${ch.title} [${ch.country}]: ${ch.currency} ${ch.amount} (${ch.frequency}, ${ch.status}) ${ch.vendor ? '| ' + ch.vendor : ''} ${ch.notes || ''}`.trim());
      };
    });
    $('chargesBody').querySelectorAll('[data-chg-edit]').forEach((b) => {
      b.onclick = () => openModal('charges', state.charges.find((x) => x.id === b.dataset.chgEdit));
    });
    $('chargesBody').querySelectorAll('[data-chg-del]').forEach((b) => {
      b.onclick = () => deleteItem('charges', b.dataset.chgDel);
    });
  }

  // ==================== DECISIONS & PLAN ====================
  function renderDecisionsAndPlan() {
    const decs = state.decisions.filter(matchFilters);
    $('decisionsList').innerHTML = decs.length
      ? decs.map((d) => `
          <div class="card">
            <div class="card-head">
              <div>
                <h3 class="card-title">${esc(d.title)}</h3>
                <div class="meta">
                  <span class="badge ${esc(d.country)}">${esc(countryLabel(d.country))}</span>
                  <span class="badge ${d.status === 'Approved' ? 'ok' : 'warn'}">${esc(d.status)}</span>
                  ${d.decidedDate ? `<span class="badge">${esc(d.decidedDate)}</span>` : ''}
                  ${d.decidedBy ? `<span class="badge">${esc(d.decidedBy)}</span>` : ''}
                </div>
              </div>
              <div class="actions">
                <button class="btn btn-sm" data-dec-copy="${esc(d.id)}">Copy</button>
                <button class="btn btn-sm" data-dec-edit="${esc(d.id)}">Edit</button>
                <button class="btn btn-sm btn-danger" data-dec-del="${esc(d.id)}">Del</button>
              </div>
            </div>
            ${d.chosen ? `<div style="font-size:13px;"><strong>Chosen:</strong> ${esc(d.chosen)}</div>` : ''}
            ${d.options ? `<div style="font-size:12px; color:var(--muted); margin-top:4px;"><strong>Options:</strong> ${esc(d.options)}</div>` : ''}
            ${d.rationale ? `<div class="pre-text" style="font-size:12px;"><strong>Rationale:</strong> ${esc(d.rationale)}</div>` : ''}
          </div>
        `).join('')
      : '<div class="empty">No decisions logged yet.</div>';

    $('decisionsList').querySelectorAll('[data-dec-copy]').forEach((b) => {
      b.onclick = () => {
        const d = state.decisions.find((x) => x.id === b.dataset.decCopy);
        if (d) copyText(`Decision [${d.country}] ${d.title} (${d.status})\nChosen: ${d.chosen}\nOptions: ${d.options}\nRationale: ${d.rationale}`);
      };
    });
    $('decisionsList').querySelectorAll('[data-dec-edit]').forEach((b) => {
      b.onclick = () => openModal('decisions', state.decisions.find((x) => x.id === b.dataset.decEdit));
    });
    $('decisionsList').querySelectorAll('[data-dec-del]').forEach((b) => {
      b.onclick = () => deleteItem('decisions', b.dataset.decDel);
    });

    const plans = state.plan.filter(matchFilters);
    $('planList').innerHTML = plans.length
      ? plans.map((p) => `
          <div class="card">
            <div class="card-head">
              <div>
                <h3 class="card-title" style="${p.status === 'Done' ? 'text-decoration:line-through; opacity:0.7;' : ''}">${esc(p.title)}</h3>
                <div class="meta">
                  <span class="badge ${esc(p.country)}">${esc(countryLabel(p.country))}</span>
                  <span class="badge">${esc(p.phase)}</span>
                  <span class="badge ${p.status === 'Done' ? 'ok' : p.status === 'Blocked' ? 'ID' : 'warn'}">${esc(p.status)}</span>
                  ${p.dueDate ? `<span class="badge">Due ${esc(p.dueDate)}</span>` : ''}
                  ${p.estimatedCost ? `<span class="badge">💰 ${esc(p.estimatedCost)}</span>` : ''}
                </div>
              </div>
              <div class="actions">
                <button class="btn btn-sm" data-plan-toggle="${esc(p.id)}">${p.status === 'Done' ? 'Reopen' : 'Done'}</button>
                <button class="btn btn-sm" data-plan-edit="${esc(p.id)}">Edit</button>
                <button class="btn btn-sm btn-danger" data-plan-del="${esc(p.id)}">Del</button>
              </div>
            </div>
            <div style="font-size:12px; color:var(--muted);">Owner: ${esc(p.owner || '-')} · Priority: ${esc(p.priority || 'Medium')}</div>
            ${p.notes ? `<div class="pre-text" style="font-size:12px;">${esc(p.notes)}</div>` : ''}
          </div>
        `).join('')
      : '<div class="empty">No action plan items yet.</div>';

    $('planList').querySelectorAll('[data-plan-toggle]').forEach((b) => {
      b.onclick = async () => {
        const p = state.plan.find((x) => x.id === b.dataset.planToggle);
        if (!p) return;
        const nextStatus = p.status === 'Done' ? 'Todo' : 'Done';
        await api(`/api/sea-setup/plan/${encodeURIComponent(p.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ status: nextStatus })
        });
        toast(`Marked ${nextStatus}`);
        loadAll();
      };
    });
    $('planList').querySelectorAll('[data-plan-edit]').forEach((b) => {
      b.onclick = () => openModal('plan', state.plan.find((x) => x.id === b.dataset.planEdit));
    });
    $('planList').querySelectorAll('[data-plan-del]').forEach((b) => {
      b.onclick = () => deleteItem('plan', b.dataset.planDel);
    });
  }

  // ==================== GENERIC CRUD MODAL ====================
  const FIELD_DEFS = {
    enquiries: [
      { key: 'title', label: 'Enquiry Title', required: true, full: true },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'channel', label: 'Channel', type: 'select', opts: ['WhatsApp', 'Email', 'Call', 'Meeting', 'Website', 'Other'] },
      { key: 'status', label: 'Status', type: 'select', opts: ['Open', 'Waiting Reply', 'Quoted', 'Closed'] },
      { key: 'contactName', label: 'Contact Name' },
      { key: 'company', label: 'Company' },
      { key: 'phone', label: 'Phone / WhatsApp' },
      { key: 'email', label: 'Email' },
      { key: 'summary', label: 'Short Summary', type: 'textarea', full: true },
      { key: 'notes', label: 'Notes', type: 'textarea', full: true }
    ],
    research: [
      { key: 'title', label: 'Title', required: true, full: true },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'category', label: 'Category', type: 'select', opts: ['Company Structure', 'Capital & Shareholding', 'Licensing & Permits', 'Visa / EP / KITAS', 'Tax & Accounting', 'Banking', 'Office & Address', 'Market Research', 'Links & Sources', 'Other'] },
      { key: 'sourceType', label: 'Source Type', type: 'select', opts: ['Paste / Web', 'WhatsApp Chat', 'Agent / Lawyer', 'Official Gov Site', 'Discussion AI', 'PDF / Doc'] },
      { key: 'sourceRef', label: 'Source URL / Contact', full: true },
      { key: 'details', label: 'Details (copy-paste info here)', type: 'textarea', rows: 6, full: true },
      { key: 'verified', label: 'Verified?', type: 'checkbox' }
    ],
    customers: [
      { key: 'name', label: 'Full Name', required: true },
      { key: 'company', label: 'Company' },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'type', label: 'Type', type: 'select', opts: ['Potential Customer', 'Supplier', 'Partner', 'Formation Agent', 'Lawyer', 'Accountant', 'Bank Contact', 'Official', 'Other'] },
      { key: 'phone', label: 'Phone / WhatsApp' },
      { key: 'email', label: 'Email' },
      { key: 'city', label: 'City' },
      { key: 'status', label: 'Status', type: 'select', opts: ['Active', 'Lead', 'Contacted', 'Verified', 'Inactive'] },
      { key: 'notes', label: 'Notes', type: 'textarea', full: true }
    ],
    charges: [
      { key: 'title', label: 'Charge / Fee Item', required: true, full: true },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'category', label: 'Category', type: 'select', opts: ['Registration', 'Agent Fee', 'Government Fee', 'Office', 'Visa / EP / KITAS', 'Banking', 'Tax & Audit', 'Travel', 'Other'] },
      { key: 'amount', label: 'Amount', type: 'number', required: true },
      { key: 'currency', label: 'Currency', type: 'select', opts: ['MYR', 'IDR', 'USD', 'AED', 'PKR', 'SAR'] },
      { key: 'frequency', label: 'Frequency', type: 'select', opts: ['One-time', 'Monthly', 'Annual'] },
      { key: 'status', label: 'Status', type: 'select', opts: ['Estimate', 'Quoted', 'Negotiating', 'Approved', 'Paid'] },
      { key: 'vendor', label: 'Vendor / Agent / Authority' },
      { key: 'sourceRef', label: 'Quote Ref / Link' },
      { key: 'notes', label: 'Notes', type: 'textarea', full: true }
    ],
    decisions: [
      { key: 'title', label: 'Decision Title', required: true, full: true },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'status', label: 'Status', type: 'select', opts: ['Proposed', 'Approved', 'Hold', 'Reversed'] },
      { key: 'decidedBy', label: 'Decided By' },
      { key: 'decidedDate', label: 'Date', type: 'date' },
      { key: 'options', label: 'Options Considered', type: 'textarea', full: true },
      { key: 'chosen', label: 'Chosen Option', type: 'textarea', full: true },
      { key: 'rationale', label: 'Rationale / Why', type: 'textarea', full: true }
    ],
    plan: [
      { key: 'title', label: 'Task / Action Item', required: true, full: true },
      { key: 'country', label: 'Country', type: 'select', opts: ['MY', 'ID', 'BOTH'] },
      { key: 'phase', label: 'Phase', type: 'select', opts: ['Phase 1: Research', 'Phase 2: Entity & Name', 'Phase 3: Licensing & Bank', 'Phase 4: Visa & Launch'] },
      { key: 'status', label: 'Status', type: 'select', opts: ['Todo', 'In Progress', 'Blocked', 'Done'] },
      { key: 'priority', label: 'Priority', type: 'select', opts: ['High', 'Medium', 'Low'] },
      { key: 'owner', label: 'Owner' },
      { key: 'dueDate', label: 'Due Date', type: 'date' },
      { key: 'estimatedCost', label: 'Estimated Cost (e.g. MYR 3,500)' },
      { key: 'notes', label: 'Notes', type: 'textarea', full: true }
    ]
  };

  function openModal(type, existing = null) {
    state.modal = { type, id: existing ? existing.id : null };
    const titleMap = {
      enquiries: 'Enquiry',
      research: 'Research Info',
      customers: 'Customer / Contact',
      charges: 'Charge / Quote',
      decisions: 'Decision',
      plan: 'Action Plan Item'
    };
    $('modalTitle').textContent = (existing ? 'Edit ' : 'Add ') + (titleMap[type] || type);
    const defs = FIELD_DEFS[type] || [];
    $('modalFields').innerHTML = defs.map((f) => {
      const val = existing ? existing[f.key] : (f.key === 'country' ? (state.country === 'ALL' ? 'MY' : state.country) : '');
      const cls = f.full ? 'field full' : 'field';
      if (f.type === 'select') {
        return `<label class="${cls}">${esc(f.label)}<select name="${esc(f.key)}">${f.opts.map((o) => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
      }
      if (f.type === 'textarea') {
        return `<label class="${cls}">${esc(f.label)}<textarea name="${esc(f.key)}" rows="${f.rows || 3}">${esc(val || '')}</textarea></label>`;
      }
      if (f.type === 'checkbox') {
        return `<label class="${cls}" style="flex-direction:row; align-items:center; gap:8px; padding-top:18px;"><input type="checkbox" name="${esc(f.key)}" ${val ? 'checked' : ''}> ${esc(f.label)}</label>`;
      }
      return `<label class="${cls}">${esc(f.label)}<input type="${f.type || 'text'}" step="any" name="${esc(f.key)}" value="${esc(val == null ? '' : val)}" ${f.required ? 'required' : ''}></label>`;
    }).join('');
    $('crudModal').classList.add('open');
  }

  function closeModal() {
    $('crudModal').classList.remove('open');
    state.modal = { type: null, id: null };
  }

  $('modalForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const { type, id } = state.modal;
    if (!type) return;
    const body = {};
    const defs = FIELD_DEFS[type] || [];
    defs.forEach((f) => {
      const el = $('modalForm').elements[f.key];
      if (!el) return;
      body[f.key] = f.type === 'checkbox' ? el.checked : el.value;
    });
    try {
      if (id) {
        await api(`/api/sea-setup/${type}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(body) });
        toast('Updated');
      } else {
        const created = await api(`/api/sea-setup/${type}`, { method: 'POST', body: JSON.stringify(body) });
        toast('Saved');
        if (type === 'enquiries' && created.id) state.activeEnquiryId = created.id;
      }
      closeModal();
      await loadAll();
    } catch (e) {
      toast('Save failed: ' + e.message, true);
    }
  };

  async function deleteItem(type, id, after) {
    if (!confirm('Delete this record permanently?')) return;
    try {
      await api(`/api/sea-setup/${type}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast('Deleted');
      if (after) after();
      await loadAll();
    } catch (e) {
      toast('Delete failed: ' + e.message, true);
    }
  }

  // ==================== AI SMART EXTRACT ====================
  async function runExtract() {
    const text = $('qpText').value.trim();
    if (!text) return toast('Paste some text first.', true);
    const btn = $('btnQpExtract');
    btn.disabled = true;
    btn.textContent = '⏳ Extracting...';
    $('qpResults').innerHTML = '<div class="empty">Analyzing pasted text...</div>';
    try {
      const res = await api('/api/sea-setup/ai/extract', {
        method: 'POST',
        body: JSON.stringify({
          text,
          country: $('qpCountry').value,
          contextHint: $('qpHint').value.trim()
        })
      });
      state.lastExtracted = res.extracted || {};
      renderExtracted(res);
      toast(`Extracted via ${res.model} (${res.cachedTokens || 0} cached tokens)`);
    } catch (e) {
      $('qpResults').innerHTML = `<div class="empty" style="color:#fca5a5;">Extraction failed: ${esc(e.message)}</div>`;
      toast('Extract failed: ' + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Extract Structured Info';
    }
  }

  function renderExtracted(res) {
    const ex = res.extracted || {};
    const groups = [
      { key: 'facts', target: 'research', label: 'Info & Research Facts' },
      { key: 'customers', target: 'customers', label: 'Customers & Contacts' },
      { key: 'charges', target: 'charges', label: 'Charges & Quotes' },
      { key: 'decisions', target: 'decisions', label: 'Decisions' },
      { key: 'planItems', target: 'plan', label: 'Action Plan Items' }
    ];
    let html = `<div style="background:var(--panel-2); border:1px solid var(--accent); border-radius:10px; padding:10px; margin-bottom:10px; font-size:13px;">
      <strong>Summary:</strong> ${esc(ex.summary || 'No summary returned.')}
      <div style="font-size:11px; color:var(--muted); margin-top:4px;">Model: ${esc(res.model)} · In: ${res.tokensIn || 0} · Out: ${res.tokensOut || 0} · Cached: ${res.cachedTokens || 0}</div>
    </div>`;

    groups.forEach((g) => {
      const items = ex[g.key] || [];
      if (!items.length) return;
      html += `<div style="margin-bottom:10px;"><strong style="font-size:13px;">${esc(g.label)} (${items.length})</strong>`;
      items.forEach((it, idx) => {
        const label = it.title || it.name || 'Item';
        const sub = it.details || it.notes || (it.amount ? `${it.currency || ''} ${it.amount}` : '') || it.chosen || '';
        html += `<div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; background:var(--bg); border:1px solid var(--border); border-radius:8px; padding:8px 10px; margin-top:6px; font-size:12px;">
          <div><strong>[${esc(it.country || $('qpCountry').value)}] ${esc(label)}</strong><div style="color:var(--muted); margin-top:2px;">${esc(sub)}</div></div>
          <button class="btn btn-sm btn-primary" data-save-ex="${g.key}:${idx}:${g.target}">Save</button>
        </div>`;
      });
      html += '</div>';
    });

    $('qpResults').innerHTML = html;
    $('qpResults').querySelectorAll('[data-save-ex]').forEach((b) => {
      b.onclick = async () => {
        const [key, idxStr, target] = b.dataset.saveEx.split(':');
        const item = (state.lastExtracted?.[key] || [])[Number(idxStr)];
        if (!item) return;
        const payload = Object.assign({ country: $('qpCountry').value }, item);
        if (target === 'research') payload.sourceType = payload.sourceType || 'Paste / Web';
        try {
          await api(`/api/sea-setup/${target}`, { method: 'POST', body: JSON.stringify(payload) });
          b.disabled = true;
          b.textContent = 'Saved ✓';
          toast(`Saved to ${target}`);
          loadAll();
        } catch (e) { toast(e.message, true); }
      };
    });
  }

  // ==================== AI DISCUSSION ====================
  function renderDiscussLog() {
    if (!state.discussHistory.length) {
      $('discussLog').innerHTML = '<div class="empty">Ask a question about company setup, capital, visas, banking, taxes, or comparing Malaysia vs Indonesia.</div>';
      return;
    }
    $('discussLog').innerHTML = state.discussHistory.map((m, i) => `
      <div class="msg ${m.role === 'assistant' ? 'in' : 'out'}">
        <div class="msg-head">
          <span><strong>${m.role === 'assistant' ? 'Advisor AI' : 'You'}</strong></span>
          ${m.role === 'assistant' ? `<span class="actions">
            <button class="btn btn-sm" data-disc-copy="${i}">Copy</button>
            <button class="btn btn-sm" data-disc-res="${i}">Save Research</button>
            <button class="btn btn-sm" data-disc-dec="${i}">Save Decision</button>
          </span>` : ''}
        </div>
        <div class="pre-text" style="margin:0;">${esc(m.text)}</div>
      </div>
    `).join('');

    $('discussLog').querySelectorAll('[data-disc-copy]').forEach((b) => {
      b.onclick = () => copyText(state.discussHistory[Number(b.dataset.discCopy)].text);
    });
    $('discussLog').querySelectorAll('[data-disc-res]').forEach((b) => {
      b.onclick = () => {
        const m = state.discussHistory[Number(b.dataset.discRes)];
        openModal('research', {
          country: $('discussCountry').value,
          category: 'Other',
          sourceType: 'Discussion AI',
          title: 'Advisor note ' + new Date().toISOString().slice(0, 10),
          details: m.text
        });
      };
    });
    $('discussLog').querySelectorAll('[data-disc-dec]').forEach((b) => {
      b.onclick = () => {
        const m = state.discussHistory[Number(b.dataset.discDec)];
        openModal('decisions', {
          country: $('discussCountry').value,
          status: 'Proposed',
          title: 'Decision from discussion',
          rationale: m.text
        });
      };
    });
    $('discussLog').scrollTop = $('discussLog').scrollHeight;
  }

  async function sendDiscuss() {
    const msg = $('discussInput').value.trim();
    if (!msg) return;
    $('discussInput').value = '';
    state.discussHistory.push({ role: 'user', text: msg });
    renderDiscussLog();
    const btn = $('btnDiscussSend');
    btn.disabled = true;
    btn.textContent = '...';
    try {
      const res = await api('/api/sea-setup/ai/discuss', {
        method: 'POST',
        body: JSON.stringify({
          message: msg,
          country: $('discussCountry').value,
          history: state.discussHistory.slice(-10)
        })
      });
      state.discussHistory.push({ role: 'assistant', text: res.reply });
      renderDiscussLog();
    } catch (e) {
      toast('Discussion error: ' + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send';
    }
  }

  // ==================== EXPORT ====================
  async function downloadExport(format) {
    try {
      const url = `${API_BASE}/api/sea-setup/export?format=${format}&country=${encodeURIComponent(state.country)}`;
      const headers = {};
      if (getToken()) headers['x-admin-token'] = getToken();
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `business-setup-my-id.${format}`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast(`Exported ${format.toUpperCase()}`);
    } catch (e) {
      toast('Export failed: ' + e.message, true);
    }
  }

  // ==================== WIRE EVENTS ====================
  document.querySelectorAll('#mainTabs button').forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });
  document.querySelectorAll('#countryToggle button').forEach((b) => {
    b.onclick = () => {
      state.country = b.dataset.country;
      document.querySelectorAll('#countryToggle button').forEach((x) => x.classList.toggle('active', x === b));
      renderAll();
    };
  });
  $('globalSearch').oninput = (e) => { state.search = e.target.value; renderAll(); };
  $('researchCatFilter').onchange = renderResearch;
  $('customerTypeFilter').onchange = renderCustomers;

  $('btnToken').onclick = () => {
    const val = prompt('Enter ADMIN_TOKEN (same as main dashboard — saved in this browser):', getToken());
    if (val === null) return;
    setToken(val);
    toast(val.trim() ? 'Admin token saved' : 'Admin token cleared');
    loadAll();
    loadAiModels();
    loadAiChats();
  };
  $('btnExportMd').onclick = () => downloadExport('md');
  $('btnExportJson').onclick = () => downloadExport('json');

  $('btnNewEnquiry').onclick = () => openModal('enquiries');
  $('btnNewResearch').onclick = () => openModal('research');
  $('btnNewCustomer').onclick = () => openModal('customers');
  $('btnNewCharge').onclick = () => openModal('charges');
  $('btnNewDecision').onclick = () => openModal('decisions');
  $('btnNewPlan').onclick = () => openModal('plan');

  $('modalClose').onclick = closeModal;
  $('modalCancel').onclick = closeModal;

  $('btnQpExtract').onclick = runExtract;
  $('btnQpClear').onclick = () => { $('qpText').value = ''; $('qpResults').innerHTML = ''; };
  $('btnQpSaveResearch').onclick = () => {
    const txt = $('qpText').value.trim();
    if (!txt) return toast('Paste some text first.', true);
    openModal('research', { country: $('qpCountry').value, details: txt, sourceType: 'Paste / Web', category: 'Other' });
  };

  $('btnOvExtract').onclick = () => {
    const txt = $('ovPasteText').value.trim();
    if (!txt) return toast('Paste some text first.', true);
    $('qpText').value = txt;
    $('qpCountry').value = $('ovPasteCountry').value;
    switchTab('quick');
    runExtract();
  };
  $('btnOvSaveResearch').onclick = () => {
    const txt = $('ovPasteText').value.trim();
    if (!txt) return toast('Paste some text first.', true);
    openModal('research', { country: $('ovPasteCountry').value, details: txt, sourceType: 'Paste / Web', category: 'Other' });
  };

  $('btnDiscussSend').onclick = sendDiscuss;
  $('btnDiscussClear').onclick = () => { state.discussHistory = []; renderDiscussLog(); };

  // ==================== AI CHAT PLATFORM (SELECTABLE MODELS + SAVED THREADS) ====================
  async function loadAiModels() {
    try {
      const data = await api('/api/sea-setup/ai/models');
      state.aiModels = data.models || [];
      const sel = $('aiChatModel');
      if (sel) {
        sel.innerHTML = state.aiModels.map((m) =>
          `<option value="${esc(m.id)}" ${m.id === (data.defaultId || 'qwen') ? 'selected' : ''} ${m.available ? '' : 'disabled'}>${esc(m.label)}${m.available ? '' : ' [no key]'}</option>`
        ).join('');
      }
    } catch (e) {
      const sel = $('aiChatModel');
      if (sel) sel.innerHTML = '<option value="auto">Auto</option>';
    }
  }

  async function loadAiChats() {
    try {
      const data = await api('/api/sea-setup/ai/chats');
      state.aiChats = data.items || [];
      renderAiChatList();
    } catch (e) {
      toast('Could not load AI chats: ' + e.message, true);
    }
  }

  function renderAiChatList() {
    const el = $('aiChatList');
    if (!el) return;
    if (!state.aiChats.length) {
      el.innerHTML = '<div class="empty">No saved AI chats yet. Type a message on the right to start one.</div>';
      return;
    }
    el.innerHTML = state.aiChats.map((ch) => `
      <div class="enq-item ${ch.id === state.activeAiChatId ? 'active' : ''}" data-ai-chat-id="${esc(ch.id)}">
        <div style="display:flex; justify-content:space-between; gap:6px;">
          <strong style="font-size:13px;">${esc(ch.title || 'AI Chat')}</strong>
          <span class="badge ${esc(ch.country || 'BOTH')}">${esc(countryLabel(ch.country || 'BOTH'))}</span>
        </div>
        <div style="font-size:11px; color:var(--muted); margin-top:3px;">
          ${esc(ch.modelChoice || 'auto')} · ${Number(ch.messageCount || 0)} msgs
        </div>
        ${ch.lastMessage ? `<div style="font-size:11px; color:#b9cfd6; margin-top:3px;">${esc(ch.lastMessage.slice(0, 80))}${ch.lastMessage.length > 80 ? '…' : ''}</div>` : ''}
      </div>
    `).join('');
    el.querySelectorAll('[data-ai-chat-id]').forEach((item) => {
      item.onclick = () => selectAiChat(item.dataset.aiChatId);
    });
  }

  async function selectAiChat(id) {
    state.activeAiChatId = id;
    const ch = state.aiChats.find((x) => x.id === id);
    if (ch) {
      if (ch.country && $('aiChatCountry')) $('aiChatCountry').value = ch.country;
      if (ch.modelChoice && $('aiChatModel')) {
        const opt = Array.from($('aiChatModel').options).find((o) => o.value === ch.modelChoice && !o.disabled);
        if (opt) $('aiChatModel').value = ch.modelChoice;
      }
      if ($('aiChatTitleBar')) $('aiChatTitleBar').textContent = `Chat: ${ch.title} (${countryLabel(ch.country)})`;
    }
    renderAiChatList();
    try {
      const data = await api(`/api/sea-setup/ai/chats/${encodeURIComponent(id)}/messages`);
      state.activeAiMessages = data.messages || [];
      renderAiChatMessages();
    } catch (e) {
      toast('Failed to load messages: ' + e.message, true);
    }
  }

  function fmtBytes(n) {
    const num = Number(n) || 0;
    if (num >= 1024 * 1024) return (num / (1024 * 1024)).toFixed(1) + ' MB';
    if (num >= 1024) return Math.round(num / 1024) + ' KB';
    return num + ' B';
  }

  function renderPendingAttachments() {
    const box = $('aiChatAttachList');
    if (!box) return;
    if (!state.pendingAttachments.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = state.pendingAttachments.map((a, idx) => {
      const icon = a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.name) ? '📄' : '🖼️';
      const statusHtml = a.status === 'reading'
        ? '<span style="color:var(--warn);">reading…</span>'
        : a.status === 'error'
          ? `<span style="color:#fca5a5;">${esc(a.error || 'failed')}</span>`
          : `<span style="color:#86efac;">✓ ${a.chars || (a.text || '').length} chars</span>`;
      return `<div class="badge" style="display:inline-flex; align-items:center; gap:6px; padding:4px 8px; border-radius:8px; font-size:12px;">
        <span>${icon} <strong>${esc(a.name)}</strong> (${esc(fmtBytes(a.size))}) · ${statusHtml}</span>
        <button type="button" class="btn btn-sm btn-danger" style="padding:1px 5px; font-size:10px;" data-rm-att="${idx}">✕</button>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-rm-att]').forEach((b) => {
      b.onclick = () => {
        state.pendingAttachments.splice(Number(b.dataset.rmAtt), 1);
        renderPendingAttachments();
      };
    });
  }

  async function handleChatFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const slots = Math.max(0, 3 - state.pendingAttachments.length);
    if (!slots) return toast('Maximum 3 attachments per message.', true);

    const chosen = files.slice(0, slots);
    for (const file of chosen) {
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const isImg = String(file.type || '').startsWith('image/');
      if (!isPdf && !isImg) {
        toast(`Skipped ${file.name}: only images & PDF supported.`, true);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast(`Skipped ${file.name}: larger than 10 MB.`, true);
        continue;
      }
      const entry = {
        name: file.name || (isPdf ? 'document.pdf' : 'image.png'),
        mimeType: file.type || (isPdf ? 'application/pdf' : 'image/png'),
        size: file.size,
        status: 'reading',
        text: '',
        method: '',
        chars: 0,
        error: ''
      };
      state.pendingAttachments.push(entry);
      renderPendingAttachments();

      try {
        const fd = new FormData();
        fd.append('file', file, entry.name);
        const headers = {};
        const t = getToken();
        if (t) headers['x-admin-token'] = t;
        const res = await fetch(API_BASE + '/api/sea-setup/ai/read-attachment', {
          method: 'POST',
          headers,
          body: fd
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          entry.status = 'error';
          entry.error = '401 token required';
          toast('Admin token required — click 🔑 Token first.', true);
        } else if (!res.ok) {
          entry.status = 'error';
          entry.error = data.error || `HTTP ${res.status}`;
          toast(`Could not read ${entry.name}: ${entry.error}`, true);
        } else {
          entry.status = 'ready';
          entry.text = data.text || '';
          entry.method = data.method || '';
          entry.chars = data.chars || entry.text.length;
          toast(`Attached ${entry.name} (read via ${data.model || data.method})`);
        }
      } catch (e) {
        entry.status = 'error';
        entry.error = e.message || 'upload failed';
        toast(`Upload failed: ${entry.error}`, true);
      }
      renderPendingAttachments();
    }
  }

  function renderAiChatMessages() {
    const box = $('aiChatMessages');
    if (!box) return;
    if (!state.activeAiMessages.length) {
      box.innerHTML = '<div class="empty">Select an AI model above and start chatting about Malaysia or Indonesia business setup. You can also attach images or PDFs.</div>';
      return;
    }
    box.innerHTML = state.activeAiMessages.map((m, i) => {
      const attHtml = Array.isArray(m.attachments) && m.attachments.length
        ? `<div class="meta" style="margin:0 0 6px;">${m.attachments.map((a) => `<span class="badge">${a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.name) ? '📄' : '🖼️'} ${esc(a.name)}</span>`).join('')}</div>`
        : '';
      return `
      <div class="msg ${m.role === 'assistant' ? 'in' : 'out'}">
        <div class="msg-head">
          <span><strong>${m.role === 'assistant' ? esc(m.model || 'AI Advisor') : 'You'}</strong>${m.cachedTokens ? ` · ${m.cachedTokens} cached` : ''}</span>
          <span class="actions">
            <button class="btn btn-sm" data-aichat-copy="${i}">Copy</button>
          </span>
        </div>
        ${attHtml}
        <div class="pre-text" style="margin:0;">${esc(m.text)}</div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-aichat-copy]').forEach((b) => {
      b.onclick = () => copyText(state.activeAiMessages[Number(b.dataset.aichatCopy)].text, 'Message copied');
    });
    box.scrollTop = box.scrollHeight;
  }

  function startNewAiChat() {
    state.activeAiChatId = null;
    state.activeAiMessages = [];
    state.pendingAttachments = [];
    renderPendingAttachments();
    if ($('aiChatTitleBar')) $('aiChatTitleBar').textContent = 'New unsaved chat — send a message to save it automatically.';
    if ($('aiChatMeta')) $('aiChatMeta').textContent = '';
    renderAiChatList();
    renderAiChatMessages();
    $('aiChatInput')?.focus();
  }

  async function sendAiChat() {
    if (state.pendingAttachments.some((a) => a.status === 'reading')) {
      return toast('Wait a moment — still reading attached file(s)…', true);
    }
    const readyAtts = state.pendingAttachments
      .filter((a) => a.status === 'ready' && a.text)
      .map((a) => ({ name: a.name, mimeType: a.mimeType, size: a.size, method: a.method, text: a.text }));

    const input = $('aiChatInput');
    const rawMsg = (input?.value || '').trim();
    if (!rawMsg && !readyAtts.length) return;
    const msg = rawMsg || `Please analyze the attached file(s) (${readyAtts.map((a) => a.name).join(', ')}) for my Malaysia & Indonesia business setup.`;
    input.value = '';
    state.pendingAttachments = [];
    renderPendingAttachments();

    const country = $('aiChatCountry')?.value || 'BOTH';
    const modelChoice = $('aiChatModel')?.value || 'auto';

    state.activeAiMessages.push({
      role: 'user',
      text: msg,
      ...(readyAtts.length ? { attachments: readyAtts } : {}),
      timestamp: Date.now()
    });
    renderAiChatMessages();

    const btn = $('btnAiChatSend');
    btn.disabled = true;
    btn.textContent = 'Thinking...';
    try {
      const res = await api('/api/sea-setup/ai/discuss', {
        method: 'POST',
        body: JSON.stringify({
          chatId: state.activeAiChatId || undefined,
          message: msg,
          attachments: readyAtts,
          country,
          modelChoice,
          history: state.activeAiMessages.slice(-12),
          persist: true
        })
      });
      if (res.chatId) state.activeAiChatId = res.chatId;
      state.activeAiMessages.push({
        role: 'assistant',
        text: res.reply,
        model: res.model,
        provider: res.provider,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        cachedTokens: res.cachedTokens,
        timestamp: Date.now()
      });
      renderAiChatMessages();
      if ($('aiChatMeta')) {
        $('aiChatMeta').textContent = `${res.model} · in ${res.tokensIn || 0} / out ${res.tokensOut || 0} / cached ${res.cachedTokens || 0}`;
      }
      if ($('aiChatTitleBar') && res.chat) {
        $('aiChatTitleBar').textContent = `Chat: ${res.chat.title} (${countryLabel(country)})`;
      }
      await loadAiChats();
    } catch (e) {
      toast('AI chat failed: ' + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send ➤';
    }
  }

  // ==================== SUMMARIZE IN BULLET POINTS & SAVE MODAL ====================
  function setSumCountry(country) {
    state.sumCtx.country = country;
    document.querySelectorAll('#sumCountryBtns [data-sum-country]').forEach((b) => {
      const active = b.dataset.sumCountry === country;
      b.classList.toggle('btn-primary', active);
    });
  }

  function openSummarizeModal({ country = 'BOTH', messages = [], chatId = null, sourceLabel = 'AI Chat' }) {
    state.sumCtx = { country: country || 'BOTH', messages, chatId, sourceLabel };
    setSumCountry(state.sumCtx.country);
    const scopeName = state.sumCtx.country === 'MY' ? 'Malaysia' : state.sumCtx.country === 'ID' ? 'Indonesia' : 'Malaysia & Indonesia';
    $('sumTitle').value = `${sourceLabel} Summary — ${scopeName} (${new Date().toISOString().slice(0, 10)})`;
    $('sumPreview').value = '';
    $('sumMeta').textContent = `${messages.length} messages ready to summarize.`;
    $('btnSumSave').disabled = true;
    $('summarizeModal').classList.add('open');
  }

  function closeSummarizeModal() {
    $('summarizeModal').classList.remove('open');
  }

  async function generateBulletSummary() {
    const btn = $('btnSumGenerate');
    btn.disabled = true;
    btn.textContent = '⏳ Summarizing...';
    $('sumMeta').textContent = 'Generating concise bullet points...';
    try {
      const res = await api('/api/sea-setup/ai/summarize-chat', {
        method: 'POST',
        body: JSON.stringify({
          chatId: state.sumCtx.chatId || undefined,
          messages: state.sumCtx.messages,
          country: state.sumCtx.country,
          modelChoice: $('aiChatModel')?.value || 'auto',
          saveToResearch: false
        })
      });
      $('sumPreview').value = res.summary || '';
      $('sumMeta').textContent = `Model: ${res.model} · in ${res.tokensIn || 0} / out ${res.tokensOut || 0} / cached ${res.cachedTokens || 0}`;
      $('btnSumSave').disabled = !$('sumPreview').value.trim();
      toast('Summary ready — choose Malaysia, Indonesia, or All and click Save!');
    } catch (e) {
      $('sumMeta').textContent = 'Error: ' + e.message;
      toast('Summarize failed: ' + e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ Generate Bullet Summary';
    }
  }

  async function saveBulletSummary() {
    const details = $('sumPreview').value.trim();
    if (!details) return toast('Generate or type a summary first.', true);
    const country = state.sumCtx.country || 'BOTH';
    const title = $('sumTitle').value.trim() || `Chat Summary (${country})`;
    const category = $('sumCategory').value || 'Market Research';
    const btn = $('btnSumSave');
    btn.disabled = true;
    try {
      await api('/api/sea-setup/research', {
        method: 'POST',
        body: JSON.stringify({
          country,
          category,
          title,
          details,
          sourceType: 'Discussion AI',
          sourceRef: state.sumCtx.chatId ? `AI Chat #${state.sumCtx.chatId}` : state.sumCtx.sourceLabel,
          verified: false,
          tags: ['chat-summary', country.toLowerCase()]
        })
      });
      const label = country === 'MY' ? 'Malaysia' : country === 'ID' ? 'Indonesia' : 'All (MY & ID)';
      toast(`Summary saved to ${label} → Info & Research!`);
      closeSummarizeModal();
      await loadAll();
    } catch (e) {
      toast('Save failed: ' + e.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  // Wire AI Chat & Summarize controls
  $('btnNewAiChat').onclick = startNewAiChat;
  $('btnAiChatSend').onclick = sendAiChat;
  $('btnAiChatAttach').onclick = () => $('aiChatFileInput').click();
  $('aiChatFileInput').onchange = (e) => {
    handleChatFiles(e.target.files);
    e.target.value = '';
  };
  $('aiChatInput').onpaste = (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const files = items
      .filter((it) => it.kind === 'file' && (it.type.startsWith('image/') || it.type === 'application/pdf'))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    if (files.length) handleChatFiles(files);
  };
  $('aiChatInput').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendAiChat();
    }
  };
  $('btnAiChatCopy').onclick = () => {
    if (!state.activeAiMessages.length) return toast('Nothing to copy yet.', true);
    const full = state.activeAiMessages.map((m) => `${m.role === 'assistant' ? (m.model || 'AI') : 'You'}: ${m.text}`).join('\n\n');
    copyText(full, 'AI chat copied');
  };
  $('btnAiChatSummarize').onclick = () => {
    if (!state.activeAiMessages.length) return toast('Start a chat first before summarizing.', true);
    openSummarizeModal({
      country: $('aiChatCountry')?.value || 'BOTH',
      messages: state.activeAiMessages,
      chatId: state.activeAiChatId,
      sourceLabel: 'AI Chat'
    });
  };
  $('btnAiChatDelete').onclick = async () => {
    if (!state.activeAiChatId) return startNewAiChat();
    if (!confirm('Delete this saved AI chat thread?')) return;
    try {
      await api(`/api/sea-setup/ai/chats/${encodeURIComponent(state.activeAiChatId)}`, { method: 'DELETE' });
      toast('AI chat deleted');
      startNewAiChat();
      await loadAiChats();
    } catch (e) { toast(e.message, true); }
  };

  document.querySelectorAll('#sumCountryBtns [data-sum-country]').forEach((b) => {
    b.onclick = () => {
      setSumCountry(b.dataset.sumCountry);
      const scopeName = b.dataset.sumCountry === 'MY' ? 'Malaysia' : b.dataset.sumCountry === 'ID' ? 'Indonesia' : 'Malaysia & Indonesia';
      if ($('sumTitle').value.includes('Summary — ')) {
        $('sumTitle').value = `${state.sumCtx.sourceLabel} Summary — ${scopeName} (${new Date().toISOString().slice(0, 10)})`;
      }
    };
  });
  $('sumModalClose').onclick = closeSummarizeModal;
  $('sumModalCancel').onclick = closeSummarizeModal;
  $('btnSumGenerate').onclick = generateBulletSummary;
  $('btnSumSave').onclick = saveBulletSummary;
  $('sumPreview').oninput = () => { $('btnSumSave').disabled = !$('sumPreview').value.trim(); };

  loadAll();
  loadAiModels();
  loadAiChats();
})();
