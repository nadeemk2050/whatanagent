// ============================================================================
// 📱 PER-WEBSITE PWA IDENTITY
// ============================================================================
// One phone may hold several OTACCOUNT installs (one per shop). A PWA is
// identified by its manifest `id`, so every site gets:
//   - its own manifest id and start_url (both carry ?site=…)
//   - a short name that fits under a home-screen icon (BRANDSACC for
//     brandspoint.ae, configurable per site)
//   - its own icon, tinted from a hash of the site and lettered with that name
//
// The name can be set in code (OT_PWA_NAMES), in the environment, or from the
// Connectivity Settings screen (stored on the site's binding as pwaName).
// ============================================================================
import { createHash } from "node:crypto";

const DEFAULT_NAMES = {
  "brandspoint.ae": "BRANDSACC",
};

// Each installable app family gets its own address space. A phone can hold one
// OTACCOUNT app and one e-commerce agent app per shop, and the browser keeps them
// apart because both `id` and `start_url` differ for every site.
const APP_KINDS = {
  ot: {
    base: "/otaccount",
    scope: "/otaccount/",
    appLabel: "OTACCOUNTS",
    titleSuffix: "OTACCOUNTS",
    manifestPath: "/api/ot/manifest",
    iconPath: "/api/ot/icon",
    touchIcon: "/otaccount/pwa-192x192.png",
    description: (displayName) => `Inventory and accounts for ${displayName}`,
  },
  eco: {
    base: "/ecommerce/s",
    scope: "/ecommerce/",
    appLabel: "ECOMMERCE",
    titleSuffix: "E-COMMERCE AI",
    manifestPath: "/ecommerce/manifest.webmanifest",
    iconPath: "/ecommerce/icon.svg",
    touchIcon: "/ecommerce/icon.svg",
    description: (displayName) => `E-commerce AI agent for ${displayName}`,
  },
};

export function appKind(kind) {
  return APP_KINDS[kind === "eco" ? "eco" : "ot"];
}

export function normaliseSite(site) {
  return String(site || "").trim().toLowerCase().replace(/^www\./, "");
}

export function envNames() {
  const map = {};
  for (const pair of String(process.env.OT_PWA_NAMES || "").split(",")) {
    const [key, value] = pair.split("=");
    if (!key || !value) continue;
    map[normaliseSite(key)] = String(value).trim();
  }
  return map;
}

function derivedName(site, displayName) {
  const label = String(displayName || "")
    .replace(/&amp;/g, "and")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();
  if (label) return label.slice(0, 12);
  return (normaliseSite(site).split(".")[0] || "OTACC")
    .replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 12) || "OTACC";
}

/** Short name shown under the icon. `override` (binding.pwaName) wins. */
export function pwaShortName(site, displayName, override) {
  const chosen = String(override || "").trim();
  if (chosen) return chosen.slice(0, 16);
  const key = normaliseSite(site);
  const env = envNames();
  if (env[key]) return env[key].slice(0, 16);
  if (DEFAULT_NAMES[key]) return DEFAULT_NAMES[key];
  return derivedName(key, displayName);
}

function hueOf(site) {
  const digest = createHash("sha1").update(normaliseSite(site)).digest();
  return digest[0] * 360 / 256;
}

function hostOf(site, url) {
  const raw = String(url || "").trim();
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, "");
  return `https://${normaliseSite(site)}`;
}

export function pwaProfile({ site, name, url, shortName, kind } = {}) {
  const family = appKind(kind);
  const key = normaliseSite(site);
  const displayName = String(name || "").trim() || key;
  const chosen = pwaShortName(key, displayName, shortName);
  const home = hostOf(key, url);
  const params = new URLSearchParams({ site: key, name: displayName, url: home });
  const query = params.toString();
  const hue = Math.round(hueOf(key));
  const isEco = family === APP_KINDS.eco;
  return {
    site: key,
    kind: isEco ? "eco" : "ot",
    displayName,
    shortName: chosen,
    hue,
    themeColor: `hsl(${hue}, 62%, 42%)`,
    id: isEco ? `${family.base}/${encodeURIComponent(key)}` : `/otaccount/?site=${encodeURIComponent(key)}`,
    startUrl: isEco ? `${family.base}/${encodeURIComponent(key)}` : `/otaccount/?${query}`,
    scope: family.scope,
    manifestUrl: `${family.manifestPath}?${query}`,
    iconUrl: (size = 512) => `${family.iconPath}?site=${encodeURIComponent(key)}&size=${size}`,
    appLabel: family.appLabel,
    titleSuffix: family.titleSuffix,
    touchIconHref: family.touchIcon,
    pwaName: chosen,
  };
}

const xml = (value) => String(value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

/** Branded square icon: gradient unique per site + the short name as text. */
export function pwaIconSvg(profile, size = 512) {
  const name = profile.shortName || "OTACC";
  const label = profile.appLabel || "OTACCOUNTS";
  const length = Math.max(3, name.length);
  const fontSize = length <= 4 ? 150 : length <= 6 ? 126 : length <= 8 ? 104
    : length <= 10 ? 88 : length <= 12 ? 74 : 64;
  const light = `hsl(${profile.hue}, 68%, 46%)`;
  const dark = `hsl(${(profile.hue + 38) % 360}, 72%, 28%)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512" role="img" aria-label="${xml(name)}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${light}"/>
      <stop offset="1" stop-color="${dark}"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="104" fill="url(#g)"/>
  <text x="256" y="286" text-anchor="middle" font-family="Arial Black, Arial, Helvetica, sans-serif" font-weight="800" font-size="${fontSize}" fill="#ffffff" letter-spacing="2">${xml(name)}</text>
  <text x="256" y="382" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="600" font-size="34" fill="#ffffff" fill-opacity="0.82" letter-spacing="3">${xml(label)}</text>
</svg>`;
}

export function buildManifest(profile) {
  const suffix = profile.titleSuffix || "OTACCOUNTS";
  const description = profile.kind === "eco"
    ? `E-commerce AI agent for ${profile.displayName}`
    : `Inventory and accounts for ${profile.displayName}`;
  return {
    id: profile.id,
    name: `${profile.shortName} — ${suffix}`,
    short_name: profile.shortName,
    description,
    start_url: profile.startUrl,
    scope: profile.scope,
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: profile.themeColor,
    icons: [
      {
        src: profile.iconUrl(192),
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
      {
        src: profile.iconUrl(512),
        sizes: "any",
        type: "image/svg+xml",
        purpose: "any",
      },
    ],
  };
}
