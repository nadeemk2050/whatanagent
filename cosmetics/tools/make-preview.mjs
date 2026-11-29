#!/usr/bin/env node
// ============================================================================
// COSMETICS - static preview generator
// ============================================================================
//   node cosmetics/tools/make-preview.mjs [csv] [--out=cosmetics/preview/index.html]
//
// Builds ONE self-contained HTML file from the product CSV: catalogue grid,
// filters, quick view, cart, and a WhatsApp order handoff. No server, no build
// step, no dependencies. This is a UX/DESIGN preview only - it does not save
// orders and it must never be deployed as the real store.
//
// Placeholder images are hot-linked from the source recorded in the CSV so the
// preview looks real. They are replaced before launch (see docs/IMAGE-POLICY.md).
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const csvPath = args.find((a) => !a.startsWith('--')) || 'cosmetics/db/items.batch-01.csv';
const outArg = args.find((a) => a.startsWith('--out='));
const outPath = outArg ? outArg.slice(6) : 'cosmetics/preview/index.html';

// The shop's WhatsApp number in international form, digits only. Empty = the
// button still builds the message but the link is disabled.
const WHATSAPP = '';

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
      continue;
    }
    if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
const head = rows.shift().map((h) => h.trim());
const at = (r, k) => String(r[head.indexOf(k)] ?? '').trim();

const items = rows.map((r, i) => ({
  id: at(r, 'sku') || 'row-' + i,
  slug: at(r, 'slug'),
  brand: at(r, 'brand'),
  title: at(r, 'title'),
  type: at(r, 'product_type'),
  shade: at(r, 'shade'),
  size: at(r, 'size'),
  price: at(r, 'price') ? Number(at(r, 'price')) : null,
  compare: at(r, 'compare_at') ? Number(at(r, 'compare_at')) : null,
  stock: at(r, 'stock_status') || 'in_stock',
  qty: at(r, 'stock_qty') ? Number(at(r, 'stock_qty')) : null,
  category: at(r, 'category'),
  concerns: at(r, 'concerns').split('|').map((x) => x.trim()).filter(Boolean),
  skins: at(r, 'skin_types').split('|').map((x) => x.trim()).filter(Boolean),
  image: at(r, 'image_source_url'),
  imageKind: at(r, 'image_kind') || 'none'
}));

const categories = [...new Set(items.map((i) => i.category).filter(Boolean))];
const money = (n) => (n == null ? '' : 'Rs ' + n.toLocaleString('en-PK'));

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Store preview - cosmetics (not live)</title>
<style>
  :root {
    --ink:#1a1a1a; --muted:#6f6a66; --line:#e9e3de; --bg:#fbf8f5;
    --card:#ffffff; --accent:#8f3b57; --accent-2:#f3e6ea;
    --ok:#2f7d5a; --low:#a9741d; --out:#9a9a9a;
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink);
         font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif; }
  a { color:inherit; }
  .wrap { max-width:1120px; margin:0 auto; padding:0 16px 96px; }

  .banner { background:#2a2320; color:#f6ece7; font-size:12px; padding:8px 16px; text-align:center; }
  .banner b { color:#ffd9c9; }

  header.site { display:flex; align-items:center; gap:12px; padding:16px 0 12px; }
  .logo { width:34px; height:34px; border-radius:9px; background:var(--accent); color:#fff;
          display:grid; place-items:center; font-weight:700; letter-spacing:.5px; }
  .site h1 { font-size:17px; margin:0; font-weight:650; letter-spacing:-.2px; }
  .site .sub { color:var(--muted); font-size:12px; }
  .cartbtn { margin-left:auto; position:relative; border:1px solid var(--line); background:#fff;
             border-radius:999px; padding:9px 16px; font-weight:600; cursor:pointer; }
  .cartbtn .n { background:var(--accent); color:#fff; border-radius:999px; padding:1px 7px;
                font-size:11px; margin-left:6px; }

  .filters { display:flex; gap:8px; overflow-x:auto; padding:4px 0 14px; scrollbar-width:none; }
  .filters::-webkit-scrollbar { display:none; }
  .chip { border:1px solid var(--line); background:#fff; border-radius:999px; padding:7px 13px;
          font-size:13px; white-space:nowrap; cursor:pointer; }
  .chip[aria-pressed="true"] { background:var(--accent); border-color:var(--accent); color:#fff; }

  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(165px,1fr)); gap:14px; }
  @media (max-width:520px){ .grid { grid-template-columns:repeat(2,1fr); gap:10px; } }

  .card { background:var(--card); border:1px solid var(--line); border-radius:14px;
          overflow:hidden; display:flex; flex-direction:column; cursor:pointer; }
  .card:active { transform:scale(.995); }
  .thumb { aspect-ratio:1/1; background:linear-gradient(135deg,#f5eee9,#ece3dc); position:relative; }
  .thumb img { width:100%; height:100%; object-fit:cover; display:block; }
  .thumb .ph { position:absolute; inset:0; display:grid; place-items:center; color:#b9aca3;
               font-weight:700; font-size:22px; letter-spacing:1px; }
  .badge { position:absolute; top:8px; left:8px; background:rgba(26,26,26,.82); color:#fff;
           font-size:10px; padding:3px 7px; border-radius:6px; letter-spacing:.3px; }
  .badge.pending { background:rgba(180,120,30,.9); }
  .body { padding:10px 11px 12px; display:flex; flex-direction:column; gap:3px; flex:1; }
  .brand { font-size:11px; color:var(--muted); text-transform:uppercase; letter-spacing:.6px; }
  .name { font-size:13.5px; font-weight:600; line-height:1.35; }
  .meta { font-size:11.5px; color:var(--muted); }
  .row { display:flex; align-items:center; gap:8px; margin-top:auto; padding-top:8px; }
  .price { font-weight:700; font-size:14px; }
  .price small { font-weight:500; color:var(--muted); text-decoration:line-through; margin-left:5px; }
  .add { margin-left:auto; border:0; background:var(--accent-2); color:var(--accent);
         border-radius:9px; padding:7px 11px; font-weight:650; font-size:12.5px; cursor:pointer; }
  .add[disabled] { background:#f1efed; color:#a9a29c; cursor:not-allowed; }
  .stock { font-size:11px; font-weight:650; }
  .stock.in_stock { color:var(--ok); } .stock.low { color:var(--low); } .stock.out { color:var(--out); }

  /* quick view */
  .sheet { position:fixed; inset:0; background:rgba(20,16,14,.55); display:none;
           align-items:flex-end; justify-content:center; z-index:40; }
  .sheet.open { display:flex; }
  .sheet-inner { background:#fff; width:100%; max-width:560px; border-radius:18px 18px 0 0;
                 padding:16px; max-height:88vh; overflow:auto; }
  @media (min-width:620px){ .sheet { align-items:center; } .sheet-inner { border-radius:18px; } }
  .sheet .big { aspect-ratio:1/1; border-radius:12px; overflow:hidden; background:#f3ece7; }
  .sheet .big img { width:100%; height:100%; object-fit:cover; }
  .sheet h2 { font-size:18px; margin:12px 0 2px; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0; }
  .tag { background:#f6f2ef; border:1px solid var(--line); border-radius:999px;
         padding:4px 9px; font-size:11.5px; color:#5d5650; }
  .close { float:right; border:0; background:#f4f0ed; border-radius:999px; width:32px; height:32px;
           font-size:16px; cursor:pointer; }

  /* cart drawer */
  .drawer { position:fixed; top:0; right:0; height:100%; width:min(420px,92vw); background:#fff;
            box-shadow:-18px 0 40px rgba(0,0,0,.14); transform:translateX(102%);
            transition:transform .25s ease; z-index:50; display:flex; flex-direction:column; }
  .drawer.open { transform:translateX(0); }
  .drawer header { padding:16px; border-bottom:1px solid var(--line); display:flex; align-items:center; }
  .drawer header h3 { margin:0; font-size:15px; }
  .drawer .items { flex:1; overflow:auto; padding:8px 16px; }
  .line { display:flex; gap:10px; padding:10px 0; border-bottom:1px solid var(--line); }
  .line img { width:52px; height:52px; border-radius:8px; object-fit:cover; background:#f3ece7; }
  .line .t { font-size:12.5px; font-weight:600; }
  .line .p { font-size:12px; color:var(--muted); }
  .qty { margin-left:auto; display:flex; align-items:center; gap:6px; }
  .qty button { width:26px; height:26px; border:1px solid var(--line); background:#fff;
                border-radius:7px; cursor:pointer; }
  .drawer footer { padding:14px 16px 18px; border-top:1px solid var(--line); }
  .total { display:flex; justify-content:space-between; font-weight:700; margin-bottom:10px; }
  .wa { display:block; text-align:center; background:#128c7e; color:#fff; text-decoration:none;
        padding:13px; border-radius:12px; font-weight:700; }
  .wa[aria-disabled="true"] { background:#cfd8d5; pointer-events:none; }
  .note { font-size:11.5px; color:var(--muted); margin-top:8px; }

  .empty { text-align:center; color:var(--muted); padding:30px 10px; font-size:13px; }
  footer.site { border-top:1px solid var(--line); margin-top:26px; padding:18px 0 0;
                color:var(--muted); font-size:12px; }
</style>
</head>
<body>
<div class="banner">
  <b>PREVIEW ONLY</b> — generated from <code>items.batch-01.csv</code> · images are placeholders ·
  prices are market references · this page does not save orders
</div>

<div class="wrap">
  <header class="site">
    <div class="logo">CS</div>
    <div>
      <h1>Your Cosmetics Store</h1>
      <div class="sub">${items.length} products · built from your stock list</div>
    </div>
    <button class="cartbtn" id="openCart">Cart <span class="n" id="cartCount">0</span></button>
  </header>

  <div class="filters" id="filters">
    <button class="chip" aria-pressed="true" data-cat="all">All</button>
    ${categories.map((c) => `<button class="chip" aria-pressed="false" data-cat="${c}">${c}</button>`).join('\n    ')}
  </div>

  <div class="grid" id="grid"></div>

  <footer class="site">
    ${items.filter((i) => i.price == null).length} products still need a price ·
    ${items.filter((i) => i.imageKind === 'placeholder').length} images are placeholders ·
    generated ${new Date().toISOString().slice(0, 10)}
  </footer>
</div>

<div class="sheet" id="sheet"><div class="sheet-inner" id="sheetBody"></div></div>

<aside class="drawer" id="drawer">
  <header>
    <h3>Your order</h3>
    <button class="close" id="closeCart" style="margin-left:auto">✕</button>
  </header>
  <div class="items" id="cartItems"><div class="empty">Cart is empty.</div></div>
  <footer>
    <div class="total"><span>Total</span><span id="cartTotal">Rs 0</span></div>
    <a class="wa" id="waBtn" href="#" aria-disabled="true">Send order on WhatsApp</a>
    <div class="note">This preview only opens WhatsApp with your basket text. The real store saves the
      order in the database first, then opens WhatsApp with the order ID.</div>
  </footer>
</aside>

<script>
const DATA = ${JSON.stringify(items)};
const WHATSAPP = ${JSON.stringify(WHATSAPP)};
const money = (n) => 'Rs ' + Number(n).toLocaleString('en-PK');

const cart = new Map();          // key: id+shade -> { item, qty }
let activeCat = 'all';

function initials(s) { return s.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }

function card(it) {
  const el = document.createElement('article');
  el.className = 'card';
  const canBuy = it.price != null && it.stock !== 'out';
  el.innerHTML = \`
    <div class="thumb">
      \${it.image ? \`<img src="\${it.image}" alt="\${it.title}" loading="lazy" onerror="this.style.display='none'">\` : \`<div class="ph">\${initials(it.brand || it.title)}</div>\`}
      \${it.imageKind === 'placeholder' ? '<span class="badge pending">placeholder image</span>' : ''}
    </div>
    <div class="body">
      <div class="brand">\${it.brand}</div>
      <div class="name">\${it.title}</div>
      <div class="meta">\${[it.shade, it.size].filter(Boolean).join(' · ')}</div>
      <div class="row">
        <div class="price">\${it.price != null ? money(it.price) : '<span style="font-weight:600;color:#a9741d;font-size:12.5px">Price pending</span>'}</div>
        <button class="add" \${canBuy ? '' : 'disabled'}>\${canBuy ? 'Add' : 'Unavailable'}</button>
      </div>
      <div class="stock \${it.stock}">\${it.stock === 'in_stock' ? 'In stock' : it.stock === 'low' ? 'Low stock' : 'Sold out'}\${it.qty ? ' · ' + it.qty : ''}</div>
    </div>\`;
  el.querySelector('.add').addEventListener('click', (e) => { e.stopPropagation(); add(it); });
  el.addEventListener('click', () => openSheet(it));
  return el;
}

function render() {
  const grid = document.getElementById('grid');
  grid.innerHTML = '';
  DATA.filter((i) => activeCat === 'all' || i.category === activeCat).forEach((i) => grid.appendChild(card(i)));
}

function openSheet(it) {
  const s = document.getElementById('sheet');
  document.getElementById('sheetBody').innerHTML = \`
    <button class="close" onclick="document.getElementById('sheet').classList.remove('open')">✕</button>
    <div class="big">\${it.image ? \`<img src="\${it.image}" alt="\${it.title}">\` : \`<div class="ph" style="display:grid;place-items:center;height:100%;color:#b9aca3;font-size:28px;font-weight:700">\${initials(it.brand)}</div>\`}</div>
    <div class="brand" style="margin-top:10px">\${it.brand}</div>
    <h2>\${it.title}</h2>
    <div class="meta">\${[it.shade, it.size].filter(Boolean).join(' · ')}</div>
    <div class="price" style="margin-top:8px">\${it.price != null ? money(it.price) : 'Price on request'}</div>
    <div class="tags">
      \${it.concerns.map((c) => \`<span class="tag">\${c}</span>\`).join('')}
      \${it.skins.filter((x) => x !== 'all').map((c) => \`<span class="tag">\${c} skin</span>\`).join('')}
    </div>
    <button class="add" style="width:100%;padding:13px;border-radius:12px;font-size:14px"
      \${it.price == null || it.stock === 'out' ? 'disabled' : ''} onclick="addFromSheet('\${it.id}')">
      \${it.price == null ? 'Price pending' : it.stock === 'out' ? 'Sold out' : 'Add to cart'}
    </button>\`;
  s.classList.add('open');
}
window.addFromSheet = (id) => {
  const it = DATA.find((x) => x.id === id);
  if (it) add(it);
  document.getElementById('sheet').classList.remove('open');
};

function add(it) {
  const key = it.id;
  const cur = cart.get(key) || { item: it, qty: 0 };
  cur.qty += 1;
  cart.set(key, cur);
  renderCart();
  document.getElementById('drawer').classList.add('open');
}
function renderCart() {
  const list = document.getElementById('cartItems');
  const entries = [...cart.values()];
  document.getElementById('cartCount').textContent = entries.reduce((n, e) => n + e.qty, 0);
  if (!entries.length) { list.innerHTML = '<div class="empty">Cart is empty.</div>'; }
  else {
    list.innerHTML = entries.map((e) => \`
      <div class="line">
        \${e.item.image ? \`<img src="\${e.item.image}" alt="">\` : '<img alt="">'}
        <div><div class="t">\${e.item.title}</div><div class="p">\${money(e.item.price)}</div></div>
        <div class="qty">
          <button data-k="\${e.item.id}" data-d="-1">−</button>
          <span>\${e.qty}</span>
          <button data-k="\${e.item.id}" data-d="1">+</button>
        </div>
      </div>\`).join('');
    list.querySelectorAll('button[data-k]').forEach((b) => b.addEventListener('click', () => {
      const e = cart.get(b.dataset.k);
      e.qty += Number(b.dataset.d);
      if (e.qty <= 0) cart.delete(b.dataset.k);
      renderCart();
    }));
  }
  const total = entries.reduce((s, e) => s + e.item.price * e.qty, 0);
  document.getElementById('cartTotal').textContent = money(total);
  const text = ['Assalam o Alaikum, I want to order:', ...entries.map((e) => \`• \${e.qty} x \${e.item.title}\${e.item.shade ? ' (' + e.item.shade + ')' : ''} — \${money(e.item.price * e.qty)}\`), 'Total: ' + money(total)].join('\\n');
  const btn = document.getElementById('waBtn');
  if (WHATSAPP) { btn.setAttribute('aria-disabled', entries.length ? 'false' : 'true'); btn.href = 'https://wa.me/' + WHATSAPP + '?text=' + encodeURIComponent(text); }
  else { btn.setAttribute('aria-disabled', 'true'); btn.title = 'Set WHATSAPP in tools/make-preview.mjs'; }
}

document.getElementById('filters').addEventListener('click', (e) => {
  const b = e.target.closest('.chip'); if (!b) return;
  activeCat = b.dataset.cat;
  document.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', String(c === b)));
  render();
});
document.getElementById('openCart').addEventListener('click', () => document.getElementById('drawer').classList.add('open'));
document.getElementById('closeCart').addEventListener('click', () => document.getElementById('drawer').classList.remove('open'));
document.getElementById('sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') e.currentTarget.classList.remove('open'); });

render(); renderCart();
</script>
</body>
</html>`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
console.log('preview written: ' + outPath);
console.log('products: ' + items.length + ' · categories: ' + categories.length +
  ' · price pending: ' + items.filter((i) => i.price == null).length +
  ' · placeholder images: ' + items.filter((i) => i.imageKind === 'placeholder').length);
console.log('open it with: start ' + outPath.replace(/\//g, '\\\\'));
