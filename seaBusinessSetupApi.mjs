// ======================== BUSINESS SETUP (MALAYSIA & INDONESIA) API ========================
// Dedicated workspace for planning business setup in Malaysia & Indonesia:
// enquiries & chat history, outside research/info fetched, customers & contacts,
// charges & quotes, decisions log, and phased action plan.
// Registered from index.js via registerSeaBusinessSetupRoutes(app, db, { adminOk }).
import {
  doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  collection, getDocs, query, orderBy, limit
} from 'firebase/firestore';
import {
  QWEN_TEXT_MODEL,
  DEFAULT_TEXT_MODEL,
  resolveDeepSeek,
  deepseekFetchExtras
} from './aiProviders.mjs';
import {
  orderParts,
  cacheStats,
  cachedTokensFrom,
  logCacheShape,
  stableFingerprint
} from './promptCache.mjs';
import { recordAiCall } from './aiTracker.mjs';

const COL = {
  enquiries: 'seaSetupEnquiries',
  research: 'seaSetupResearch',
  customers: 'seaSetupCustomers',
  charges: 'seaSetupCharges',
  decisions: 'seaSetupDecisions',
  plan: 'seaSetupPlan'
};

const EXTRACT_MAX_TOKENS = 1400;
const DISCUSS_MAX_TOKENS = 1200;

const STABLE_EXTRACT_RULES = [
  'You are a careful business setup analyst for expanding a business into Malaysia and Indonesia.',
  'Extract structured records from raw copy-pasted text (WhatsApp chats, emails, web pages, quotes, or meeting notes).',
  'Never invent numbers, fees, phone numbers, company names, or legal requirements that are not present in the source text.',
  'Keep original currencies (MYR, IDR, USD, AED, PKR, SAR) exactly as written.',
  'Respond ONLY with valid JSON matching this exact shape (no markdown fences, no commentary):',
  '{',
  '  "summary": "2-4 sentence plain summary of the pasted content",',
  '  "facts": [{ "country": "MY|ID|BOTH", "category": "Company Structure|Capital & Shareholding|Licensing & Permits|Visa / EP / KITAS|Tax & Accounting|Banking|Office & Address|Market Research|Other", "title": "...", "details": "...", "sourceRef": "..." }],',
  '  "customers": [{ "country": "MY|ID|BOTH", "type": "Potential Customer|Supplier|Partner|Formation Agent|Lawyer|Accountant|Bank Contact|Official|Other", "name": "...", "company": "...", "phone": "...", "email": "...", "city": "...", "notes": "..." }],',
  '  "charges": [{ "country": "MY|ID|BOTH", "category": "Registration|Agent Fee|Government Fee|Office|Visa / EP / KITAS|Banking|Tax & Audit|Travel|Other", "title": "...", "amount": 0, "currency": "MYR|IDR|USD|AED|PKR|SAR", "frequency": "One-time|Monthly|Annual", "vendor": "...", "notes": "..." }],',
  '  "decisions": [{ "country": "MY|ID|BOTH", "title": "...", "options": "...", "chosen": "...", "rationale": "...", "status": "Proposed|Approved|Hold" }],',
  '  "planItems": [{ "country": "MY|ID|BOTH", "phase": "Phase 1: Research|Phase 2: Entity & Name|Phase 3: Licensing & Bank|Phase 4: Visa & Launch", "title": "...", "owner": "...", "estimatedCost": "", "notes": "..." }]',
  '}',
  'If a category has nothing in the text, return an empty array for it.'
].join('\n');

const STABLE_DISCUSS_RULES = [
  'You are a practical business setup advisor helping plan a new business in Malaysia and Indonesia.',
  'Compare Malaysia (e.g. Sdn Bhd, SSM, Labuan, EP) and Indonesia (e.g. PT PMA, OSS, NIB, KITAS) clearly when relevant.',
  'Give concise, structured, actionable answers with bullet points and clearly label estimates as estimates to verify with a licensed local agent/lawyer.',
  'Separate confirmed facts from assumptions. If the user asks about fees, timelines, or legal rules that can change, remind them to confirm current rates.',
  'Keep responses focused and easy to copy-paste into research notes or decisions.'
].join('\n');

const EXTRACT_FINGERPRINT = stableFingerprint(STABLE_EXTRACT_RULES);
const DISCUSS_FINGERPRINT = stableFingerprint(STABLE_DISCUSS_RULES);
let extractShapeLogged = false;
let discussShapeLogged = false;

const sstr = (v, max = 4000) => String(v == null ? '' : v).trim().slice(0, max);
const snum = (v) => {
  const n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const normCountry = (v) => {
  const s = String(v || '').trim().toUpperCase();
  if (s === 'MY' || s === 'MALAYSIA') return 'MY';
  if (s === 'ID' || s === 'INDONESIA') return 'ID';
  return 'BOTH';
};
const sarr = (v, maxItems = 20, itemMax = 100) => {
  if (!Array.isArray(v)) {
    return String(v || '').split(',').map((x) => sstr(x, itemMax)).filter(Boolean).slice(0, maxItems);
  }
  return v.map((x) => sstr(x, itemMax)).filter(Boolean).slice(0, maxItems);
};

async function getAppSettings(db) {
  try {
    const snap = await getDoc(doc(db, 'appData', 'settings'));
    return snap.exists() ? (snap.data() || {}) : {};
  } catch {
    return {};
  }
}

async function listCollection(db, colName, maxDocs = 300) {
  try {
    const q = query(collection(db, colName), orderBy('updatedAt', 'desc'), limit(maxDocs));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch {
    const snap = await getDocs(query(collection(db, colName), limit(maxDocs)));
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    rows.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    return rows;
  }
}

async function callSeaTextAI(db, { systemPrompt, userText, maxTokens, area, temperature = 0.25 }) {
  const st = await getAppSettings(db);
  const qwenKey = st.QWEN_API_KEY || process.env.QWEN_API_KEY || st.DASHSCOPE_API_KEY || process.env.DASHSCOPE_API_KEY || '';
  const qwenBase = String(st.QWEN_BASE_URL || process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
  const qwenModel = QWEN_TEXT_MODEL || DEFAULT_TEXT_MODEL;
  const ds = resolveDeepSeek(st);

  const candidates = [];
  if (qwenKey) {
    candidates.push({
      provider: 'qwen',
      base: qwenBase,
      key: qwenKey,
      model: qwenModel,
      extras: { enable_thinking: false }
    });
  }
  if (ds.key) {
    candidates.push({
      provider: 'deepseek',
      base: ds.base,
      key: ds.key,
      model: ds.model,
      extras: deepseekFetchExtras(ds.base)
    });
  }

  if (!candidates.length) {
    throw new Error('No AI provider key configured (QWEN_API_KEY or DEEPSEEK_API_KEY).');
  }

  let lastErr = null;
  for (const c of candidates) {
    try {
      const r = await fetch(c.base + '/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + c.key
        },
        body: JSON.stringify({
          model: c.model,
          temperature,
          max_tokens: maxTokens,
          ...c.extras,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userText }
          ]
        }),
        signal: AbortSignal.timeout(45000)
      });
      if (!r.ok) {
        const errBody = await r.text().catch(() => '');
        lastErr = new Error(`${c.provider} HTTP ${r.status}: ${errBody.slice(0, 180)}`);
        continue;
      }
      const data = await r.json();
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      const usage = data?.usage || {};
      const tokensIn = Number(usage.prompt_tokens) || 0;
      const tokensOut = Number(usage.completion_tokens) || 0;
      const cachedTokens = cachedTokensFrom(data);

      recordAiCall({
        provider: c.provider,
        model: c.model,
        area,
        tokensIn,
        tokensOut,
        cachedTokens,
        prompt: systemPrompt.slice(0, 500) + '\n...\n' + userText.slice(0, 500),
        response: text.slice(0, 1000)
      });

      if (text) {
        return { text, model: c.model, provider: c.provider, tokensIn, tokensOut, cachedTokens };
      }
      lastErr = new Error(`${c.provider} returned empty content`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All AI providers failed');
}

function safeJsonParse(raw) {
  const s = String(raw || '').trim();
  const stripped = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const start = stripped.indexOf('{');
    const end = stripped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(stripped.slice(start, end + 1));
    }
    throw new Error('AI returned invalid JSON');
  }
}

function sanitizeByType(type, body = {}, isUpdate = false) {
  const now = Date.now();
  const base = { updatedAt: now };
  if (!isUpdate) base.createdAt = now;

  switch (type) {
    case 'enquiries':
      return {
        ...base,
        country: normCountry(body.country),
        title: sstr(body.title || body.contactName || 'New Enquiry', 240),
        contactName: sstr(body.contactName, 160),
        company: sstr(body.company, 160),
        phone: sstr(body.phone, 80),
        email: sstr(body.email, 160),
        channel: sstr(body.channel || 'WhatsApp', 60),
        status: sstr(body.status || 'Open', 40),
        summary: sstr(body.summary, 3000),
        tags: sarr(body.tags),
        notes: sstr(body.notes, 4000)
      };
    case 'research':
      return {
        ...base,
        country: normCountry(body.country),
        category: sstr(body.category || 'Other', 80),
        title: sstr(body.title || 'Research Note', 240),
        details: sstr(body.details, 12000),
        sourceType: sstr(body.sourceType || 'Paste / Web', 60),
        sourceRef: sstr(body.sourceRef, 500),
        verified: !!body.verified,
        tags: sarr(body.tags)
      };
    case 'customers':
      return {
        ...base,
        country: normCountry(body.country),
        type: sstr(body.type || 'Potential Customer', 80),
        name: sstr(body.name || 'Unnamed Contact', 180),
        company: sstr(body.company, 180),
        phone: sstr(body.phone, 80),
        email: sstr(body.email, 160),
        city: sstr(body.city, 120),
        status: sstr(body.status || 'Active', 40),
        notes: sstr(body.notes, 4000),
        tags: sarr(body.tags)
      };
    case 'charges':
      return {
        ...base,
        country: normCountry(body.country),
        category: sstr(body.category || 'Other', 80),
        title: sstr(body.title || 'Charge Item', 240),
        amount: snum(body.amount),
        currency: sstr(body.currency || 'USD', 12).toUpperCase(),
        frequency: sstr(body.frequency || 'One-time', 40),
        status: sstr(body.status || 'Estimate', 40),
        vendor: sstr(body.vendor, 180),
        sourceRef: sstr(body.sourceRef, 400),
        notes: sstr(body.notes, 3000)
      };
    case 'decisions':
      return {
        ...base,
        country: normCountry(body.country),
        title: sstr(body.title || 'Decision', 240),
        options: sstr(body.options, 3000),
        chosen: sstr(body.chosen, 2000),
        rationale: sstr(body.rationale, 4000),
        decidedBy: sstr(body.decidedBy || 'Owner', 120),
        decidedDate: sstr(body.decidedDate || new Date(now).toISOString().slice(0, 10), 20),
        status: sstr(body.status || 'Proposed', 40),
        linkedRef: sstr(body.linkedRef, 400)
      };
    case 'plan':
      return {
        ...base,
        country: normCountry(body.country),
        phase: sstr(body.phase || 'Phase 1: Research', 80),
        title: sstr(body.title || 'Action Item', 240),
        owner: sstr(body.owner || 'Owner', 120),
        dueDate: sstr(body.dueDate, 20),
        estimatedCost: sstr(body.estimatedCost, 80),
        status: sstr(body.status || 'Todo', 40),
        priority: sstr(body.priority || 'Medium', 20),
        notes: sstr(body.notes, 3000)
      };
    default:
      return null;
  }
}

function buildMarkdownExport(allData, countryFilter) {
  const match = (r) => !countryFilter || countryFilter === 'ALL' || r.country === countryFilter || r.country === 'BOTH';
  const lines = [
    '# Business Setup in Malaysia & Indonesia',
    `Exported: ${new Date().toISOString()}`,
    countryFilter && countryFilter !== 'ALL' ? `Filter: ${countryFilter}` : 'Filter: All',
    ''
  ];

  const addSection = (heading, items, fmt) => {
    const filtered = (items || []).filter(match);
    lines.push(`## ${heading} (${filtered.length})`);
    if (!filtered.length) {
      lines.push('_None recorded yet._', '');
      return;
    }
    filtered.forEach((item, i) => {
      lines.push(fmt(item, i + 1));
    });
    lines.push('');
  };

  addSection('Decisions Log', allData.decisions, (d, i) =>
    `### ${i}. [${d.country}] ${d.title} (${d.status})\n- **Chosen:** ${d.chosen || '-'}\n- **Options:** ${d.options || '-'}\n- **Rationale:** ${d.rationale || '-'}\n- **Date:** ${d.decidedDate || '-'} | **By:** ${d.decidedBy || '-'}\n`
  );
  addSection('Action Plan', allData.plan, (p, i) =>
    `- [${p.status === 'Done' ? 'x' : ' '}] **[${p.country}] ${p.title}** — ${p.phase} | Owner: ${p.owner || '-'} | Due: ${p.dueDate || '-'} | Cost: ${p.estimatedCost || '-'} (${p.status})`
  );
  addSection('Charges & Costs', allData.charges, (c) =>
    `- **[${c.country}] ${c.title}**: ${c.currency} ${c.amount} (${c.frequency}, ${c.status}) — ${c.category}${c.vendor ? ' | Vendor: ' + c.vendor : ''}${c.notes ? ' — ' + c.notes : ''}`
  );
  addSection('Info Fetched & Research', allData.research, (r, i) =>
    `### ${i}. [${r.country}] ${r.title} (${r.category}${r.verified ? ', Verified' : ''})\n${r.details || ''}\n${r.sourceRef ? '\n_Source:_ ' + r.sourceRef + '\n' : ''}`
  );
  addSection('Customers & Contacts', allData.customers, (c) =>
    `- **[${c.country}] ${c.name}** (${c.type})${c.company ? ' — ' + c.company : ''}${c.phone ? ' | ' + c.phone : ''}${c.email ? ' | ' + c.email : ''}${c.city ? ' | ' + c.city : ''}${c.notes ? '\n  ' + c.notes : ''}`
  );
  addSection('Enquiries', allData.enquiries, (e) =>
    `- **[${e.country}] ${e.title}** (${e.channel}, ${e.status})${e.contactName ? ' | ' + e.contactName : ''}${e.phone ? ' | ' + e.phone : ''}${e.summary ? '\n  Summary: ' + e.summary : ''}`
  );

  return lines.join('\n');
}

export function registerSeaBusinessSetupRoutes(app, db, deps = {}) {
  const adminOk = typeof deps.adminOk === 'function' ? deps.adminOk : () => true;
  const guard = (req, res, next) => (adminOk(req) ? next() : res.status(401).json({ error: 'Admin token required' }));

  app.use('/api/sea-setup', guard);

  // --- Summary & dashboard stats ---
  app.get('/api/sea-setup/summary', async (req, res) => {
    try {
      const [enquiries, research, customers, charges, decisions, plan] = await Promise.all([
        listCollection(db, COL.enquiries, 250),
        listCollection(db, COL.research, 250),
        listCollection(db, COL.customers, 250),
        listCollection(db, COL.charges, 250),
        listCollection(db, COL.decisions, 250),
        listCollection(db, COL.plan, 250)
      ]);

      const totalsByCurrency = {};
      const byCountry = { MY: {}, ID: {}, BOTH: {} };
      for (const ch of charges) {
        const cur = ch.currency || 'USD';
        const amt = Number(ch.amount) || 0;
        totalsByCurrency[cur] = (totalsByCurrency[cur] || 0) + amt;
        const cKey = byCountry[ch.country] ? ch.country : 'BOTH';
        byCountry[cKey][cur] = (byCountry[cKey][cur] || 0) + amt;
      }

      const planDone = plan.filter((p) => p.status === 'Done').length;
      res.json({
        counts: {
          enquiries: enquiries.length,
          research: research.length,
          verifiedResearch: research.filter((r) => r.verified).length,
          customers: customers.length,
          charges: charges.length,
          decisions: decisions.length,
          approvedDecisions: decisions.filter((d) => d.status === 'Approved').length,
          plan: plan.length,
          planDone
        },
        totalsByCurrency,
        totalsByCountryCurrency: byCountry,
        countryCounts: {
          MY: {
            enquiries: enquiries.filter((x) => x.country === 'MY' || x.country === 'BOTH').length,
            research: research.filter((x) => x.country === 'MY' || x.country === 'BOTH').length,
            customers: customers.filter((x) => x.country === 'MY' || x.country === 'BOTH').length,
            decisions: decisions.filter((x) => x.country === 'MY' || x.country === 'BOTH').length,
            plan: plan.filter((x) => x.country === 'MY' || x.country === 'BOTH').length
          },
          ID: {
            enquiries: enquiries.filter((x) => x.country === 'ID' || x.country === 'BOTH').length,
            research: research.filter((x) => x.country === 'ID' || x.country === 'BOTH').length,
            customers: customers.filter((x) => x.country === 'ID' || x.country === 'BOTH').length,
            decisions: decisions.filter((x) => x.country === 'ID' || x.country === 'BOTH').length,
            plan: plan.filter((x) => x.country === 'ID' || x.country === 'BOTH').length
          }
        }
      });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to load summary' });
    }
  });

  // --- Generic CRUD for each section ---
  for (const type of Object.keys(COL)) {
    const colName = COL[type];

    app.get(`/api/sea-setup/${type}`, async (req, res) => {
      try {
        const items = await listCollection(db, colName, 300);
        const country = String(req.query.country || '').trim().toUpperCase();
        const filtered = (country === 'MY' || country === 'ID')
          ? items.filter((it) => it.country === country || it.country === 'BOTH')
          : items;
        res.json({ items: filtered });
      } catch (e) {
        res.status(500).json({ error: e.message || `Failed to list ${type}` });
      }
    });

    app.post(`/api/sea-setup/${type}`, async (req, res) => {
      try {
        const payload = sanitizeByType(type, req.body || {}, false);
        const ref = await addDoc(collection(db, colName), payload);
        res.status(201).json({ id: ref.id, item: { id: ref.id, ...payload } });
      } catch (e) {
        res.status(500).json({ error: e.message || `Failed to create ${type}` });
      }
    });

    app.put(`/api/sea-setup/${type}/:id`, async (req, res) => {
      try {
        const id = sstr(req.params.id, 120);
        const docRef = doc(db, colName, id);
        const snap = await getDoc(docRef);
        if (!snap.exists()) return res.status(404).json({ error: 'Record not found' });
        const existing = snap.data() || {};
        const merged = { ...existing, ...(req.body || {}) };
        const payload = sanitizeByType(type, merged, true);
        payload.createdAt = existing.createdAt || payload.updatedAt;
        await updateDoc(docRef, payload);
        res.json({ id, item: { id, ...payload } });
      } catch (e) {
        res.status(500).json({ error: e.message || `Failed to update ${type}` });
      }
    });

    app.delete(`/api/sea-setup/${type}/:id`, async (req, res) => {
      try {
        const id = sstr(req.params.id, 120);
        await deleteDoc(doc(db, colName, id));
        res.json({ ok: true, id });
      } catch (e) {
        res.status(500).json({ error: e.message || `Failed to delete ${type}` });
      }
    });
  }

  // --- Enquiry Chat History (subcollection messages) ---
  app.get('/api/sea-setup/enquiries/:id/messages', async (req, res) => {
    try {
      const id = sstr(req.params.id, 120);
      const q = query(collection(db, COL.enquiries, id, 'messages'), orderBy('timestamp', 'asc'), limit(500));
      const snap = await getDocs(q);
      const messages = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      res.json({ messages });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to load messages' });
    }
  });

  app.post('/api/sea-setup/enquiries/:id/messages', async (req, res) => {
    try {
      const id = sstr(req.params.id, 120);
      const enqRef = doc(db, COL.enquiries, id);
      const snap = await getDoc(enqRef);
      if (!snap.exists()) return res.status(404).json({ error: 'Enquiry not found' });

      const now = Date.now();
      const rawMessages = Array.isArray(req.body?.messages)
        ? req.body.messages
        : [req.body || {}];

      const saved = [];
      for (let i = 0; i < rawMessages.length && i < 100; i++) {
        const m = rawMessages[i] || {};
        const text = sstr(m.text, 8000);
        if (!text) continue;
        const msg = {
          sender: sstr(m.sender || (m.role === 'out' ? 'Me' : 'Contact'), 120),
          role: m.role === 'out' ? 'out' : (m.role === 'note' ? 'note' : 'in'),
          text,
          source: sstr(m.source || 'manual', 40),
          timestamp: Number(m.timestamp) || (now + i)
        };
        const ref = await addDoc(collection(db, COL.enquiries, id, 'messages'), msg);
        saved.push({ id: ref.id, ...msg });
      }
      await setDoc(enqRef, { updatedAt: now }, { merge: true });
      res.status(201).json({ messages: saved });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to save message(s)' });
    }
  });

  app.delete('/api/sea-setup/enquiries/:id/messages/:msgId', async (req, res) => {
    try {
      const id = sstr(req.params.id, 120);
      const msgId = sstr(req.params.msgId, 120);
      await deleteDoc(doc(db, COL.enquiries, id, 'messages', msgId));
      res.json({ ok: true, id: msgId });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to delete message' });
    }
  });

  // --- AI: Extract structured Facts, Customers, Charges, Decisions & Plan from raw pasted text ---
  app.post('/api/sea-setup/ai/extract', async (req, res) => {
    try {
      const rawText = sstr(req.body?.text, 16000);
      if (!rawText) return res.status(400).json({ error: 'Paste some text first.' });
      const country = normCountry(req.body?.country);
      const contextHint = sstr(req.body?.contextHint, 300);

      const semiBlock = `Target country scope: ${country}${contextHint ? '\nContext: ' + contextHint : ''}`;
      const volatileBlock = `SOURCE TEXT:\n${rawText}`;

      const systemPrompt = orderParts({
        stable: [STABLE_EXTRACT_RULES],
        semi: [],
        volatile: []
      });
      const userPrompt = orderParts({
        stable: [],
        semi: [semiBlock],
        volatile: [volatileBlock]
      });

      if (!extractShapeLogged) {
        extractShapeLogged = true;
        logCacheShape('sea-setup-extract', cacheStats({ stable: [STABLE_EXTRACT_RULES], semi: [semiBlock], volatile: [volatileBlock] }), EXTRACT_FINGERPRINT);
      }

      const aiRes = await callSeaTextAI(db, {
        systemPrompt,
        userText: userPrompt,
        maxTokens: EXTRACT_MAX_TOKENS,
        area: 'sea_setup_extract',
        temperature: 0.1
      });

      const parsed = safeJsonParse(aiRes.text);
      res.json({
        model: aiRes.model,
        provider: aiRes.provider,
        tokensIn: aiRes.tokensIn,
        tokensOut: aiRes.tokensOut,
        cachedTokens: aiRes.cachedTokens,
        extracted: {
          summary: sstr(parsed.summary, 2000),
          facts: Array.isArray(parsed.facts) ? parsed.facts.slice(0, 25) : [],
          customers: Array.isArray(parsed.customers) ? parsed.customers.slice(0, 20) : [],
          charges: Array.isArray(parsed.charges) ? parsed.charges.slice(0, 30) : [],
          decisions: Array.isArray(parsed.decisions) ? parsed.decisions.slice(0, 15) : [],
          planItems: Array.isArray(parsed.planItems) ? parsed.planItems.slice(0, 20) : []
        }
      });
    } catch (e) {
      res.status(500).json({ error: e.message || 'AI extraction failed' });
    }
  });

  // --- AI: Discussion / advisor chat for MY & ID business setup ---
  app.post('/api/sea-setup/ai/discuss', async (req, res) => {
    try {
      const message = sstr(req.body?.message, 6000);
      if (!message) return res.status(400).json({ error: 'Message is required.' });
      const country = normCountry(req.body?.country);
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-10) : [];
      const historyText = history
        .map((m) => `${m.role === 'assistant' ? 'Advisor' : 'Owner'}: ${sstr(m.text, 1000)}`)
        .join('\n');

      const semiBlock = `Active country focus: ${country}`;
      const volatileBlock = [
        historyText ? `RECENT DISCUSSION:\n${historyText}` : '',
        `OWNER QUESTION:\n${message}`
      ].filter(Boolean).join('\n\n');

      const systemPrompt = orderParts({
        stable: [STABLE_DISCUSS_RULES],
        semi: [],
        volatile: []
      });
      const userPrompt = orderParts({
        stable: [],
        semi: [semiBlock],
        volatile: [volatileBlock]
      });

      if (!discussShapeLogged) {
        discussShapeLogged = true;
        logCacheShape('sea-setup-discuss', cacheStats({ stable: [STABLE_DISCUSS_RULES], semi: [semiBlock], volatile: [volatileBlock] }), DISCUSS_FINGERPRINT);
      }

      const aiRes = await callSeaTextAI(db, {
        systemPrompt,
        userText: userPrompt,
        maxTokens: DISCUSS_MAX_TOKENS,
        area: 'sea_setup_discuss',
        temperature: 0.35
      });

      res.json({
        reply: aiRes.text,
        model: aiRes.model,
        provider: aiRes.provider,
        tokensIn: aiRes.tokensIn,
        tokensOut: aiRes.tokensOut,
        cachedTokens: aiRes.cachedTokens
      });
    } catch (e) {
      res.status(500).json({ error: e.message || 'AI discussion failed' });
    }
  });

  // --- Export ---
  app.get('/api/sea-setup/export', async (req, res) => {
    try {
      const format = String(req.query.format || 'md').toLowerCase();
      const country = String(req.query.country || 'ALL').toUpperCase();
      const [enquiries, research, customers, charges, decisions, plan] = await Promise.all([
        listCollection(db, COL.enquiries, 300),
        listCollection(db, COL.research, 300),
        listCollection(db, COL.customers, 300),
        listCollection(db, COL.charges, 300),
        listCollection(db, COL.decisions, 300),
        listCollection(db, COL.plan, 300)
      ]);
      const data = { enquiries, research, customers, charges, decisions, plan };

      if (format === 'json') {
        res.setHeader('Content-Disposition', 'attachment; filename="business-setup-my-id.json"');
        return res.json(data);
      }
      const md = buildMarkdownExport(data, country);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="business-setup-my-id.md"');
      res.send(md);
    } catch (e) {
      res.status(500).json({ error: e.message || 'Export failed' });
    }
  });

  console.log('[SEA SETUP] 🌏 Business Setup (Malaysia & Indonesia) routes registered at /api/sea-setup/*');
}
