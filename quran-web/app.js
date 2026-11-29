// ============================================================================
// Quran Juzz - browser / PWA reader
// ============================================================================
// Renders the same 29 mushaf PDFs as the Android app with PDF.js. No build step,
// no framework, no server: everything below runs in the browser and installs as
// a PWA once visited.
//
// Reading rule: a mushaf is ALWAYS right-to-left, whatever the UI language is.
// Swipe right = next page (horizontal), swipe up = next page (vertical).
// ============================================================================
import * as pdfjsLib from './vendor/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------------------------------------------------------------- texts
const STR = {
  en: {
    continueReading: 'Continue reading', open: 'Open', settings: 'Menu', goTo: 'GO TO',
    bookmarks: 'Bookmarks', share: 'Share page', mode: 'Reading direction',
    horizontal: 'Right to left', vertical: 'Scroll up / down', fitWidth: 'Fit width',
    warmDim: 'Warm screen', hifz: 'Hifz mode (hide page)', language: 'App language',
    offline: 'Download for offline', offlineDone: 'Saved for offline', offlineProgress: 'Saving',
    juzz: 'Juzz', surah: 'Surah', ayah: 'Ayah', page: 'Page', go: 'Go',
    addNote: 'Note (optional)', save: 'Save', cancel: 'Cancel', delete: 'Delete',
    pageOf: (p, n) => 'Page ' + p + ' of ' + n, noBookmarks: 'No bookmarks yet.',
    tapToReveal: 'Tap to reveal', revealed: 'Revealed', missing: 'para 29 — file missing',
    close: 'Close', about: 'About', zoomHint: 'Pinch or double-tap to zoom',
    offlineReady: 'Ready offline', notDownloaded: 'Not downloaded', downloadAll: 'Download all',
    downloading: 'Downloading', of: 'of'
  },
  ur: {
    continueReading: 'جاری رکھیں', open: 'کھولیں', settings: 'مینو', goTo: 'جائیں',
    bookmarks: 'بُک مارکس', share: 'صفحہ شیئر کریں', mode: 'پڑھنے کی سمت',
    horizontal: 'دائیں سے بائیں', vertical: 'اوپر نیچے اسکرول', fitWidth: 'چوڑائی کے مطابق',
    warmDim: 'ہلکی روشنی', hifz: 'حفظ موڈ (صفحہ چھپائیں)', language: 'ایپ کی زبان',
    offline: 'آف لائن کے لیے محفوظ کریں', offlineDone: 'آف لائن محفوظ', offlineProgress: 'محفوظ ہو رہا ہے',
    juzz: 'پارہ', surah: 'سورت', ayah: 'آیت', page: 'صفحہ', go: 'جائیں',
    addNote: 'نوٹ (اختیاری)', save: 'محفوظ', cancel: 'منسوخ', delete: 'حذف',
    pageOf: (p, n) => 'صفحہ ' + p + ' / ' + n, noBookmarks: 'ابھی کوئی بُک مارک نہیں۔',
    tapToReveal: 'دکھانے کے لیے چھوئیں', revealed: 'دکھایا گیا', missing: 'پارہ 29 — فائل موجود نہیں',
    close: 'بند', about: 'تعارف', zoomHint: 'زوم کے لیے دو انگلیاں یا دو بار چھوئیں',
    offlineReady: 'آف لائن تیار', notDownloaded: 'ڈاؤن لوڈ نہیں', downloadAll: 'سب ڈاؤن لوڈ کریں',
    downloading: 'ڈاؤن لوڈ ہو رہا ہے', of: 'میں سے'
  }
};
const t = (key) => (STR[S.lang] || STR.en)[key] ?? STR.en[key];

// ---------------------------------------------------------------- storage
const store = {
  get(key, fallback) {
    try { const raw = localStorage.getItem('qw.' + key); return raw === null ? fallback : JSON.parse(raw); }
    catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem('qw.' + key, JSON.stringify(value)); } catch {} }
};

// ------------------------------------------------------------------ state
const S = {
  lang: store.get('lang', 'en'),
  g: 0,                       // global page index
  mode: store.get('mode', 'h'),
  fitWidth: store.get('fitWidth', false),
  dim: store.get('dim', 0),
  hifz: false,
  zoom: 1, panX: 0, panY: 0,
  busy: false,
  reveals: 0,
  surahs: [], ayahIdx: {}, segs: [], total: 0,
  doc: null, docJ: 0,
  renderToken: 0,
  opened: false
};

const J_AZ = {
  1: 'Al-Fatihah', 2: 'Al-Baqarah', 3: "Ali 'Imran", 4: 'An-Nisa', 5: "Al-Ma'idah",
  6: "Al-An'am", 7: "Al-A'raf", 8: 'Al-Anfal', 9: 'At-Tawbah', 10: 'Yunus',
  11: 'Hud', 12: 'Yusuf', 13: "Ar-Ra'd", 14: 'Ibrahim', 15: 'Al-Hijr', 16: 'An-Nahl',
  17: 'Al-Isra', 18: 'Al-Kahf', 19: 'Maryam', 20: 'Ta-Ha', 21: 'Al-Anbiya', 22: 'Al-Hajj',
  23: "Al-Mu'minun", 24: 'An-Nur', 25: 'Al-Furqan', 26: 'Ash-Shuara', 27: 'An-Naml',
  28: 'Al-Qasas', 29: 'Al-Ankabut', 30: 'Ar-Rum'
};

// --------------------------------------------------------------- helpers
function pad(n) { return String(n).padStart(2, '0'); }
function locate(global) {
  for (const seg of S.segs) {
    if (global >= seg.start && global < seg.start + seg.count) return { j: seg.j, p: global - seg.start };
  }
  const last = S.segs[S.segs.length - 1];
  return { j: last.j, p: last.count - 1 };
}
function globalOf(j, p) {
  const seg = S.segs.find((s) => s.j === j);
  return seg ? seg.start + Math.max(0, Math.min(p, seg.count - 1)) : 0;
}
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function setDir() {
  document.documentElement.dir = S.lang === 'ur' ? 'rtl' : 'ltr';
  document.documentElement.lang = S.lang === 'ur' ? 'ur' : 'en';
  $('#langBtn').textContent = S.lang === 'ur' ? 'اردو' : 'EN';
}

// ------------------------------------------------------------------- boot
async function boot() {
  setDir();
  const [surahs, ayah, counts] = await Promise.all([
    fetch('data/surahs.json').then((r) => r.json()),
    fetch('data/ayah-index.json').then((r) => r.json()).catch(() => ({ surahs: {} })),
    fetch('data/pagecounts.json').then((r) => r.json())
  ]);
  S.surahs = surahs;
  S.ayahIdx = ayah.surahs || {};

  let start = 0;
  for (const j of Object.keys(counts).map(Number).sort((a, b) => a - b)) {
    S.segs.push({ j, count: counts[j], start });
    start += counts[j];
  }
  S.total = start;

  renderShelf();
  renderContinue();
  updateOfflineFoot();
  wireEvents();
  setDir();

  const last = store.get('last', null);
  if (last && typeof last.g === 'number' && last.g < S.total) {
    $('#continueCard').classList.remove('hidden');
    S.g = last.g;
    const { j, p } = locate(last.g);
    $('#continueTitle').textContent = 'Juzz ' + j + ' · page ' + (p + 1);
  }

  registerSW();
}

// ------------------------------------------------------------------ shelf
function renderShelf() {
  const grid = $('#shelfGrid');
  grid.innerHTML = '';
  for (let j = 1; j <= 30; j++) {
    const seg = S.segs.find((s) => s.j === j);
    const tile = document.createElement('button');
    tile.className = 'juzzTile' + (seg ? '' : ' missing');
    tile.innerHTML = '<div class="num">' + j + '</div><div class="name">' + (seg ? (J_AZ[j] || '') : t('missing')) + '</div>';
    tile.disabled = !seg;
    tile.onclick = () => openReader(seg ? seg.start : 0);
    grid.appendChild(tile);
  }
  $('#footPages').textContent = S.total + ' pages · 29 juzz';
}

function renderContinue() {
  const last = store.get('last', null);
  $('#continueCard').classList.toggle('hidden', !last);
  if (last) {
    const { j, p } = locate(last.g);
    $('#continueKicker').textContent = t('continueReading');
    $('#continueTitle').textContent = 'Juzz ' + j + ' · page ' + (p + 1);
  }
  $('#continueBtn').textContent = t('open');
}

// ----------------------------------------------------------------- reader
function openReader(global) {
  S.g = Math.max(0, Math.min(global, S.total - 1));
  $('#shelf').classList.add('hidden');
  $('#reader').classList.remove('hidden');
  S.opened = true;
  updateChrome();
  renderPage();
  requestWakeLock();
}

function closeReader() {
  $('#reader').classList.add('hidden');
  $('#shelf').classList.remove('hidden');
  S.opened = false;
  releaseWakeLock();
  renderContinue();
  updateOfflineFoot();
  if (S.doc) { S.doc.destroy().catch(() => {}); S.doc = null; S.docJ = 0; }
}

function updateChrome() {
  const { j, p } = locate(S.g);
  const seg = S.segs.find((s) => s.j === j);
  $('#juzzTitle').textContent = 'Juzz ' + j + ' · ' + (J_AZ[j] || '');
  $('#pageLabel').textContent = t('pageOf')(p + 1, seg ? seg.count : 0);
  $('#slider').max = String(S.total);
  $('#slider').value = String(S.g + 1);
  const bm = isBookmarked(j, p);
  $('#bmBtn').classList.toggle('on', bm);
  $('#bmBtn').textContent = bm ? '★' : '☆';
  $('#dimLayer').style.opacity = String(S.dim / 100 * 0.55);
  $('#stage').classList.toggle('fitwidth', S.fitWidth);
  saveLast();
}

function saveLast() { store.set('last', { g: S.g }); }

async function getDoc(j) {
  if (S.doc && S.docJ === j) return S.doc;
  if (S.doc) { try { await S.doc.destroy(); } catch {} S.doc = null; }
  const url = 'pdf/juzz-' + pad(j) + '.pdf';
  S.doc = await pdfjsLib.getDocument({ url }).promise;
  S.docJ = j;
  return S.doc;
}

async function renderPage() {
  const token = ++S.renderToken;
  const { j, p } = locate(S.g);
  showSpinner(true);
  hideError();
  try {
    const doc = await getDoc(j);
    if (token !== S.renderToken) return;
    const page = await doc.getPage(p + 1);
    if (token !== S.renderToken) return;

    const stage = $('#stage');
    const canvas = $('#page');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const availW = Math.max(200, stage.clientWidth - 8);
    const availH = Math.max(200, stage.clientHeight - 8);
    const base = page.getViewport({ scale: 1 });
    const scale = S.fitWidth
      ? availW / base.width
      : Math.min(availW / base.width, availH / base.height);
    const vp = page.getViewport({ scale: scale * dpr });

    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    canvas.style.width = Math.floor(vp.width / dpr) + 'px';
    canvas.style.height = Math.floor(vp.height / dpr) + 'px';

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.save();
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    if (token !== S.renderToken) return;

    resetZoom(false);
    updateChrome();
  } catch (err) {
    console.error(err);
    showError('Could not open ' + (S.docJ ? 'Juzz ' + S.docJ : 'the page') + '. Check the connection and try again.');
  } finally {
    showSpinner(false);
  }
}

function showSpinner(on) { $('#spinner').classList.toggle('hidden', !on); }
function showError(msg) { $('#errorText').textContent = msg; $('#errorLayer').classList.remove('hidden'); }
function hideError() { $('#errorLayer').classList.add('hidden'); }

async function turn(dir) {
  const next = S.g + dir;
  if (next < 0 || next >= S.total || S.busy) return;
  S.busy = true;
  S.g = next;
  await renderPage();
  animateIn(dir);
  S.busy = false;
}

function animateIn(dir) {
  const wrap = $('#pageWrap');
  const vertical = S.mode === 'v';
  const from = (vertical ? -1 : 1) * dir * 48; // right-to-left feel
  wrap.animate(
    [
      { transform: 'translate(' + (vertical ? 0 : from) + 'px,' + (vertical ? from : 0) + 'px)', opacity: 0.55 },
      { transform: 'translate(0,0)', opacity: 1 }
    ],
    { duration: 190, easing: 'ease-out' }
  );
}

// ---------------------------------------------------------------- gestures
let ptrs = new Map();
let start = null;
let pinch = null;
let lastTapAt = 0;
let panning = false;

function wireGestures() {
  const stage = $('#stage');

  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    stage.setPointerCapture?.(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: S.zoom, panX: S.panX, panY: S.panY };
      start = null;
      panning = false;
      return;
    }

    start = { x: e.clientX, y: e.clientY, zoom: S.zoom, panX: S.panX, panY: S.panY, moved: false };
    panning = S.zoom > 1.01;
  });

  stage.addEventListener('pointermove', (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinch && ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const next = Math.max(1, Math.min(4, pinch.zoom * (dist / pinch.dist)));
      S.zoom = next;
      applyTransform();
      return;
    }

    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) start.moved = true;

    if (panning) {
      S.panX = start.panX + dx;
      S.panY = start.panY + dy;
      applyTransform();
    }
  });

  const end = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);

    if (pinch && ptrs.size < 2) {
      if (S.zoom <= 1.05) resetZoom();
      pinch = null;
      start = null;
      return;
    }
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const moved = start.moved;
    const wasPanning = panning;
    start = null;
    panning = false;

    if (wasPanning || S.zoom > 1.01) { clampPan(); return; }

    // double tap = zoom toggle
    const now = Date.now();
    if (!moved && now - lastTapAt < 300) {
      lastTapAt = 0;
      if (S.zoom > 1.01) resetZoom(); else { S.zoom = 2.2; applyTransform(); }
      return;
    }
    if (!moved) { lastTapAt = now; return; }

    const vertical = S.mode === 'v';
    const primary = vertical ? dy : dx;
    const secondary = vertical ? dx : dy;
    if (Math.abs(primary) < 48 || Math.abs(primary) < Math.abs(secondary)) return;

    // RTL mushaf: swipe right (horizontal) or up (vertical) = next page
    // horizontal: swipe right = next (mushaf RTL). vertical: swipe up = next.
    const dir = vertical ? (primary < 0 ? 1 : -1) : (primary > 0 ? 1 : -1);
    turn(dir);
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('pointerleave', end);
}

function applyTransform() {
  const wrap = $('#pageWrap');
  wrap.style.transform = 'translate(' + S.panX + 'px,' + S.panY + 'px) scale(' + S.zoom + ')';
}
function resetZoom(render = true) {
  S.zoom = 1; S.panX = 0; S.panY = 0;
  applyTransform();
}
function clampPan() {
  if (S.zoom <= 1.01) { resetZoom(); return; }
  const stage = $('#stage');
  const canvas = $('#page');
  const maxX = Math.max(0, (canvas.clientWidth * S.zoom - stage.clientWidth) / 2);
  const maxY = Math.max(0, (canvas.clientHeight * S.zoom - stage.clientHeight) / 2);
  S.panX = Math.max(-maxX, Math.min(maxX, S.panX));
  S.panY = Math.max(-maxY, Math.min(maxY, S.panY));
  applyTransform();
}

// -------------------------------------------------------------- bookmarks
function bookmarks() { return store.get('bookmarks', []); }
function isBookmarked(j, p) { return bookmarks().some((b) => b.juzz === j && b.page === p); }

function toggleBookmark() {
  const { j, p } = locate(S.g);
  const list = bookmarks();
  const at = list.findIndex((b) => b.juzz === j && b.page === p);
  if (at >= 0) {
    list.splice(at, 1);
    store.set('bookmarks', list);
    toast('Bookmark removed');
  } else {
    const note = prompt(t('addNote')) || '';
    list.push({ juzz: j, page: p, note, color: 0, createdAt: Date.now() });
    if (list.length > 50) list.sort((a, b) => a.createdAt - b.createdAt).splice(0, list.length - 50);
    store.set('bookmarks', list);
    toast('Bookmarked');
  }
  updateChrome();
}

function openBookmarks() {
  const list = bookmarks().sort((a, b) => b.createdAt - a.createdAt);
  openModal(t('bookmarks'), list.length ? list.map((b) => {
    const item = document.createElement('div');
    item.className = 'rowItem';
    item.innerHTML = '<div><div class="t">Juzz ' + b.juzz + ' · page ' + (b.page + 1) + '</div>' +
      '<div class="s">' + (b.note ? escapeHtml(b.note) : new Date(b.createdAt).toLocaleDateString()) + '</div></div>' +
      '<button class="ghost">' + t('delete') + '</button>';
    item.querySelector('button').onclick = () => {
      store.set('bookmarks', bookmarks().filter((x) => !(x.juzz === b.juzz && x.page === b.page)));
      closeModal();
      openBookmarks();
      updateChrome();
    };
    item.querySelector('.t').onclick = () => { closeModal(); jumpTo(globalOf(b.juzz, b.page)); };
    return item;
  }) : [Object.assign(document.createElement('p'), { textContent: t('noBookmarks') })]);
}

// ------------------------------------------------------------------ go-to
function jumpTo(global) {
  if (global == null || global < 0 || global >= S.total) { toast('Page out of range'); return; }
  S.g = global;
  resetZoom();
  renderPage();
}

function openGoTo() {
  const body = document.createElement('div');
  body.innerHTML = '<div class="tabs">' +
    '<button data-tab="juzz" class="on">' + t('juzz') + '</button>' +
    '<button data-tab="surah">' + t('surah') + '</button>' +
    '<button data-tab="ayah">' + t('ayah') + '</button>' +
    '<button data-tab="page">' + t('page') + '</button></div><div id="goBody"></div>';
  openModal(t('goTo'), [body]);

  const paint = (tab) => {
    $$('.tabs button', body).forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const box = $('#goBody', body);
    box.innerHTML = '';

    if (tab === 'juzz') {
      const grid = document.createElement('div');
      grid.className = 'gridBtns';
      for (let j = 1; j <= 30; j++) {
        const seg = S.segs.find((s) => s.j === j);
        const b = document.createElement('button');
        b.textContent = String(j);
        b.disabled = !seg;
        b.onclick = () => { closeModal(); jumpTo(seg.start); };
        grid.appendChild(b);
      }
      box.appendChild(grid);
    }

    if (tab === 'surah') {
      const search = document.createElement('input');
      search.placeholder = 'Search…';
      search.className = 'field';
      const list = document.createElement('div');
      list.className = 'list';
      const paintList = () => {
        const q = search.value.trim().toLowerCase();
        list.innerHTML = '';
        S.surahs.filter((s) => !q || s.en.toLowerCase().includes(q) || s.ar.includes(q) || String(s.n) === q)
          .forEach((s) => {
            const row = document.createElement('div');
            row.className = 'rowItem';
            row.innerHTML = '<div><div class="t">' + s.n + '. ' + s.en + '</div>' +
              '<div class="s">' + s.ar + ' · ' + s.ayahs + ' ayah' + (s.page == null ? ' · ' + t('missing') : '') + '</div></div>';
            if (s.page != null) {
              row.onclick = () => { closeModal(); jumpTo(globalOf(s.juzz, s.page)); };
              row.style.cursor = 'pointer';
            } else row.style.opacity = '.45';
            list.appendChild(row);
          });
      };
      search.oninput = paintList;
      paintList();
      box.append(search, list);
    }

    if (tab === 'ayah') {
      const sel = document.createElement('select');
      S.surahs.forEach((s) => sel.add(new Option(s.n + '. ' + s.en, String(s.n))));
      const num = document.createElement('input');
      num.type = 'number'; num.min = '1'; num.value = '1';
      const btn = document.createElement('button');
      btn.className = 'primary'; btn.textContent = t('go');
      const wrap = document.createElement('div');
      wrap.innerHTML = '<div class="field"><label>' + t('surah') + '</label></div>' +
        '<div class="field"><label>' + t('ayah') + '</label></div>';
      wrap.querySelectorAll('.field')[0].appendChild(sel);
      wrap.querySelectorAll('.field')[1].appendChild(num);
      btn.onclick = () => {
        const page = pageForAyah(Number(sel.value), Number(num.value));
        if (page == null) { toast('Not available for this surah'); return; }
        closeModal();
        jumpTo(page);
      };
      box.append(wrap, btn);
    }

    if (tab === 'page') {
      const num = document.createElement('input');
      num.type = 'number'; num.min = '1'; num.max = String(S.total); num.value = String(S.g + 1);
      const btn = document.createElement('button');
      btn.className = 'primary'; btn.textContent = t('go');
      const wrap = document.createElement('div');
      wrap.className = 'field';
      wrap.innerHTML = '<label>' + t('page') + ' (1–' + S.total + ')</label>';
      wrap.appendChild(num);
      btn.onclick = () => { closeModal(); jumpTo(Number(num.value) - 1); };
      box.append(wrap, btn);
    }
  };

  body.querySelector('.tabs').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) paint(b.dataset.tab);
  };
  paint('juzz');
}

function pageForAyah(surahN, ayahN) {
  const list = S.ayahIdx[String(surahN)];
  if (list && list[ayahN - 1]) {
    const pair = list[ayahN - 1];
    return globalOf(pair[0], pair[1]);
  }
  // estimate inside the surah span when the exact index has no row
  const s = S.surahs[surahN - 1];
  if (!s || s.page == null) return null;
  const from = globalOf(s.juzz, s.page);
  let to = null;
  for (let n = surahN; n < 114; n++) {
    const nxt = S.surahs[n];
    if (nxt && nxt.page != null) { to = globalOf(nxt.juzz, nxt.page); break; }
  }
  if (to == null) to = S.total - 1;
  const frac = s.ayahs > 1 ? (ayahN - 1) / (s.ayahs - 1) : 0;
  return Math.round(from + frac * (to - from));
}

// ---------------------------------------------------------------- share
async function sharePage() {
  try {
    const { j, p } = locate(S.g);
    const doc = await getDoc(j);
    const page = await doc.getPage(p + 1);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(3, 1600 / base.width) });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92));
    const file = new File([blob], 'quran-juzz-' + pad(j) + '-p' + (p + 1) + '.jpg', { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Quran Juzz ' + j, text: 'Juzz ' + j + ' · page ' + (p + 1) });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('Saved image');
    }
  } catch (e) {
    console.error(e);
    toast('Could not share this page');
  }
}

// --------------------------------------------------------------- settings
function openSettings() {
  const body = document.createElement('div');

  const row = (title, sub) => {
    const d = document.createElement('div');
    d.className = 'switchRow';
    d.innerHTML = '<div class="grow"><strong>' + title + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
    return d;
  };

  // reading direction
  const dirRow = row(t('mode'));
  const dirBtn = document.createElement('button');
  dirBtn.className = 'ghost';
  dirBtn.textContent = S.mode === 'v' ? t('vertical') : t('horizontal');
  dirBtn.onclick = () => {
    S.mode = S.mode === 'v' ? 'h' : 'v';
    store.set('mode', S.mode);
    dirBtn.textContent = S.mode === 'v' ? t('vertical') : t('horizontal');
    toast(S.mode === 'v' ? 'Scroll up / down' : 'Right to left');
  };
  dirRow.appendChild(dirBtn);

  // fit width
  const fitRow = row(t('fitWidth'));
  const fitBtn = document.createElement('button');
  fitBtn.className = 'ghost';
  fitBtn.textContent = S.fitWidth ? 'ON' : 'OFF';
  fitBtn.onclick = () => {
    S.fitWidth = !S.fitWidth;
    store.set('fitWidth', S.fitWidth);
    fitBtn.textContent = S.fitWidth ? 'ON' : 'OFF';
    resetZoom();
    renderPage();
  };
  fitRow.appendChild(fitBtn);

  // warm dim
  const dimRow = row(t('warmDim'));
  const dimInput = document.createElement('input');
  dimInput.type = 'range'; dimInput.min = '0'; dimInput.max = '60'; dimInput.value = String(S.dim);
  dimInput.style.maxWidth = '130px';
  dimInput.oninput = () => {
    S.dim = Number(dimInput.value);
    store.set('dim', S.dim);
    $('#dimLayer').style.opacity = String(S.dim / 100 * 0.55);
  };
  dimRow.appendChild(dimInput);

  // hifz
  const hifzRow = row(t('hifz'));
  const hifzBtn = document.createElement('button');
  hifzBtn.className = 'ghost';
  hifzBtn.textContent = S.hifz ? 'ON' : 'OFF';
  hifzBtn.onclick = () => {
    S.hifz = !S.hifz;
    hifzBtn.textContent = S.hifz ? 'ON' : 'OFF';
    $('#hifzLayer').classList.toggle('hidden', !S.hifz);
    if (S.hifz) { S.reveals = 0; $('#hifzCount').textContent = '0'; }
  };
  hifzRow.appendChild(hifzBtn);

  // language
  const langRow = row(t('language'));
  const langBtn = document.createElement('button');
  langBtn.className = 'ghost';
  langBtn.textContent = S.lang === 'ur' ? 'اردو' : 'English';
  langBtn.onclick = () => {
    S.lang = S.lang === 'ur' ? 'en' : 'ur';
    store.set('lang', S.lang);
    setDir();
    closeModal();
    renderShelf();
    renderContinue();
    updateChrome();
  };
  langRow.appendChild(langBtn);

  // offline
  const offRow = row(t('offline'), '...');
  const offSub = offRow.querySelector('small');
  const offBtn = document.createElement('button');
  offBtn.className = 'ghost';
  offBtn.textContent = t('downloadAll');
  offBtn.onclick = async () => { await downloadAll(offBtn); paintOfflineSub(offSub); };
  offRow.appendChild(offBtn);
  paintOfflineSub(offSub);

  // share
  const shareRow = row(t('share'));
  const shareBtn = document.createElement('button');
  shareBtn.className = 'ghost';
  shareBtn.textContent = '↗';
  shareBtn.onclick = () => { closeModal(); sharePage(); };
  shareRow.appendChild(shareBtn);

  // bookmarks
  const bmRow = row(t('bookmarks'));
  const bmBtn = document.createElement('button');
  bmBtn.className = 'ghost';
  bmBtn.textContent = String(bookmarks().length);
  bmBtn.onclick = () => { closeModal(); openBookmarks(); };
  bmRow.appendChild(bmBtn);

  body.append(dirRow, fitRow, dimRow, hifzRow, langRow, offRow, shareRow, bmRow);
  openModal(t('settings'), [body]);
}

async function downloadAll(btn) {
  if (!('caches' in window)) { toast('Offline cache not supported'); return; }
  const total = S.segs.length;
  let done = 0;
  btn.disabled = true;
  for (const seg of S.segs) {
    try {
      await fetch('pdf/juzz-' + pad(seg.j) + '.pdf', { cache: 'force-cache' });
    } catch {}
    done++;
    btn.textContent = t('downloading') + ' ' + done + ' ' + t('of') + ' ' + total;
  }
  btn.textContent = t('offlineDone');
  updateOfflineFoot();
}

async function paintOfflineSub(el) {
  if (!el) return;
  if (!('caches' in window)) { el.textContent = 'offline cache unsupported'; return; }
  try {
    const cache = await caches.open('qw-pdf-v1');
    const keys = await cache.keys();
    el.textContent = keys.length >= S.segs.length
      ? t('offlineReady') + ' - ' + keys.length + '/' + S.segs.length
      : keys.length + '/' + S.segs.length + ' ' + t('offlineDone').toLowerCase();
  } catch { el.textContent = ''; }
}

async function updateOfflineFoot() {
  const el = $('#footOffline');
  if (!('caches' in window)) { el.textContent = ''; return; }
  try {
    const cache = await caches.open('qw-pdf-v1');
    const keys = await cache.keys();
    el.textContent = keys.length >= S.segs.length
      ? t('offlineReady') + ' · ' + keys.length + '/' + S.segs.length
      : keys.length + '/' + S.segs.length + ' ' + t('offlineDone').toLowerCase();
  } catch { el.textContent = ''; }
}

// ----------------------------------------------------------------- modal
function openModal(title, nodes) {
  $('#modalTitle').textContent = title;
  const body = $('#modalBody');
  body.innerHTML = '';
  nodes.forEach((n) => body.appendChild(n));
  $('#modal').classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); }

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ------------------------------------------------------------ wake lock
let wakeLock = null;
async function requestWakeLock() {
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
function releaseWakeLock() { try { wakeLock && wakeLock.release(); } catch {} wakeLock = null; }

// ---------------------------------------------------------------- events
function wireEvents() {
  $('#closeBtn').onclick = closeReader;
  $('#prevBtn').onclick = () => turn(-1);
  $('#nextBtn').onclick = () => turn(1);
  $('#gotoBtn').onclick = openGoTo;
  $('#bmBtn').onclick = toggleBookmark;
  $('#readerMenuBtn').onclick = openSettings;
  $('#menuBtn').onclick = openSettings;
  $('#shareBtn') && ($('#shareBtn').onclick = sharePage);
  $('#modalClose').onclick = closeModal;
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  $('#retryBtn').onclick = () => renderPage();
  $('#continueBtn').onclick = () => openReader(S.g);

  $('#langBtn').onclick = () => {
    S.lang = S.lang === 'ur' ? 'en' : 'ur';
    store.set('lang', S.lang);
    setDir();
    renderShelf();
    renderContinue();
    if (S.opened) updateChrome();
  };

  $('#slider').oninput = (e) => {
    const g = Number(e.target.value) - 1;
    if (g !== S.g) { S.g = g; renderPage(); }
  };

  $('#hifzLayer').onclick = () => {
    S.reveals++;
    $('#hifzCount').textContent = String(S.reveals);
    $('#hifzLayer').classList.add('hidden');
    setTimeout(() => { if (S.hifz) $('#hifzLayer').classList.remove('hidden'); }, 5000);
  };

  window.addEventListener('keydown', (e) => {
    if (!S.opened) return;
    if (e.key === 'ArrowLeft') turn(1);
    if (e.key === 'ArrowRight') turn(-1);
    if (e.key === 'Escape') closeReader();
  });

  let rt = 0;
  window.addEventListener('resize', () => {
    if (!S.opened) return;
    clearTimeout(rt);
    rt = setTimeout(() => { resetZoom(false); renderPage(); }, 250);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && S.opened) requestWakeLock();
  });

  wireGestures();
}

// ------------------------------------------------------------------- PWA
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('#installBtn').classList.remove('hidden');
});
$('#installBtn').onclick = async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $('#installBtn').classList.add('hidden');
};

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {});
  }).catch(() => {});
}

boot().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML('afterbegin',
    '<div style="padding:16px;background:#a33f34;color:#fff">Could not start: ' + escapeHtml(e.message) + '</div>');
});
