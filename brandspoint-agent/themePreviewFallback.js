// Offline fallback renderer for the Theme Controller live preview.
// Used when the VPS cannot fetch the public storefront (Cloudflare 403 etc.).
// Renders a lightweight Brand Lovers-styled page from Shopify Admin API data so
// the preview still shows real products, collections, images and theme settings.

import { normalizeHeaderSettings, messageText, normalizeSoldOut } from './themeHeaderSettings.js';

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const safeColor = (value, fallback) => {
  const text = String(value || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) ? text : fallback;
};

const imageUrl = (src, width = 700) => {
  const url = String(src || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) return url;
  if (/[?&]width=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + `width=${width}`;
};

const variantAvailable = (variant) => {
  if (!variant) return false;
  if (typeof variant.available === 'boolean') return variant.available;
  if (!variant.inventory_management) return true;
  if (variant.inventory_policy === 'continue') return true;
  const qty = Number(variant.inventory_quantity);
  return Number.isFinite(qty) ? qty > 0 : true;
};

const productAvailable = (product) => {
  if (typeof product?.available === 'boolean') return product.available;
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (!variants.length) return true;
  return variants.some(variantAvailable);
};

const money = (value, currency) => {
  if (value === undefined || value === null || value === '') return '';
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return `${currency} ${number.toLocaleString('en-US')}`;
};

const priceHtml = (product, currency) => {
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const variant = variants.find(variantAvailable) || variants[0] || {};
  const price = money(variant.price, currency);
  const priceNumber = Number(variant.price);
  const compareNumber = Number(variant.compare_at_price);
  const compare = Number.isFinite(compareNumber) && compareNumber > priceNumber
    ? money(variant.compare_at_price, currency)
    : '';
  return `${esc(price)}${compare ? ` <s>${esc(compare)}</s>` : ''}`;
};

const productCardHtml = (product, currency, soldOut) => {
  const title = esc(product?.title || 'Untitled product');
  const handle = String(product?.handle || '');
  const href = `/products/${encodeURIComponent(handle)}`;
  const src = product?.images?.[0]?.src || product?.image?.src || '';
  const image = src
    ? `<img src="${esc(imageUrl(src, 700))}" alt="${title}" loading="lazy" width="700" height="700">`
    : '<span class="bl-fast-product-placeholder" aria-hidden="true"></span>';
  const available = productAvailable(product);
  const badge = available ? '' : `<span class="bl-fast-soldout-badge">${esc(soldOut.text)}</span>`;
  return `<article class="bl-fast-product-card${available ? '' : ' is-soldout'}">
        <a class="bl-fast-product-media" href="${href}">${image}${badge}</a>
        <a class="bl-fast-product-info" href="${href}"><strong>${title}</strong><span>${priceHtml(product, currency)}</span></a>
      </article>`;
};

const stripRichText = (html) => String(html || '')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/\s+/g, ' ')
  .trim();

const barInner = (bar, badgeClass) => {
  const badge = String(bar.badge || '').trim();
  const text = messageText(bar.messages);
  if (!bar.enabled || (!badge && !text)) return '';
  const badgeHtml = badge ? `<span class="${badgeClass}">${esc(badge)}</span>` : '';
  const textHtml = text
    ? (bar.link ? `<a href="${esc(bar.link)}">${esc(text)}</a>` : `<span>${esc(text)}</span>`)
    : '';
  return badgeHtml + textHtml;
};

const barStyle = (bar) => `background:${bar.bg};color:${bar.color};min-height:${bar.height}px;padding:0 ${bar.paddingX}px;border-bottom:${bar.borderWidth}px solid ${bar.borderColor};border-radius:${bar.radius}px;font-family:${bar.fontFamily};font-size:${bar.fontSize}px;font-weight:${bar.fontWeight};letter-spacing:${bar.letterSpacing}px;text-transform:${bar.transform};text-align:${bar.align};`;

const helperScript = () => `<script>(function(){
  document.addEventListener('click',function(e){
    var a=e.target&&e.target.closest?e.target.closest('a'):null;
    if(!a)return;
    var href=a.getAttribute('href')||'';
    if(!href||href.charAt(0)==='#'||/^(javascript|mailto|tel):/i.test(href))return;
    try{var u=new URL(href,document.baseURI);e.preventDefault();window.open(u.href,'_blank','noopener');}catch(err){}
  },true);
  document.addEventListener('submit',function(e){e.preventDefault();},true);
  window.addEventListener('message',function(e){
    var d=e&&e.data;
    if(!d||d.type!=='bl-theme-preview-update'||!d.theme)return;
    var t=d.theme;
    var enabled=t.enabled!==false;
    var badge=t.announcementBadge!=null?String(t.announcementBadge):'';
    var text=t.announcementText!=null?String(t.announcementText):'';
    var link=t.announcementLink!=null?String(t.announcementLink):'';
    var ap=t.accentPrimary||'#EC4899';
    var ah=t.accentHover||'#DB2777';
    document.documentElement.style.setProperty('--bl-accent-primary',ap);
    document.documentElement.style.setProperty('--bl-accent-hover',ah);
    var sec=document.querySelector('.bl-fast-theme');
    if(sec){sec.style.setProperty('--bl-accent',ap);sec.style.setProperty('--bl-accent-hover',ah);}
    var applyBar=function(el,badgeSel){
      if(!el)return;
      if(!enabled||(!badge.trim()&&!text.trim())){el.style.display='none';return;}
      el.style.display='';
      var bEl=el.querySelector(badgeSel);
      if(badge.trim()){
        if(!bEl){bEl=document.createElement('span');bEl.className=badgeSel.replace('.','');el.prepend(bEl);}
        bEl.textContent=badge;bEl.style.display='';
      }else if(bEl){bEl.style.display='none';}
      var tEl=el.querySelector('a,span:not('+badgeSel+')');
      if(text.trim()){
        var wantTag=link.trim()?'A':'SPAN';
        if(!tEl||tEl.tagName!==wantTag){
          var nextEl=document.createElement(wantTag.toLowerCase());
          if(tEl)tEl.replaceWith(nextEl);else el.appendChild(nextEl);
          tEl=nextEl;
        }
        if(wantTag==='A')tEl.setAttribute('href',link);
        tEl.textContent=text;tEl.style.display='';
      }else if(tEl){tEl.style.display='none';}
    };
    applyBar(document.querySelector('.bl-fast-announcement-global'),'.bl-fast-badge');
    applyBar(document.querySelector('.bl-fast-announcement'),'.bl-fast-announcement-badge');
  });
})();</script>`;

const baseCss = (ap, ah) => `
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #374151; background: #fff; -webkit-font-smoothing: antialiased; }
a { color: inherit; text-decoration: none; }
img { max-width: 100%; display: block; }
:root { --bl-accent-primary: ${ap}; --bl-accent-hover: ${ah}; --bl-accent-soft: #FFF7FA; --bl-pink-100: #FCE7F3; --bl-pink-200: #FBCFE8; --bl-text-main: #1F2937; --bl-text-dark: #111827; }
.bl-fast-global-header { position: sticky; top: 0; z-index: 10030; background: #fff; }
.bl-fast-announcement-global { min-height: 44px; background: #FCE7F3; color: #831843; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 8px 16px; text-align: center; font-size: 13px; font-weight: 700; }
.bl-fast-announcement-global .bl-fast-badge { background: var(--bl-accent-hover); color: #fff; text-transform: uppercase; font-size: 11px; font-weight: 800; letter-spacing: .03em; border-radius: 999px; padding: 5px 10px; white-space: nowrap; }
.bl-fast-announcement-global a { color: #831843; font-weight: 700; }
.bl-fast-header-main { background: rgba(255,255,255,.98); border-bottom: 1px solid #FCE7F3; position: sticky; top: 0; z-index: 10031; }
.bl-fast-header-row { max-width: none; margin: 0 auto; height: 82px; padding: 0 clamp(12px,1.6vw,22px); display: flex; align-items: center; gap: 14px; }
.bl-fast-brand { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 0 0 auto; color: #111827; }
.bl-fast-brand-mark { width: 48px; height: 48px; border-radius: 12px; background: linear-gradient(135deg,#DB2777,#EC4899); color: #fff; display: grid; place-items: center; font-family: 'Playfair Display', serif; font-size: 26px; font-style: italic; font-weight: 700; flex: 0 0 auto; }
.bl-fast-brand-text { display: flex; flex-direction: column; line-height: 1; }
.bl-fast-brand-text strong { font-family: 'Playfair Display', serif; font-size: 22px; color: #111827; }
.bl-fast-brand-text strong span { color: #DB2777; }
.bl-fast-brand-text small { margin-top: 5px; color: #9CA3AF; font-size: 8px; letter-spacing: .16em; text-transform: uppercase; }
.bl-fast-search-wrap { position: relative; flex: 1 1 auto; min-width: 0; }
.bl-fast-search-form { position: relative; display: block; }
.bl-fast-search-input { width: 100%; height: 46px; border: 1px solid #FBCFE8; border-radius: 999px; background: #FFF7FA; padding: 0 18px; font: inherit; font-size: 14px; color: #1F2937; outline: none; }
.bl-fast-account, .bl-fast-bag { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 44px; padding: 0 14px; border-radius: 999px; font-size: 13px; font-weight: 700; white-space: nowrap; }
.bl-fast-account { color: #374151; }
.bl-fast-bag { background: #FCE7F3; color: #DB2777; }
.bl-fast-category-nav { background: #fff; border-bottom: 1px solid #FCE7F3; }
.bl-fast-category-nav-inner { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 30px; padding: 0 22px; height: 52px; }
.bl-fast-category-nav a { color: #4B5563; font-size: 14px; font-weight: 600; }
.bl-fast-category-nav a:hover { color: var(--bl-accent-hover); }
.bl-fast-category-nav a.hot { color: var(--bl-accent-primary); }
.bl-fast-wrap { max-width: 1320px; margin: 0 auto; padding: 22px clamp(14px,2.4vw,32px) 60px; }
.bl-fast-announcement { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 48px; padding: 0 16px; background: var(--bl-accent-primary); color: #fff; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .02em; }
.bl-fast-announcement .bl-fast-announcement-badge { background: #fff; color: var(--bl-accent-hover); border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 800; }
.bl-fast-announcement a { color: inherit; }
.bl-fast-promos { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 16px; margin: 26px 0 28px; }
.bl-fast-promo { position: relative; display: flex; flex-direction: column; gap: 8px; padding: 22px; border-radius: 18px; background: linear-gradient(135deg,#FFF7FA,#FCE7F3); border: 1px solid #FBCFE8; overflow: hidden; }
.bl-fast-promo h2 { margin: 0; font-family: 'Playfair Display', serif; font-size: 22px; color: #111827; }
.bl-fast-promo p { margin: 0; color: #6B7280; font-size: 13px; }
.bl-fast-promo img { order: -1; border-radius: 12px; max-height: 200px; object-fit: cover; }
.bl-fast-promo-badge { align-self: flex-start; background: var(--bl-accent-primary); color: #fff; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; border-radius: 999px; padding: 4px 10px; }
.bl-fast-promo > a { align-self: flex-start; display: inline-flex; align-items: center; height: 36px; padding: 0 16px; border-radius: 999px; background: #111827; color: #fff; font-size: 12px; font-weight: 700; }
.bl-fast-section { margin-bottom: 34px; }
.bl-fast-section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.bl-fast-section-head h2 { margin: 0; font-family: 'Playfair Display', serif; font-size: 26px; color: #111827; }
.bl-fast-section-head p { margin: 4px 0 0; color: #6B7280; font-size: 13px; }
.bl-section-link { font-size: 12px; font-weight: 700; color: var(--bl-accent-hover); white-space: nowrap; }
.bl-fast-categories { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px; }
.bl-fast-category { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 16px; border-radius: 16px; background: #fff; border: 1px solid #FBCFE8; min-height: 140px; justify-content: flex-end; overflow: hidden; }
.bl-fast-category img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .25; }
.bl-fast-category-placeholder { position: absolute; inset: 0; background: linear-gradient(135deg,#FFF7FA,#FCE7F3); }
.bl-fast-category strong, .bl-fast-category span { position: relative; z-index: 1; }
.bl-fast-category strong { color: #111827; font-size: 15px; }
.bl-fast-category span { color: #9CA3AF; font-size: 11px; }
.bl-fast-category-badge { align-self: flex-start; background: var(--bl-accent-primary); color: #fff; font-size: 9px; font-weight: 800; border-radius: 999px; padding: 3px 8px; text-transform: uppercase; }
.bl-fast-products, .bl-collection-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 16px; }
.bl-fast-product-card { display: flex; flex-direction: column; border: 1px solid #FBCFE8; border-radius: 16px; overflow: hidden; background: #fff; transition: box-shadow .2s ease, transform .2s ease; }
.bl-fast-product-card:hover { box-shadow: 0 12px 30px rgba(219,39,119,.12); transform: translateY(-2px); }
.bl-fast-product-media { position: relative; display: block; aspect-ratio: 1; background: #FFF7FA; }
.bl-fast-product-media img { width: 100%; height: 100%; object-fit: cover; }
.bl-fast-product-placeholder { display: block; width: 100%; height: 100%; background: linear-gradient(135deg,#FFF7FA,#FCE7F3); }
.bl-fast-product-info { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px 16px; }
.bl-fast-product-info strong { font-size: 13px; font-weight: 600; color: #111827; line-height: 1.35; }
.bl-fast-product-info span { font-size: 13px; font-weight: 800; color: var(--bl-accent-hover); }
.bl-fast-product-info s { color: #9CA3AF; font-weight: 500; margin-left: 6px; }
.bl-fast-soldout-badge { position: absolute; top: 10px; left: 10px; background: rgba(17,24,39,.78); color: #fff; font-size: 10px; font-weight: 800; text-transform: uppercase; border-radius: 999px; padding: 4px 9px; }
.bl-fast-product-card.is-soldout .bl-fast-product-media img { opacity: .55; filter: grayscale(.5); }
.bl-fast-trust { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 14px; margin-bottom: 34px; }
.bl-fast-trust > div { padding: 16px; border-radius: 14px; background: #FFF7FA; border: 1px solid #FCE7F3; }
.bl-fast-trust span { font-size: 20px; }
.bl-fast-trust strong { display: block; margin-top: 6px; font-size: 13px; color: #111827; }
.bl-fast-trust p { margin: 4px 0 0; font-size: 12px; color: #6B7280; }
.bl-fast-brands { display: flex; flex-wrap: wrap; gap: 10px; }
.bl-fast-brands a { padding: 10px 16px; border-radius: 999px; border: 1px solid #FBCFE8; background: #FFF7FA; font-size: 12px; font-weight: 700; color: #831843; }
.bl-collection-head { padding: 8px 0 20px; }
.bl-collection-head h1 { margin: 0; font-family: 'Playfair Display', serif; font-size: 30px; color: #111827; }
.bl-collection-head p { margin: 6px 0 0; color: #6B7280; font-size: 13px; }
.bl-collection-hero { position: relative; min-height: 230px; display: flex; align-items: flex-end; background: linear-gradient(120deg,#831843,#DB2777); color: #fff; overflow: hidden; }
.bl-collection-hero-image { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: .55; }
.bl-collection-hero-placeholder { position: absolute; inset: 0; background: radial-gradient(circle at 20% 20%, #F9A8D4, transparent 55%), linear-gradient(120deg,#831843,#DB2777); }
.bl-collection-hero-overlay { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(17,24,39,.05), rgba(17,24,39,.6)); }
.bl-collection-hero-content { position: relative; z-index: 1; width: 100%; max-width: 1320px; margin: 0 auto; padding: 26px clamp(14px,2.4vw,32px); }
.bl-collection-breadcrumb { display: flex; align-items: center; gap: 8px; font-size: 12px; opacity: .85; margin-bottom: 8px; }
.bl-collection-hero-content h1 { margin: 0; font-family: 'Playfair Display', serif; font-size: clamp(26px,4vw,40px); }
.bl-collection-intro { margin: 8px 0 0; max-width: 680px; font-size: 13px; opacity: .9; }
.bl-collection-count { display: inline-block; margin-top: 10px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,.18); border-radius: 999px; padding: 4px 10px; }
.bl-collection-empty { text-align: center; padding: 60px 16px; color: #6B7280; }
.bl-collection-empty h2 { margin: 0 0 6px; font-family: 'Playfair Display', serif; color: #111827; }
.bl-collection-empty p { margin: 0 0 14px; font-size: 13px; }
.bl-collection-empty a { display: inline-flex; height: 40px; align-items: center; padding: 0 18px; border-radius: 999px; background: #111827; color: #fff; font-size: 12px; font-weight: 700; }
.bl-product-breadcrumb { color: #6B7280; margin-bottom: 16px; }
.bl-product-detail { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, .95fr); gap: 32px; align-items: start; }
.bl-product-main-image { border-radius: 18px; overflow: hidden; background: #FFF7FA; border: 1px solid #FBCFE8; aspect-ratio: 1; }
.bl-product-main-image img { width: 100%; height: 100%; object-fit: cover; }
.bl-product-thumbs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 10px; }
.bl-product-thumbs img { width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 10px; border: 1px solid #FBCFE8; }
.bl-product-vendor { font-size: 11px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: var(--bl-accent-hover); }
.bl-product-info h1 { margin: 6px 0 10px; font-family: 'Playfair Display', serif; font-size: clamp(24px,3vw,34px); color: #111827; }
.bl-product-price { font-size: 22px; font-weight: 800; color: var(--bl-accent-hover); }
.bl-product-price s { font-size: 14px; color: #9CA3AF; font-weight: 500; margin-left: 8px; }
.bl-product-stock { display: inline-block; margin: 12px 0; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: #047857; background: #ECFDF5; border-radius: 999px; padding: 5px 10px; }
.bl-product-stock.is-soldout { color: #6B7280; background: #F3F4F6; }
.bl-product-variants { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 16px; }
.bl-product-variant { display: inline-flex; align-items: center; height: 34px; padding: 0 12px; border-radius: 999px; border: 1px solid #FBCFE8; background: #FFF7FA; font-size: 12px; font-weight: 600; color: #374151; }
.bl-product-variant.is-soldout { opacity: .5; text-decoration: line-through; }
.bl-product-buy { display: inline-flex; align-items: center; justify-content: center; height: 48px; padding: 0 26px; border-radius: 999px; background: var(--bl-accent-primary); color: #fff; font-size: 14px; font-weight: 800; }
.bl-product-description { margin-top: 22px; border-top: 1px solid #FCE7F3; padding-top: 16px; }
.bl-product-description h2 { margin: 0 0 8px; font-size: 14px; color: #111827; }
.bl-product-description p { margin: 0; font-size: 13px; line-height: 1.7; color: #6B7280; }
.bl-page-content { max-width: 780px; font-size: 14px; line-height: 1.8; color: #6B7280; }
.bl-fast-footer { background: #111827; color: #fff; margin-top: 40px; }
.bl-fast-footer-inner { max-width: 1320px; margin: 0 auto; padding: 28px clamp(14px,2.4vw,32px); display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; align-items: center; }
.bl-fast-footer strong { font-family: 'Playfair Display', serif; font-size: 20px; }
.bl-fast-footer p { margin: 4px 0 0; color: #9CA3AF; font-size: 12px; }
.bl-fast-footer-links { display: flex; flex-wrap: wrap; gap: 16px; font-size: 12px; font-weight: 600; color: #E5E7EB; }
.bl-fallback-note { position: fixed; right: 12px; bottom: 12px; z-index: 10040; background: rgba(17,24,39,.86); color: #fff; font-size: 10px; font-weight: 600; border-radius: 999px; padding: 6px 12px; pointer-events: none; }
@media (max-width: 820px) {
  .bl-fast-header-row { flex-wrap: wrap; height: auto; padding: 10px 12px; }
  .bl-fast-search-wrap { order: 3; flex-basis: 100%; }
  .bl-fast-category-nav-inner { height: auto; flex-wrap: nowrap; overflow-x: auto; justify-content: flex-start; padding: 8px 12px; }
  .bl-product-detail { grid-template-columns: 1fr; }
  .bl-collection-hero { min-height: 190px; }
}
`;

export async function buildAdminThemePreview({
  store,
  rawPath,
  shopifyAdmin,
  homepageLayout = {},
  publicDomain = '',
}) {
  const domain = String(publicDomain || (store && store.key) || 'brandloversofficialpk.com')
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
  const currency = (store && store.currency) || 'Rs';
  const theme = homepageLayout.theme || {};
  const hs = normalizeHeaderSettings(theme.headerSettings);
  const soldOut = normalizeSoldOut({
    text: theme.soldOutText,
    style: theme.soldOutStyle,
    dim: theme.soldOutDim,
    icon: theme.soldOutIcon,
    notify: theme.soldOutNotify,
    notifyText: theme.soldOutNotifyText,
    whatsapp: theme.soldOutWhatsapp,
  });
  const ap = safeColor(theme.accentPrimary, '#EC4899');
  const ah = safeColor(theme.accentHover, '#DB2777');

  let parsed;
  try {
    parsed = new URL(rawPath, 'https://preview.local');
  } catch {
    parsed = new URL('/', 'https://preview.local');
  }
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  const query = parsed.searchParams;

  const adminGet = async (pathName) => {
    try {
      return await shopifyAdmin(store, 'GET', pathName);
    } catch (error) {
      console.warn('[Theme Preview fallback] Admin API failed:', pathName, error.message);
      return {};
    }
  };

  const productFields = 'id,title,handle,body_html,vendor,product_type,tags,images,options,variants';
  let collectionsPromise = null;
  const getCollections = () => {
    if (!collectionsPromise) {
      collectionsPromise = Promise.all([
        adminGet('custom_collections.json?limit=250'),
        adminGet('smart_collections.json?limit=250'),
      ]).then(([customRes, smartRes]) => [
        ...(Array.isArray(customRes.custom_collections) ? customRes.custom_collections : []),
        ...(Array.isArray(smartRes.smart_collections) ? smartRes.smart_collections : []),
      ]);
    }
    return collectionsPromise;
  };

  const getCollectionProducts = async (handle, limit = 24) => {
    const cleanHandle = String(handle || '').replace(/[^a-z0-9_-]/gi, '');
    const isAll = !cleanHandle || cleanHandle === 'all';
    const match = isAll ? null : (await getCollections()).find((collection) => collection.handle === cleanHandle) || null;
    if (!isAll && !match) {
      return { collection: { title: cleanHandle, handle: cleanHandle }, products: [] };
    }
    const collectionQuery = match && match.id ? `&collection_id=${encodeURIComponent(match.id)}` : '';
    const res = await adminGet(`products.json?limit=${limit}&fields=${productFields}${collectionQuery}`);
    return {
      collection: match || { title: 'All products', handle: 'all' },
      products: Array.isArray(res.products) ? res.products : [],
    };
  };

  const findProduct = async (handle) => {
    const clean = String(handle || '').trim();
    if (!clean) return null;
    const res = await adminGet(`products.json?handle=${encodeURIComponent(clean)}&limit=1&fields=${productFields}`);
    const direct = Array.isArray(res.products) ? res.products[0] : null;
    if (direct && direct.handle === clean) return direct;
    const all = await adminGet(`products.json?limit=250&fields=${productFields}`);
    return (Array.isArray(all.products) ? all.products : []).find((product) => product.handle === clean) || null;
  };

  const searchProducts = async (q) => {
    const res = await adminGet(`products.json?limit=250&fields=${productFields}`);
    const list = Array.isArray(res.products) ? res.products : [];
    const needle = String(q || '').trim().toLowerCase();
    if (!needle) return { products: list.slice(0, 24), total: list.length };
    const matched = list.filter((product) => [product.title, product.handle, product.vendor, product.product_type, product.tags]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(needle));
    return { products: matched.slice(0, 24), total: matched.length };
  };

  const announcementInner = barInner(hs.announcement, 'bl-fast-badge');
  const announcementHtml = announcementInner
    ? `<div class="bl-fast-announcement-global" style="${barStyle(hs.announcement)}">${announcementInner}</div>`
    : '<div class="bl-fast-announcement-global" style="display:none"></div>';
  const promoInner = barInner(hs.promo, 'bl-fast-announcement-badge');
  const promoBarHtml = promoInner
    ? `<div class="bl-fast-announcement" style="${barStyle(hs.promo)}">${promoInner}</div>`
    : '<div class="bl-fast-announcement" style="display:none"></div>';
  const menuItems = (Array.isArray(hs.menu.items) && hs.menu.items.length ? hs.menu.items : normalizeHeaderSettings({}).menu.items).slice(0, 12);
  const menuHtml = menuItems
    .map((item) => `<a href="${esc(item.url)}"${/hot/i.test(item.label) ? ' class="hot"' : ''}>${esc(item.label)}</a>`)
    .join('');
  const headerHtml = `${announcementHtml}
<header class="bl-fast-header-main">
  <div class="bl-fast-header-row">
    <a class="bl-fast-brand" href="/">
      <span class="bl-fast-brand-mark">B</span>
      <span class="bl-fast-brand-text"><strong>Brand <span>Lovers</span></strong><small>Beauty · Skincare · Fragrance</small></span>
    </a>
    <div class="bl-fast-search-wrap">
      <form class="bl-fast-search-form" action="/search" method="get">
        <input class="bl-fast-search-input" type="search" name="q" value="${esc(query.get('q') || '')}" placeholder="${esc(hs.header.searchPlaceholder)}" aria-label="Search">
      </form>
    </div>
    <a class="bl-fast-account" href="/account">Account</a>
    <a class="bl-fast-bag" href="/cart">Bag</a>
  </div>
  <nav class="bl-fast-category-nav" aria-label="Collections"><div class="bl-fast-category-nav-inner">${menuHtml}</div></nav>
</header>`;

  const headerCss = `
.bl-fast-header-main { background: ${hs.header.bg}; border-bottom-color: ${hs.header.borderColor}; position: ${hs.header.sticky ? 'sticky' : 'relative'}; }
.bl-fast-header-row { height: ${hs.header.height}px; padding: 0 ${hs.header.paddingX}px; }
.bl-fast-search-input { background: ${hs.header.searchBg}; color: ${hs.header.searchText}; border-color: ${hs.header.searchBorder}; border-radius: ${hs.header.searchRadius}px; }
.bl-fast-search-input::placeholder { color: ${hs.header.searchText}; opacity: .6; }
.bl-fast-bag { background: ${hs.header.bagBg}; color: ${hs.header.bagColor}; border-radius: ${hs.header.bagRadius}px; }
${hs.header.showSearch ? '' : '.bl-fast-search-wrap { visibility: hidden; pointer-events: none; }'}
${hs.header.showAccount ? '' : '.bl-fast-account { display: none; }'}
${hs.header.showCart ? '' : '.bl-fast-bag { display: none; }'}
${hs.menu.show ? '' : '.bl-fast-category-nav { display: none; }'}
.bl-fast-category-nav { background: ${hs.menu.bg}; height: ${hs.menu.height}px; }
.bl-fast-category-nav-inner { gap: ${hs.menu.gap}px; justify-content: ${hs.menu.align}; }
.bl-fast-category-nav a { color: ${hs.menu.color}; font-size: ${hs.menu.fontSize}px; font-weight: ${hs.menu.fontWeight}; letter-spacing: ${hs.menu.letterSpacing}px; text-transform: ${hs.menu.transform}; }
.bl-fast-category-nav a:hover { color: ${hs.menu.hoverColor}; }
.bl-fast-category-nav a.hot { color: ${hs.menu.activeColor}; }
`;

  let pageTitle = 'Brand Lovers';
  let mainHtml = '';

  if (pathname === '/') {
    pageTitle = 'Home';
    const promos = (Array.isArray(homepageLayout.heroBanners) ? homepageLayout.heroBanners : [])
      .filter((hero) => hero && hero.active !== false);
    const promoHtml = promos.length ? `<div class="bl-fast-promos">${promos.slice(0, 4).map((hero) => {
      const img = String(hero.image || '').trim();
      return `<article class="bl-fast-promo">
        ${hero.badge ? `<span class="bl-fast-promo-badge">${esc(hero.badge)}</span>` : ''}
        ${hero.title ? `<h2>${esc(hero.title)}</h2>` : ''}
        ${hero.subtitle ? `<p>${esc(hero.subtitle)}</p>` : ''}
        ${img ? `<img src="${esc(imageUrl(img, 700))}" alt="${esc(hero.title || 'Promotion')}" loading="lazy">` : ''}
        ${hero.buttonLabel ? `<a href="${esc(hero.link || '/collections/all')}">${esc(hero.buttonLabel)}</a>` : ''}
      </article>`;
    }).join('')}</div>` : '';

    const allCollections = await getCollections();
    const categories = (Array.isArray(homepageLayout.categories) ? homepageLayout.categories : [])
      .filter((category) => category && category.active !== false && String(category.title || '').trim());
    const categoryHtml = categories.length ? `<div class="bl-fast-section">
      <div class="bl-fast-section-head"><div><h2>${esc(theme.categoryTitle || 'Shop by Category')}</h2><p>${esc(theme.categorySubtitle || 'Explore BrandLovers curated collections')}</p></div></div>
      <div class="bl-fast-categories">${categories.slice(0, 12).map((category) => {
        const handle = String(category.collection || '').trim();
        const link = handle ? `/collections/${encodeURIComponent(handle)}` : String(category.link || '/collections/all');
        const match = handle ? allCollections.find((collection) => collection.handle === handle) : null;
        const image = String(category.image || category.imageUrl || match?.image?.src || match?.featured_image?.src || '').trim();
        return `<a class="bl-fast-category" href="${esc(link)}">
          ${image ? `<img src="${esc(imageUrl(image, 500))}" alt="${esc(category.title)}" loading="lazy">` : '<span class="bl-fast-category-placeholder" aria-hidden="true"></span>'}
          ${category.badge ? `<span class="bl-fast-category-badge">${esc(category.badge)}</span>` : ''}
          <strong>${esc(category.title)}</strong><span>${esc(category.subtitle || 'Collection')}</span>
        </a>`;
      }).join('')}</div>
    </div>` : '';

    const featuredHandle = String(theme.bestSellersCollection || homepageLayout.featuredCollection?.collectionHandle || 'frontpage').trim() || 'frontpage';
    const featured = await getCollectionProducts(featuredHandle, 8);
    let featuredProducts = featured.products;
    if (!featuredProducts.length) {
      const res = await adminGet(`products.json?limit=8&fields=${productFields}`);
      featuredProducts = Array.isArray(res.products) ? res.products : [];
    }
    const featuredTitle = String(theme.bestSellersTitle || 'Best Sellers');
    const featuredHtml = featuredProducts.length ? `<div class="bl-fast-section">
      <div class="bl-fast-section-head"><div><h2>${esc(featuredTitle)}</h2><p>${esc(theme.bestSellersSubtitle || 'Top-rated favorites')}</p></div><a class="bl-section-link" href="/collections/${encodeURIComponent(featuredHandle)}">${esc(theme.bestSellersLinkLabel || 'View all')}</a></div>
      <div class="bl-fast-products">${featuredProducts.map((product) => productCardHtml(product, currency, soldOut)).join('')}</div>
    </div>` : '';

    const trustItems = homepageLayout.trustBadges?.enabled !== false && Array.isArray(homepageLayout.trustBadges?.items)
      ? homepageLayout.trustBadges.items.filter(Boolean)
      : [];
    const trustHtml = trustItems.length ? `<div class="bl-fast-trust">${trustItems.map((item) => `<div><span>${esc(item.icon || '✦')}</span><strong>${esc(item.title || '')}</strong><p>${esc(item.desc || '')}</p></div>`).join('')}</div>` : '';

    const brandNames = homepageLayout.brandsShowcase?.enabled !== false && Array.isArray(homepageLayout.brandsShowcase?.brands)
      ? homepageLayout.brandsShowcase.brands.filter(Boolean)
      : [];
    const brandsHtml = brandNames.length ? `<div class="bl-fast-section"><div class="bl-fast-section-head"><div><h2>${esc(homepageLayout.brandsShowcase?.title || 'Shop By Verified Brands')}</h2></div></div><div class="bl-fast-brands">${brandNames.map((brand) => `<a href="/search?q=${encodeURIComponent(String(brand))}">${esc(brand)}</a>`).join('')}</div></div>` : '';

    mainHtml = `${promoBarHtml}<div class="bl-fast-theme" style="--bl-accent: ${ap}; --bl-accent-hover: ${ah};"><div class="bl-fast-wrap">${promoHtml}${categoryHtml}${featuredHtml}${trustHtml}${brandsHtml}</div></div>`;
  } else if (pathname === '/collections' || pathname.startsWith('/collections/')) {
    const handle = pathname === '/collections' ? 'all' : decodeURIComponent(pathname.split('/')[2] || 'all');
    const { collection, products } = await getCollectionProducts(handle, 48);
    pageTitle = collection?.title || handle;
    const heroImage = collection?.image?.src || collection?.featured_image?.src || '';
    const description = stripRichText(collection?.body_html || collection?.description || '');
    const productCount = Number(collection?.products_count);
    const count = Number.isFinite(productCount) && productCount > 0 ? productCount : products.length;
    mainHtml = `<section class="bl-collection">
    <header class="bl-collection-hero">
      ${heroImage ? `<img class="bl-collection-hero-image" src="${esc(imageUrl(heroImage, 1800))}" alt="${esc(collection?.title || '')}" loading="eager">` : '<div class="bl-collection-hero-placeholder" aria-hidden="true"></div>'}
      <div class="bl-collection-hero-overlay"></div>
      <div class="bl-collection-hero-content">
        <nav class="bl-collection-breadcrumb" aria-label="Breadcrumb"><a href="/">Home</a><span>/</span><span>${esc(collection?.title || handle)}</span></nav>
        <h1>${esc(collection?.title || handle)}</h1>
        ${description ? `<p class="bl-collection-intro">${esc(description.slice(0, 220))}</p>` : ''}
        <span class="bl-collection-count">${count} product${count === 1 ? '' : 's'}</span>
      </div>
    </header>
    <div class="bl-fast-wrap">
      ${products.length
        ? `<div class="bl-collection-grid">${products.map((product) => productCardHtml(product, currency, soldOut)).join('')}</div>`
        : '<div class="bl-collection-empty"><h2>No products found</h2><p>This collection has no products or its handle was not found.</p><a href="/collections/all">Shop all products</a></div>'}
    </div>
  </section>`;
  } else if (pathname.startsWith('/products/')) {
    const handle = decodeURIComponent(pathname.split('/')[2] || '');
    const product = await findProduct(handle);
    if (!product) {
      pageTitle = 'Product not found';
      mainHtml = `<div class="bl-fast-wrap"><div class="bl-collection-empty"><h2>Product not found</h2><p>Could not find “${esc(handle)}”.</p><a href="/collections/all">Shop all products</a></div></div>`;
    } else {
      pageTitle = product.title || handle;
      const images = (Array.isArray(product.images) ? product.images : []).map((img) => img?.src).filter(Boolean);
      const variants = Array.isArray(product.variants) ? product.variants : [];
      const available = productAvailable(product);
      const description = stripRichText(product.body_html || '');
      const variantHtml = variants.length > 1 ? `<div class="bl-product-variants">${variants.slice(0, 24).map((variant) => `<span class="bl-product-variant${variantAvailable(variant) ? '' : ' is-soldout'}">${esc(variant.title || 'Option')} · ${esc(money(variant.price, currency))}</span>`).join('')}</div>` : '';
      mainHtml = `<div class="bl-fast-wrap">
      <nav class="bl-collection-breadcrumb bl-product-breadcrumb"><a href="/">Home</a><span>/</span><a href="/collections/all">All products</a><span>/</span><span>${esc(product.title || '')}</span></nav>
      <div class="bl-product-detail">
        <div class="bl-product-gallery">
          ${images.length ? `<div class="bl-product-main-image"><img src="${esc(imageUrl(images[0], 1200))}" alt="${esc(product.title || '')}"></div>` : '<div class="bl-product-main-image"><span class="bl-fast-product-placeholder" aria-hidden="true"></span></div>'}
          ${images.length > 1 ? `<div class="bl-product-thumbs">${images.slice(1, 5).map((src) => `<img src="${esc(imageUrl(src, 300))}" alt="${esc(product.title || '')}" loading="lazy">`).join('')}</div>` : ''}
        </div>
        <div class="bl-product-info">
          ${product.vendor ? `<span class="bl-product-vendor">${esc(product.vendor)}</span>` : ''}
          <h1>${esc(product.title || '')}</h1>
          <div class="bl-product-price">${priceHtml(product, currency)}</div>
          <div class="bl-product-stock${available ? '' : ' is-soldout'}">${available ? 'In stock' : esc(soldOut.text)}</div>
          ${variantHtml}
          <span class="bl-product-buy">${available ? 'Add to bag' : esc(soldOut.text)}</span>
          ${description ? `<div class="bl-product-description"><h2>Details</h2><p>${esc(description.slice(0, 1200))}</p></div>` : ''}
        </div>
      </div>
    </div>`;
    }
  } else if (pathname === '/search') {
    const q = String(query.get('q') || '').trim();
    const { products, total } = await searchProducts(q);
    pageTitle = q ? `Search: ${q}` : 'Search';
    mainHtml = `<div class="bl-fast-wrap">
    <div class="bl-collection-head"><h1>Search</h1><p>${q ? `Showing ${products.length} of ${total} result${total === 1 ? '' : 's'} for “${esc(q)}”` : 'All products'}</p></div>
    ${products.length ? `<div class="bl-collection-grid">${products.map((product) => productCardHtml(product, currency, soldOut)).join('')}</div>` : '<div class="bl-collection-empty"><h2>No results</h2><p>Try a different search term.</p></div>'}
  </div>`;
  } else if (pathname === '/cart') {
    pageTitle = 'Your bag';
    mainHtml = '<div class="bl-fast-wrap"><div class="bl-collection-empty"><h2>Your bag is empty</h2><p>The cart in this offline preview is not connected to the live store.</p><a href="/collections/all">Continue shopping</a></div></div>';
  } else if (pathname.startsWith('/pages/')) {
    const handle = decodeURIComponent(pathname.split('/')[2] || '');
    const res = await adminGet('pages.json?limit=250&fields=id,handle,title,body_html');
    const page = (Array.isArray(res.pages) ? res.pages : []).find((item) => item.handle === handle);
    pageTitle = page?.title || handle || 'Page';
    mainHtml = page
      ? `<div class="bl-fast-wrap"><div class="bl-collection-head"><h1>${esc(page.title || handle)}</h1></div><div class="bl-page-content"><p>${esc(stripRichText(page.body_html || '').slice(0, 3000))}</p></div></div>`
      : `<div class="bl-fast-wrap"><div class="bl-collection-empty"><h2>Page not found</h2><p>No page with handle “${esc(handle)}”.</p><a href="/">Back to home</a></div></div>`;
  } else {
    pageTitle = 'Preview';
    mainHtml = `<div class="bl-fast-wrap"><div class="bl-collection-empty"><h2>Page not available in offline preview</h2><p>${esc(pathname)} is not rendered by the Shopify Admin fallback.</p><a href="/">Back to home</a></div></div>`;
  }

  const footerHtml = `<footer class="bl-fast-footer">
  <div class="bl-fast-footer-inner">
    <div><strong>Brand Lovers</strong><p>Beauty · Skincare · Fragrance</p></div>
    <div class="bl-fast-footer-links">
      <a href="/collections/all">All products</a>
      <a href="/search">Search</a>
      <a href="/cart">Bag</a>
      <a href="https://${esc(domain)}/" target="_blank" rel="noreferrer">View live store</a>
    </div>
  </div>
</footer>`;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base href="https://${esc(domain)}/">
<title>${esc(pageTitle)} · Brand Lovers</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;1,600&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>${baseCss(ap, ah)}${headerCss}</style>
</head>
<body>
<div class="bl-fast-global-header">${headerHtml}</div>
${mainHtml}
${footerHtml}
<div class="bl-fallback-note" data-preview-fallback="1">Offline preview · Shopify Admin data</div>
${helperScript()}
</body>
</html>`;

  return { html, pageTitle };
}
