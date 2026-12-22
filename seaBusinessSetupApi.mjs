// ======================== BUSINESS SETUP (MALAYSIA & INDONESIA) API ========================
// Dedicated workspace for planning business setup in Malaysia & Indonesia:
// enquiries & chat history, outside research/info fetched, customers & contacts,
// charges & quotes, decisions log, and phased action plan.
// Registered from index.js via registerSeaBusinessSetupRoutes(app, db, { adminOk }).
import {
  doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  collection, getDocs, query, orderBy, limit
} from 'firebase/firestore';
import { createRequire } from 'module';
import multer from 'multer';
import {
  QWEN_TEXT_MODEL,
  QWEN_VISION_MODEL,
  DEFAULT_TEXT_MODEL,
  GEMINI_TEXT_MODEL,
  GEMINI_TEXT_CHAIN,
  GEMINI_MEDIA_CHAIN,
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

const require = createRequire(import.meta.url);
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const COL = {
  enquiries: 'seaSetupEnquiries',
  research: 'seaSetupResearch',
  customers: 'seaSetupCustomers',
  charges: 'seaSetupCharges',
  decisions: 'seaSetupDecisions',
  plan: 'seaSetupPlan'
};
const AI_CHATS_COL = 'seaSetupAiChats';

const EXTRACT_MAX_TOKENS = 1400;
const DISCUSS_MAX_TOKENS = 1200;
const SUMMARIZE_MAX_TOKENS = 900;
const MEDIA_MAX_TOKENS = 1400;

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

const STABLE_SUMMARIZE_RULES = [
  'You are a concise executive note-taker for a Malaysia & Indonesia business setup project.',
  'Summarize the provided chat conversation into clear, scannable bullet points.',
  'Use short plain sections only when relevant: Key Facts, Costs / Fees Mentioned, Decisions / Recommendations, Open Questions, Next Action Items.',
  'Preserve exact figures, currencies (MYR, IDR, USD, AED, PKR, SAR), company types, timelines, and contact names mentioned in the chat.',
  'Do not invent anything that was not discussed in the chat. Keep it crisp and ready to save for future reference.'
].join('\n');

const STABLE_MEDIA_EXTRACT_RULES = [
  'You are extracting factual text and key structured details from an attached image or PDF document for a Malaysia & Indonesia business setup discussion.',
  'Transcribe all important text, figures, fees, currencies (MYR, IDR, USD, AED, PKR, SAR), company names, dates, contact details, legal requirements, and line items accurately.',
  'Do NOT invent or guess values that are unclear or missing — write "[unclear]" where unreadable.',
  'Keep the output concise, clean, and well-structured so the chat advisor can reference it directly.'
].join('\n');

const EXTRACT_FINGERPRINT = stableFingerprint(STABLE_EXTRACT_RULES);
const DISCUSS_FINGERPRINT = stableFingerprint(STABLE_DISCUSS_RULES);
const SUMMARIZE_FINGERPRINT = stableFingerprint(STABLE_SUMMARIZE_RULES);
const MEDIA_FINGERPRINT = stableFingerprint(STABLE_MEDIA_EXTRACT_RULES);
let extractShapeLogged = false;
let discussShapeLogged = false;
let summarizeShapeLogged = false;
let mediaShapeLogged = false;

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

function buildProviderPool(st) {
  const qwenKey = st.QWEN_API_KEY || process.env.QWEN_API_KEY || st.DASHSCOPE_API_KEY || process.env.DASHSCOPE_API_KEY || '';
  const qwenBase = String(st.QWEN_BASE_URL || process.env.QWEN_BASE_URL || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
  const qwenModel = QWEN_TEXT_MODEL || DEFAULT_TEXT_MODEL;
  const ds = resolveDeepSeek(st);
  const geminiKey = st.GEMINI_API_KEY || process.env.GEMINI_API_KEY || st.geminiApiKey || '';

  return {
    qwen: qwenKey ? {
      provider: 'qwen',
      base: qwenBase,
      key: qwenKey,
      model: qwenModel,
      extras: { enable_thinking: false }
    } : null,
    deepseek: ds.key ? {
      provider: 'deepseek',
      base: ds.base,
      key: ds.key,
      model: ds.model,
      extras: deepseekFetchExtras(ds.base)
    } : null,
    gemini: geminiKey ? {
      provider: 'gemini',
      key: geminiKey,
      model: GEMINI_TEXT_MODEL,
      chain: GEMINI_TEXT_CHAIN
    } : null
  };
}

async function callSeaTextAI(db, { systemPrompt, userText, maxTokens, area, temperature = 0.25, preferredProvider = 'auto' }) {
  const st = await getAppSettings(db);
  const pool = buildProviderPool(st);
  const pref = String(preferredProvider || 'auto').toLowerCase();

  // Respect user's explicit model choice first; fall back cheapest-first for text work.
  const order = [];
  if (pref === 'deepseek' && pool.deepseek) order.push(pool.deepseek);
  else if (pref === 'gemini' && pool.gemini) order.push(pool.gemini);
  else if (pref === 'qwen' && pool.qwen) order.push(pool.qwen);

  for (const key of ['qwen', 'deepseek', 'gemini']) {
    const c = pool[key];
    if (c && !order.includes(c)) order.push(c);
  }

  if (!order.length) {
    throw new Error('No AI provider key configured (QWEN_API_KEY, DEEPSEEK_API_KEY, or GEMINI_API_KEY).');
  }

  let lastErr = null;
  for (const c of order) {
    if (c.provider === 'gemini') {
      const chain = Array.isArray(c.chain) && c.chain.length ? c.chain : [GEMINI_TEXT_MODEL];
      for (const gm of chain) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gm)}:generateContent?key=${encodeURIComponent(c.key)}`;
          const r = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: 'user', parts: [{ text: userText }] }],
              generationConfig: {
                temperature,
                maxOutputTokens: maxTokens
              }
            }),
            signal: AbortSignal.timeout(45000)
          });
          if (!r.ok) {
            const errBody = await r.text().catch(() => '');
            lastErr = new Error(`gemini (${gm}) HTTP ${r.status}: ${errBody.slice(0, 180)}`);
            continue;
          }
          const data = await r.json();
          const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
          const um = data?.usageMetadata || {};
          const tokensIn = Number(um.promptTokenCount) || 0;
          const tokensOut = Number(um.candidatesTokenCount) || 0;
          const cachedTokens = cachedTokensFrom(data);

          recordAiCall({
            provider: 'gemini',
            model: gm,
            area,
            tokensIn,
            tokensOut,
            cachedTokens,
            prompt: systemPrompt.slice(0, 500) + '\n...\n' + userText.slice(0, 500),
            response: text.slice(0, 1000)
          });

          if (text) {
            return { text, model: gm, provider: 'gemini', tokensIn, tokensOut, cachedTokens };
          }
          lastErr = new Error(`gemini (${gm}) returned empty content`);
        } catch (err) {
          lastErr = err;
        }
      }
      continue;
    }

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

  // --- AI: Available selectable models (imported strictly from aiProviders.mjs) ---
  app.get('/api/sea-setup/ai/models', async (req, res) => {
    try {
      const st = await getAppSettings(db);
      const pool = buildProviderPool(st);
      const models = [
        {
          id: 'auto',
          label: `Auto (Cheapest: ${QWEN_TEXT_MODEL})`,
          provider: 'auto',
          available: !!(pool.qwen || pool.deepseek || pool.gemini)
        },
        {
          id: 'qwen',
          label: `Qwen · ${pool.qwen ? pool.qwen.model : QWEN_TEXT_MODEL} (recommended)`,
          provider: 'qwen',
          available: !!pool.qwen
        },
        {
          id: 'deepseek',
          label: `DeepSeek · ${pool.deepseek ? pool.deepseek.model : resolveDeepSeek({}).model}`,
          provider: 'deepseek',
          available: !!pool.deepseek
        },
        {
          id: 'gemini',
          label: `Gemini · ${GEMINI_TEXT_MODEL} (alt)`,
          provider: 'gemini',
          available: !!pool.gemini
        }
      ];
      res.json({ models, defaultId: pool.qwen ? 'qwen' : 'auto' });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to load AI models' });
    }
  });

  // --- AI: Persistent chat threads for Business Setup ---
  app.get('/api/sea-setup/ai/chats', async (req, res) => {
    try {
      const items = await listCollection(db, AI_CHATS_COL, 100);
      res.json({ items });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to list AI chats' });
    }
  });

  app.post('/api/sea-setup/ai/chats', async (req, res) => {
    try {
      const now = Date.now();
      const payload = {
        title: sstr(req.body?.title || 'New AI Setup Chat', 160),
        country: normCountry(req.body?.country),
        modelChoice: sstr(req.body?.modelChoice || 'qwen', 40).toLowerCase(),
        messageCount: 0,
        createdAt: now,
        updatedAt: now
      };
      const ref = await addDoc(collection(db, AI_CHATS_COL), payload);
      res.status(201).json({ id: ref.id, item: { id: ref.id, ...payload } });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to create AI chat' });
    }
  });

  app.delete('/api/sea-setup/ai/chats/:id', async (req, res) => {
    try {
      const id = sstr(req.params.id, 120);
      await deleteDoc(doc(db, AI_CHATS_COL, id));
      res.json({ ok: true, id });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to delete AI chat' });
    }
  });

  app.get('/api/sea-setup/ai/chats/:id/messages', async (req, res) => {
    try {
      const id = sstr(req.params.id, 120);
      const q = query(collection(db, AI_CHATS_COL, id, 'messages'), orderBy('timestamp', 'asc'), limit(300));
      const snap = await getDocs(q);
      const messages = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      res.json({ messages });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to load chat messages' });
    }
  });

  // --- AI: Read attached Image or PDF as clean text context (cost-first: pdf-parse -> Gemini for PDFs, Qwen Vision -> Gemini for images) ---
  app.post('/api/sea-setup/ai/read-attachment', mediaUpload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file || !file.buffer) return res.status(400).json({ error: 'No file uploaded.' });

      const name = sstr(file.originalname || 'attachment', 180);
      const mimeType = sstr(file.mimetype || 'application/octet-stream', 120).toLowerCase();
      const size = Number(file.size || file.buffer.length) || 0;
      const isPdf = mimeType === 'application/pdf' || /\.pdf$/i.test(name);
      const isImage = mimeType.startsWith('image/');

      if (!isPdf && !isImage) {
        return res.status(400).json({ error: 'Only images (PNG/JPG/WEBP/GIF) and PDF files are supported.' });
      }

      const st = await getAppSettings(db);
      const pool = buildProviderPool(st);
      const base64 = file.buffer.toString('base64');

      // 1) PDF with a text layer -> pdf-parse (free, instant, exact)
      if (isPdf) {
        try {
          const { PDFParse } = require('pdf-parse');
          const parsed = await new PDFParse({ data: file.buffer }).getText();
          const pdfText = sstr(parsed?.text || '', 12000);
          if (pdfText.length >= 80) {
            return res.json({
              name, mimeType: 'application/pdf', size,
              method: 'pdf-parse', model: 'pdf-parse',
              text: pdfText, chars: pdfText.length
            });
          }
        } catch (pdfErr) {
          console.warn('[SEA SETUP] pdf-parse fallback to Gemini:', sstr(pdfErr?.message || pdfErr, 140));
        }
      }

      const userInstruction = isPdf
        ? `Extract all relevant text, figures, fees, requirements, and contact details from this PDF (${name}).`
        : `Read and extract all relevant text, figures, fees, requirements, tables, and contact details from this image (${name}).`;

      const systemPrompt = orderParts({ stable: [STABLE_MEDIA_EXTRACT_RULES], semi: [], volatile: [] });
      const userPrompt = orderParts({ stable: [], semi: [], volatile: [userInstruction] });
      if (!mediaShapeLogged) {
        mediaShapeLogged = true;
        logCacheShape('sea-setup-media', cacheStats({ stable: [STABLE_MEDIA_EXTRACT_RULES], semi: [], volatile: [userInstruction] }), MEDIA_FINGERPRINT);
      }

      let lastErr = null;

      // 2) Images -> Qwen Vision first (cheapest vision model)
      if (isImage && pool.qwen) {
        try {
          const dataUrl = `data:${mimeType};base64,${base64}`;
          const r = await fetch(pool.qwen.base + '/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + pool.qwen.key
            },
            body: JSON.stringify({
              model: QWEN_VISION_MODEL,
              temperature: 0.1,
              max_tokens: MEDIA_MAX_TOKENS,
              messages: [
                { role: 'system', content: systemPrompt },
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: userPrompt },
                    { type: 'image_url', image_url: { url: dataUrl } }
                  ]
                }
              ]
            }),
            signal: AbortSignal.timeout(60000)
          });
          if (!r.ok) {
            const errBody = await r.text().catch(() => '');
            lastErr = new Error(`qwen-vision HTTP ${r.status}: ${errBody.slice(0, 180)}`);
          } else {
            const data = await r.json();
            const text = sstr(data?.choices?.[0]?.message?.content || '', 12000);
            const usage = data?.usage || {};
            const tokensIn = Number(usage.prompt_tokens) || 0;
            const tokensOut = Number(usage.completion_tokens) || 0;
            const cachedTokens = cachedTokensFrom(data);
            recordAiCall({
              provider: 'qwen',
              model: QWEN_VISION_MODEL,
              area: 'sea_setup_media',
              tokensIn, tokensOut, cachedTokens,
              prompt: `[image: ${name}] ${userInstruction}`,
              response: text.slice(0, 1000)
            });
            if (text) {
              return res.json({
                name, mimeType, size,
                method: 'qwen-vision', model: QWEN_VISION_MODEL,
                tokensIn, tokensOut, cachedTokens,
                text, chars: text.length
              });
            }
          }
        } catch (err) {
          lastErr = err;
        }
      }

      // 3) PDFs (scanned/fallback) & Image fallback -> Gemini media chain
      if (pool.gemini) {
        const chain = Array.isArray(GEMINI_MEDIA_CHAIN) && GEMINI_MEDIA_CHAIN.length ? GEMINI_MEDIA_CHAIN : [GEMINI_TEXT_MODEL];
        for (const gm of chain) {
          try {
            const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(gm)}:generateContent?key=${encodeURIComponent(pool.gemini.key)}`;
            const r = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemPrompt }] },
                contents: [{
                  role: 'user',
                  parts: [
                    { text: userPrompt },
                    { inlineData: { mimeType: isPdf ? 'application/pdf' : mimeType, data: base64 } }
                  ]
                }],
                generationConfig: {
                  temperature: 0.1,
                  maxOutputTokens: MEDIA_MAX_TOKENS
                }
              }),
              signal: AbortSignal.timeout(60000)
            });
            if (!r.ok) {
              const errBody = await r.text().catch(() => '');
              lastErr = new Error(`gemini (${gm}) HTTP ${r.status}: ${errBody.slice(0, 180)}`);
              continue;
            }
            const data = await r.json();
            const text = sstr(data?.candidates?.[0]?.content?.parts?.[0]?.text || '', 12000);
            const um = data?.usageMetadata || {};
            const tokensIn = Number(um.promptTokenCount) || 0;
            const tokensOut = Number(um.candidatesTokenCount) || 0;
            const cachedTokens = cachedTokensFrom(data);
            recordAiCall({
              provider: 'gemini',
              model: gm,
              area: 'sea_setup_media',
              tokensIn, tokensOut, cachedTokens,
              prompt: `[${isPdf ? 'pdf' : 'image'}: ${name}] ${userInstruction}`,
              response: text.slice(0, 1000)
            });
            if (text) {
              return res.json({
                name, mimeType: isPdf ? 'application/pdf' : mimeType, size,
                method: 'gemini-media', model: gm,
                tokensIn, tokensOut, cachedTokens,
                text, chars: text.length
              });
            }
          } catch (err) {
            lastErr = err;
          }
        }
      }

      throw lastErr || new Error('No vision/PDF AI provider key configured (QWEN_API_KEY or GEMINI_API_KEY).');
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to read attachment' });
    }
  });

  // --- AI: Discussion / advisor chat for MY & ID business setup (with selectable model + attachments + persistence) ---
  app.post('/api/sea-setup/ai/discuss', async (req, res) => {
    try {
      const attachments = Array.isArray(req.body?.attachments)
        ? req.body.attachments.slice(0, 3).map((a) => ({
            name: sstr(a?.name || 'attachment', 180),
            mimeType: sstr(a?.mimeType || '', 120),
            size: Number(a?.size) || 0,
            method: sstr(a?.method || '', 40),
            text: sstr(a?.text || '', 6000)
          })).filter((a) => a.text || a.name)
        : [];

      const rawMessage = sstr(req.body?.message, 6000);
      if (!rawMessage && !attachments.length) {
        return res.status(400).json({ error: 'Message or attachment is required.' });
      }
      const message = rawMessage || `Please analyze the attached file(s) (${attachments.map((a) => a.name).join(', ')}) for my Malaysia & Indonesia business setup.`;
      const country = normCountry(req.body?.country);
      const modelChoice = sstr(req.body?.modelChoice || 'auto', 40).toLowerCase();
      let chatId = sstr(req.body?.chatId, 120);

      let history = Array.isArray(req.body?.history) ? req.body.history.slice(-12) : [];
      if (chatId) {
        try {
          const q = query(collection(db, AI_CHATS_COL, chatId, 'messages'), orderBy('timestamp', 'asc'), limit(30));
          const snap = await getDocs(q);
          if (!snap.empty) {
            history = snap.docs.map((d) => d.data()).slice(-12);
          }
        } catch { /* fall back to request history */ }
      }

      const historyText = history
        .map((m) => {
          const attNote = Array.isArray(m.attachments) && m.attachments.length
            ? '\n' + m.attachments.map((a) => `[Attached ${a.name}]: ${sstr(a.text, 1000)}`).join('\n')
            : '';
          return `${m.role === 'assistant' ? 'Advisor' : 'Owner'}: ${sstr(m.text, 1200)}${attNote}`;
        })
        .join('\n');

      const attachBlock = attachments.length
        ? attachments.map((a, idx) => `ATTACHED FILE #${idx + 1}: ${a.name} (${a.mimeType || 'file'})\n${a.text}`).join('\n\n')
        : '';

      const semiBlock = `Active country focus: ${country}`;
      const volatileBlock = [
        historyText ? `RECENT DISCUSSION:\n${historyText}` : '',
        attachBlock ? `NEW ATTACHED CONTEXT:\n${attachBlock}` : '',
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
        temperature: 0.35,
        preferredProvider: modelChoice
      });

      // Persist both user & assistant messages into seaSetupAiChats when chatId is passed or auto-created
      const now = Date.now();
      let savedChat = null;
      if (req.body?.persist !== false) {
        if (!chatId) {
          const title = message.replace(/\s+/g, ' ').slice(0, 64) || 'AI Setup Chat';
          const ref = await addDoc(collection(db, AI_CHATS_COL), {
            title,
            country,
            modelChoice,
            messageCount: 0,
            createdAt: now,
            updatedAt: now
          });
          chatId = ref.id;
          savedChat = { id: chatId, title, country, modelChoice };
        }
        await addDoc(collection(db, AI_CHATS_COL, chatId, 'messages'), {
          role: 'user',
          text: message,
          ...(attachments.length ? { attachments } : {}),
          country,
          timestamp: now
        });
        await addDoc(collection(db, AI_CHATS_COL, chatId, 'messages'), {
          role: 'assistant',
          text: aiRes.text,
          model: aiRes.model,
          provider: aiRes.provider,
          tokensIn: aiRes.tokensIn,
          tokensOut: aiRes.tokensOut,
          cachedTokens: aiRes.cachedTokens,
          country,
          timestamp: now + 1
        });
        await setDoc(doc(db, AI_CHATS_COL, chatId), {
          updatedAt: now + 1,
          country,
          modelChoice,
          lastMessage: aiRes.text.slice(0, 140),
          messageCount: history.length + 2
        }, { merge: true });
      }

      res.json({
        chatId: chatId || null,
        chat: savedChat,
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

  // --- AI: Summarize a chat in bullet points (optionally save directly to MY / ID / BOTH Research) ---
  app.post('/api/sea-setup/ai/summarize-chat', async (req, res) => {
    try {
      const targetCountry = normCountry(req.body?.country);
      const modelChoice = sstr(req.body?.modelChoice || 'auto', 40).toLowerCase();
      const chatId = sstr(req.body?.chatId, 120);
      let transcript = sstr(req.body?.text, 16000);

      const fmtMsgForSummary = (m, defaultSender) => {
        const who = m.role === 'assistant' ? 'Advisor' : (m.sender || defaultSender);
        const att = Array.isArray(m.attachments) && m.attachments.length
          ? '\n' + m.attachments.map((a) => `[Attached ${a.name}]: ${sstr(a.text, 1500)}`).join('\n')
          : '';
        return `${who}: ${sstr(m.text, 2000)}${att}`;
      };

      if (!transcript && Array.isArray(req.body?.messages) && req.body.messages.length) {
        transcript = req.body.messages
          .map((m) => fmtMsgForSummary(m, 'Owner'))
          .join('\n\n')
          .slice(0, 16000);
      }
      if (!transcript && chatId) {
        const q = query(collection(db, AI_CHATS_COL, chatId, 'messages'), orderBy('timestamp', 'asc'), limit(200));
        const snap = await getDocs(q);
        transcript = snap.docs
          .map((d) => d.data())
          .map((m) => fmtMsgForSummary(m, 'Owner'))
          .join('\n\n')
          .slice(0, 16000);
      }
      if (!transcript) return res.status(400).json({ error: 'No chat messages to summarize.' });

      const semiBlock = `Target save scope: ${targetCountry === 'MY' ? 'Malaysia' : targetCountry === 'ID' ? 'Indonesia' : 'Both Malaysia & Indonesia (All)'}`;
      const volatileBlock = `CHAT TRANSCRIPT:\n${transcript}`;

      const systemPrompt = orderParts({
        stable: [STABLE_SUMMARIZE_RULES],
        semi: [],
        volatile: []
      });
      const userPrompt = orderParts({
        stable: [],
        semi: [semiBlock],
        volatile: [volatileBlock]
      });

      if (!summarizeShapeLogged) {
        summarizeShapeLogged = true;
        logCacheShape('sea-setup-summarize', cacheStats({ stable: [STABLE_SUMMARIZE_RULES], semi: [semiBlock], volatile: [volatileBlock] }), SUMMARIZE_FINGERPRINT);
      }

      const aiRes = await callSeaTextAI(db, {
        systemPrompt,
        userText: userPrompt,
        maxTokens: SUMMARIZE_MAX_TOKENS,
        area: 'sea_setup_summarize',
        temperature: 0.2,
        preferredProvider: modelChoice
      });

      let saved = null;
      if (req.body?.saveToResearch) {
        const now = Date.now();
        const scopeLabel = targetCountry === 'MY' ? 'Malaysia' : targetCountry === 'ID' ? 'Indonesia' : 'Malaysia & Indonesia';
        const title = sstr(req.body?.title || `Chat Summary — ${scopeLabel} (${new Date(now).toISOString().slice(0, 10)})`, 240);
        const payload = sanitizeByType('research', {
          country: targetCountry,
          category: sstr(req.body?.category || 'Market Research', 80),
          title,
          details: aiRes.text,
          sourceType: 'Discussion AI',
          sourceRef: chatId ? `AI Chat #${chatId} (${aiRes.model})` : `AI Chat (${aiRes.model})`,
          verified: false,
          tags: ['chat-summary', targetCountry.toLowerCase()]
        }, false);
        const ref = await addDoc(collection(db, COL.research), payload);
        saved = { id: ref.id, ...payload };
      }

      res.json({
        summary: aiRes.text,
        country: targetCountry,
        model: aiRes.model,
        provider: aiRes.provider,
        tokensIn: aiRes.tokensIn,
        tokensOut: aiRes.tokensOut,
        cachedTokens: aiRes.cachedTokens,
        saved
      });
    } catch (e) {
      res.status(500).json({ error: e.message || 'Failed to summarize chat' });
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
