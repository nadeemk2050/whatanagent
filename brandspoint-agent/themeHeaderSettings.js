// Settings for the storefront parts #4–#7 (announcement bar, header, menu,
// promo/marquee bar). Shared by the Theme Controller UI and the theme deploy so
// the editor and the live snippet can never drift apart.
export const TEXT_EFFECT_OPTIONS = [
  ['none', 'None (flat)'],
  ['shadow', 'Soft shadow (2D)'],
  ['2d', 'Hard offset (2D)'],
  ['emboss', 'Emboss (2D)'],
  ['3d', '3D raised'],
  ['glow', 'Neon glow'],
  ['outline', 'Outline'],
];
const TEXT_EFFECT_VALUES = TEXT_EFFECT_OPTIONS.map(([value]) => value);
const FONT_STYLE_VALUES = ['normal', 'italic'];

export const DEFAULT_HEADER_SETTINGS = {
  announcement: {
    enabled: true,
    badge: 'FLASH DEAL',
    messages: 'CASH ON DELIVERY IN KARACHI · RS 299 SHIPPING ALL OVER PAKISTAN',
    link: '/collections/all',
    marquee: 'none',
    speed: 20,
    height: 44,
    paddingX: 16,
    bg: '#FCE7F3',
    color: '#831843',
    badgeBg: '#DB2777',
    badgeColor: '#FFFFFF',
    borderColor: '#FBCFE8',
    borderWidth: 0,
    radius: 0,
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    fontStyle: 'normal',
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: 0,
    transform: 'none',
    align: 'center',
    textEffect: 'none',
    effectColor: '#DB2777',
    effectDepth: 2,
  },
  header: {
    bg: '#FFFFFF',
    color: '#111827',
    borderColor: '#FCE7F3',
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    fontStyle: 'normal',
    textEffect: 'none',
    effectColor: '#EC4899',
    effectDepth: 2,
    sticky: true,
    height: 78,
    paddingX: 24,
    logoHeight: 58,
    showSearch: true,
    showAccount: true,
    showCart: true,
    searchBg: '#FFF7FA',
    searchText: '#1F2937',
    searchPlaceholder: 'Search AXIS-Y, Anua, Glow Recipe, Medicube, lip tints...',
    searchBorder: '#FBCFE8',
    searchRadius: 999,
    bagBg: '#FCE7F3',
    bagColor: '#DB2777',
    bagRadius: 999,
  },
  menu: {
    show: true,
    items: [
      { label: 'Best Sellers', url: '/collections/best-selling-products' },
      { label: 'Glow Recipe', url: '/collections/glow-recipe' },
      { label: 'Hot Deals', url: '/collections/hot-deals' },
      { label: 'Makeup', url: '/collections/makeup' },
      { label: 'Skincare', url: '/collections/skincare' },
      { label: 'K-Beauty', url: '/collections/k-beauty' },
      { label: 'Haircare', url: '/collections/haircare' },
      { label: 'Body Care', url: '/collections/body-care' },
      { label: 'Fragrances', url: '/collections/fragrances' },
    ],
    align: 'center',
    bg: '#FFFFFF',
    color: '#4B5563',
    hoverColor: '#DB2777',
    activeColor: '#DB2777',
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    fontStyle: 'normal',
    fontSize: 14,
    fontWeight: 600,
    letterSpacing: 0,
    transform: 'none',
    gap: 30,
    height: 52,
    textEffect: 'none',
    effectColor: '#DB2777',
    effectDepth: 2,
  },
  promo: {
    enabled: true,
    badge: 'FLASH DEAL',
    messages: 'CASH ON DELIVERY IN KARACHI · RS 299 SHIPPING ALL OVER PAKISTAN',
    link: '/collections/all',
    marquee: 'none',
    speed: 20,
    height: 48,
    paddingX: 16,
    bg: '#EC4899',
    color: '#FFFFFF',
    badgeBg: '#FFFFFF',
    badgeColor: '#DB2777',
    borderColor: '#DB2777',
    borderWidth: 0,
    radius: 0,
    fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    fontStyle: 'normal',
    fontSize: 12,
    fontWeight: 700,
    letterSpacing: 0,
    transform: 'uppercase',
    align: 'center',
    textEffect: 'none',
    effectColor: '#FFFFFF',
    effectDepth: 2,
  },
};

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.round(Math.min(max, Math.max(min, number)) * 100) / 100;
};

const safeColor = (value, fallback) => {
  const text = String(value || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(text) ? text : fallback;
};

const safeBool = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return !['false', '0', 'off', 'no'].includes(String(value).trim().toLowerCase());
};

const safeEnum = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

const safeText = (value, fallback, max = 300) => {
  const text = String(value ?? '').trim();
  return (text || fallback).slice(0, max);
};

const safeMessages = (value, fallback) => {
  const text = String(value ?? '').replace(/\r\n/g, '\n').slice(0, 2000);
  return text.trim() ? text : fallback;
};

const safeUrl = (value, fallback) => {
  const text = String(value ?? '').trim();
  return /^(\/|https?:\/\/)/i.test(text) ? text.slice(0, 500) : fallback;
};

const safeFont = (value, fallback) => {
  const text = String(value || '').trim();
  return text && text.length <= 120 ? text : fallback;
};

const align = (value, fallback) => safeEnum(value, ['left', 'center', 'right'], fallback);
const transform = (value, fallback) => safeEnum(value, ['none', 'uppercase', 'lowercase', 'capitalize'], fallback);
const marquee = (value) => safeEnum(value, ['none', 'left', 'right'], 'none');
const weight = (value, fallback) => clampNumber(value, 300, 900, fallback);
const fontStyle = (value, fallback) => safeEnum(value, FONT_STYLE_VALUES, fallback);
const textEffect = (value, fallback) => safeEnum(value, TEXT_EFFECT_VALUES, fallback);
const effectDepth = (value, fallback) => clampNumber(value, 1, 6, fallback);

const normalizeItems = (value) => {
  const input = Array.isArray(value) ? value : DEFAULT_HEADER_SETTINGS.menu.items;
  return input
    .map((item) => ({
      label: String(item && item.label || '').replace(/\s+/g, ' ').trim().slice(0, 50),
      url: safeUrl(item && item.url, ''),
    }))
    .filter((item) => item.label && item.url)
    .slice(0, 12);
};

export function normalizeHeaderSettings(input) {
  const source = input && typeof input === 'object' ? input : {};
  const announcement = source.announcement && typeof source.announcement === 'object' ? source.announcement : {};
  const header = source.header && typeof source.header === 'object' ? source.header : {};
  const menu = source.menu && typeof source.menu === 'object' ? source.menu : {};
  const promo = source.promo && typeof source.promo === 'object' ? source.promo : {};
  const d = DEFAULT_HEADER_SETTINGS;

  return {
    announcement: {
      enabled: safeBool(announcement.enabled, d.announcement.enabled),
      badge: safeText(announcement.badge, d.announcement.badge, 40),
      messages: safeMessages(announcement.messages, d.announcement.messages),
      link: safeUrl(announcement.link, d.announcement.link),
      marquee: marquee(announcement.marquee),
      speed: clampNumber(announcement.speed, 5, 100, d.announcement.speed),
      height: clampNumber(announcement.height, 20, 120, d.announcement.height),
      paddingX: clampNumber(announcement.paddingX, 0, 80, d.announcement.paddingX),
      bg: safeColor(announcement.bg, d.announcement.bg),
      color: safeColor(announcement.color, d.announcement.color),
      badgeBg: safeColor(announcement.badgeBg, d.announcement.badgeBg),
      badgeColor: safeColor(announcement.badgeColor, d.announcement.badgeColor),
      borderColor: safeColor(announcement.borderColor, d.announcement.borderColor),
      borderWidth: clampNumber(announcement.borderWidth, 0, 10, d.announcement.borderWidth),
      radius: clampNumber(announcement.radius, 0, 60, d.announcement.radius),
      fontFamily: safeFont(announcement.fontFamily, d.announcement.fontFamily),
      fontStyle: fontStyle(announcement.fontStyle, d.announcement.fontStyle),
      fontSize: clampNumber(announcement.fontSize, 8, 32, d.announcement.fontSize),
      fontWeight: weight(announcement.fontWeight, d.announcement.fontWeight),
      letterSpacing: clampNumber(announcement.letterSpacing, -2, 10, d.announcement.letterSpacing),
      transform: transform(announcement.transform, d.announcement.transform),
      align: align(announcement.align, d.announcement.align),
      textEffect: textEffect(announcement.textEffect, d.announcement.textEffect),
      effectColor: safeColor(announcement.effectColor, d.announcement.effectColor),
      effectDepth: effectDepth(announcement.effectDepth, d.announcement.effectDepth),
    },
    header: {
      bg: safeColor(header.bg, d.header.bg),
      color: safeColor(header.color, d.header.color),
      borderColor: safeColor(header.borderColor, d.header.borderColor),
      fontFamily: safeFont(header.fontFamily, d.header.fontFamily),
      fontStyle: fontStyle(header.fontStyle, d.header.fontStyle),
      textEffect: textEffect(header.textEffect, d.header.textEffect),
      effectColor: safeColor(header.effectColor, d.header.effectColor),
      effectDepth: effectDepth(header.effectDepth, d.header.effectDepth),
      sticky: safeBool(header.sticky, d.header.sticky),
      height: clampNumber(header.height, 44, 160, d.header.height),
      paddingX: clampNumber(header.paddingX, 0, 80, d.header.paddingX),
      logoHeight: clampNumber(header.logoHeight, 20, 160, d.header.logoHeight),
      showSearch: safeBool(header.showSearch, d.header.showSearch),
      showAccount: safeBool(header.showAccount, d.header.showAccount),
      showCart: safeBool(header.showCart, d.header.showCart),
      searchBg: safeColor(header.searchBg, d.header.searchBg),
      searchText: safeColor(header.searchText, d.header.searchText),
      searchPlaceholder: safeText(header.searchPlaceholder, d.header.searchPlaceholder, 120),
      searchBorder: safeColor(header.searchBorder, d.header.searchBorder),
      searchRadius: clampNumber(header.searchRadius, 0, 999, d.header.searchRadius),
      bagBg: safeColor(header.bagBg, d.header.bagBg),
      bagColor: safeColor(header.bagColor, d.header.bagColor),
      bagRadius: clampNumber(header.bagRadius, 0, 999, d.header.bagRadius),
    },
    menu: {
      show: safeBool(menu.show, d.menu.show),
      items: normalizeItems(menu.items),
      align: align(menu.align, d.menu.align),
      bg: safeColor(menu.bg, d.menu.bg),
      color: safeColor(menu.color, d.menu.color),
      hoverColor: safeColor(menu.hoverColor, d.menu.hoverColor),
      activeColor: safeColor(menu.activeColor, d.menu.activeColor),
      fontFamily: safeFont(menu.fontFamily, d.menu.fontFamily),
      fontStyle: fontStyle(menu.fontStyle, d.menu.fontStyle),
      fontSize: clampNumber(menu.fontSize, 8, 28, d.menu.fontSize),
      fontWeight: weight(menu.fontWeight, d.menu.fontWeight),
      letterSpacing: clampNumber(menu.letterSpacing, -2, 10, d.menu.letterSpacing),
      transform: transform(menu.transform, d.menu.transform),
      gap: clampNumber(menu.gap, 0, 80, d.menu.gap),
      height: clampNumber(menu.height, 28, 100, d.menu.height),
      textEffect: textEffect(menu.textEffect, d.menu.textEffect),
      effectColor: safeColor(menu.effectColor, d.menu.effectColor),
      effectDepth: effectDepth(menu.effectDepth, d.menu.effectDepth),
    },
    promo: {
      enabled: safeBool(promo.enabled, d.promo.enabled),
      badge: safeText(promo.badge, d.promo.badge, 40),
      messages: safeMessages(promo.messages, d.promo.messages),
      link: safeUrl(promo.link, d.promo.link),
      marquee: marquee(promo.marquee),
      speed: clampNumber(promo.speed, 5, 100, d.promo.speed),
      height: clampNumber(promo.height, 20, 120, d.promo.height),
      paddingX: clampNumber(promo.paddingX, 0, 80, d.promo.paddingX),
      bg: safeColor(promo.bg, d.promo.bg),
      color: safeColor(promo.color, d.promo.color),
      badgeBg: safeColor(promo.badgeBg, d.promo.badgeBg),
      badgeColor: safeColor(promo.badgeColor, d.promo.badgeColor),
      borderColor: safeColor(promo.borderColor, d.promo.borderColor),
      borderWidth: clampNumber(promo.borderWidth, 0, 10, d.promo.borderWidth),
      radius: clampNumber(promo.radius, 0, 60, d.promo.radius),
      fontFamily: safeFont(promo.fontFamily, d.promo.fontFamily),
      fontStyle: fontStyle(promo.fontStyle, d.promo.fontStyle),
      fontSize: clampNumber(promo.fontSize, 8, 32, d.promo.fontSize),
      fontWeight: weight(promo.fontWeight, d.promo.fontWeight),
      letterSpacing: clampNumber(promo.letterSpacing, -2, 10, d.promo.letterSpacing),
      transform: transform(promo.transform, d.promo.transform),
      align: align(promo.align, d.promo.align),
      textEffect: textEffect(promo.textEffect, d.promo.textEffect),
      effectColor: safeColor(promo.effectColor, d.promo.effectColor),
      effectDepth: effectDepth(promo.effectDepth, d.promo.effectDepth),
    },
  };
}

/** One line of text from the messages textarea; multiple lines join with a dot. */
export function messageText(value) {
  const lines = Array.isArray(value) ? value : String(value || '').split(/\r?\n/);
  return lines.map((line) => String(line).trim()).filter(Boolean).join(' · ');
}

/** Inject the floating WhatsApp / Instagram contact settings into the header snippet. */
export function applySocialConfigToHeader(source, theme) {
  const t = theme && typeof theme === 'object' ? theme : {};
  const flag = (value, fallback) => (value === undefined || value === null || value === '' ? fallback : !['false', '0', 'off', 'no'].includes(String(value).trim().toLowerCase()));
  const enabled = flag(t.socialFloatEnabled, true);
  const waEnabled = flag(t.socialWhatsappEnabled, true);
  const wa = String(t.socialWhatsapp || '').replace(/[^0-9]/g, '').slice(0, 20);
  const waMsg = String(t.socialWhatsappMessage || '').trim().slice(0, 300);
  const igEnabled = flag(t.socialInstagramEnabled, true);
  const igRaw = String(t.socialInstagram || '').trim();
  let igUrl = '';
  if (igRaw) {
    if (/^https?:\/\//i.test(igRaw)) igUrl = igRaw;
    else {
      const handle = igRaw.replace(/^@+/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^\/+/, '');
      igUrl = handle ? `https://instagram.com/${handle}` : '';
    }
  }
  const esc = (value) => String(value ?? '').replace(/'/g, '&#39;');
  return source
    .replace(/\{%\s*assign\s+bl_social_enabled\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_enabled = ${enabled} %}`)
    .replace(/\{%\s*assign\s+bl_social_whatsapp_enabled\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_whatsapp_enabled = ${waEnabled} %}`)
    .replace(/\{%\s*assign\s+bl_social_whatsapp\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_whatsapp = '${esc(wa)}' %}`)
    .replace(/\{%\s*assign\s+bl_social_whatsapp_message\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_whatsapp_message = '${esc(waMsg)}' %}`)
    .replace(/\{%\s*assign\s+bl_social_instagram_enabled\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_instagram_enabled = ${igEnabled} %}`)
    .replace(/\{%\s*assign\s+bl_social_instagram_url\s*=\s*[\s\S]*?%\}/, `{% assign bl_social_instagram_url = '${esc(igUrl)}' %}`);
}

export const FONT_OPTIONS = [
  ['system-ui, -apple-system, Segoe UI, sans-serif', 'System'],
  ['Playfair Display, Georgia, serif', 'Playfair Display'],
  ['Poppins, system-ui, sans-serif', 'Poppins'],
  ['Inter, system-ui, sans-serif', 'Inter'],
  ['Georgia, serif', 'Georgia'],
  ['Arial, Helvetica, sans-serif', 'Arial'],
];

// Sold-out card presentation (homepage + collection cards). Stored on
// homepageLayout.theme as soldOut* keys and injected into the product card snippet.
export const DEFAULT_SOLD_OUT = {
  text: 'Sold out',
  style: 'gray',
  dim: false,
  icon: 'none',
  notify: false,
  notifyText: '🔔 Notify me',
  whatsapp: '',
};

const SOLD_OUT_STYLES = ['gray', 'pink', 'dark', 'outline'];
const SOLD_OUT_ICONS = ['none', 'bell', 'clock'];

export function normalizeSoldOut(input = {}) {
  const s = input && typeof input === 'object' ? input : {};
  const text = String(s.text ?? DEFAULT_SOLD_OUT.text).replace(/[<>]/g, '').trim().slice(0, 40) || DEFAULT_SOLD_OUT.text;
  const notifyText = String(s.notifyText ?? DEFAULT_SOLD_OUT.notifyText).replace(/[<>]/g, '').trim().slice(0, 40) || DEFAULT_SOLD_OUT.notifyText;
  return {
    text,
    style: SOLD_OUT_STYLES.includes(s.style) ? s.style : DEFAULT_SOLD_OUT.style,
    dim: Boolean(s.dim === true || s.dim === 'true' || s.dim === 1 || s.dim === '1'),
    icon: SOLD_OUT_ICONS.includes(s.icon) ? s.icon : DEFAULT_SOLD_OUT.icon,
    notify: Boolean(s.notify === true || s.notify === 'true' || s.notify === 1 || s.notify === '1'),
    notifyText,
    whatsapp: String(s.whatsapp || '').replace(/[^0-9]/g, '').slice(0, 15),
  };
}

const SOLD_OUT_START = '{% comment %} BL_SOLDOUT_CONFIG_START {% endcomment %}';
const SOLD_OUT_END = '{% comment %} BL_SOLDOUT_CONFIG_END {% endcomment %}';

/** Replace the sold-out config block at the top of the product card snippet. */
export function applySoldOutToProductCard(source, soldOut) {
  const s = normalizeSoldOut(soldOut);
  const safe = (value) => String(value ?? '').replace(/\\/g, '').replace(/'/g, '&#39;');
  const block = [
    SOLD_OUT_START,
    `{% assign bl_soldout_text = '${safe(s.text)}' %}`,
    `{% assign bl_soldout_style = '${s.style}' %}`,
    `{% assign bl_soldout_dim = ${s.dim ? 'true' : 'false'} %}`,
    `{% assign bl_soldout_icon = '${s.icon}' %}`,
    `{% assign bl_soldout_notify = ${s.notify ? 'true' : 'false'} %}`,
    `{% assign bl_soldout_notify_text = '${safe(s.notifyText)}' %}`,
    `{% assign bl_soldout_whatsapp = '${s.whatsapp}' %}`,
    SOLD_OUT_END,
  ].join('\n');
  const startIndex = source.indexOf(SOLD_OUT_START);
  const endIndex = startIndex >= 0 ? source.indexOf(SOLD_OUT_END, startIndex) : -1;
  if (startIndex < 0 || endIndex < 0) return source;
  return source.slice(0, startIndex) + block + source.slice(endIndex + SOLD_OUT_END.length);
}

// Product card / tile (#16) presentation: stored on homepageLayout.theme as card*
// keys and injected into snippets/bl-product-card.liquid. Applies to home grids and
// collection cards because both render the same snippet.
export const CARD_IMAGE_RATIOS = {
  square: '1 / 1',
  portrait: '4 / 5',
  tall: '3 / 4',
  landscape: '4 / 3',
};

export const DEFAULT_CARD = {
  showImage: true,
  showTitle: true,
  showPrice: true,
  showAddToCart: true,
  addToCartLabel: 'Add',
  imageRatio: 'square',
  radius: 14,
};

const CARD_RATIO_KEYS = Object.keys(CARD_IMAGE_RATIOS);

export function normalizeCardSettings(input = {}) {
  const s = input && typeof input === 'object' ? input : {};
  const truthy = (value, defaultValue = true) => {
    if (value === undefined || value === null || value === '') return defaultValue;
    return value === true || value === 'true' || value === 1 || value === '1' || value === 'on';
  };
  const radiusNumber = Number(s.radius);
  const radius = Number.isFinite(radiusNumber) ? Math.min(30, Math.max(0, Math.round(radiusNumber))) : DEFAULT_CARD.radius;
  const label = String(s.addToCartLabel ?? DEFAULT_CARD.addToCartLabel).replace(/[<>]/g, '').trim().slice(0, 30) || DEFAULT_CARD.addToCartLabel;
  return {
    showImage: truthy(s.showImage, true),
    showTitle: truthy(s.showTitle, true),
    showPrice: truthy(s.showPrice, true),
    showAddToCart: truthy(s.showAddToCart, true),
    addToCartLabel: label,
    imageRatio: CARD_RATIO_KEYS.includes(s.imageRatio) ? s.imageRatio : DEFAULT_CARD.imageRatio,
    radius,
  };
}

const CARD_CONFIG_START = '{% comment %} BL_CARD_CONFIG_START {% endcomment %}';
const CARD_CONFIG_END = '{% comment %} BL_CARD_CONFIG_END {% endcomment %}';

/** Replace the product card (#16) config block at the top of the product card snippet. */
export function applyCardConfigToProductCard(source, card) {
  const c = normalizeCardSettings(card);
  const safe = (value) => String(value ?? '').replace(/\\/g, '').replace(/'/g, '&#39;');
  const ratioCss = CARD_IMAGE_RATIOS[c.imageRatio] || CARD_IMAGE_RATIOS.square;
  const block = [
    CARD_CONFIG_START,
    `{% assign bl_card_show_image = ${c.showImage ? 'true' : 'false'} %}`,
    `{% assign bl_card_show_title = ${c.showTitle ? 'true' : 'false'} %}`,
    `{% assign bl_card_show_price = ${c.showPrice ? 'true' : 'false'} %}`,
    `{% assign bl_card_show_add = ${c.showAddToCart ? 'true' : 'false'} %}`,
    `{% assign bl_card_add_label = '${safe(c.addToCartLabel)}' %}`,
    `{% assign bl_card_image_ratio = '${ratioCss}' %}`,
    `{% assign bl_card_radius = ${c.radius} %}`,
    CARD_CONFIG_END,
  ].join('\n');
  const startIndex = source.indexOf(CARD_CONFIG_START);
  const endIndex = startIndex >= 0 ? source.indexOf(CARD_CONFIG_END, startIndex) : -1;
  if (startIndex < 0 || endIndex < 0) return source;
  return source.slice(0, startIndex) + block + source.slice(endIndex + CARD_CONFIG_END.length);
}
