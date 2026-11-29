// Onboard brandspoint.ae (BrandsPoint e-commerce) into the Websites Workshop.
//
// Writes the same two Firestore documents the Workshop UI reads, matching the shape
// produced by POST /site in workshopApi.mjs:
//   appData/seoAgent        -> sites[key]  (url, platform, notes)
//   appData/websitesWorkshop -> sites[key]  (name, notes, engineers, approvals)
//
// Safe to re-run: both writes are merged and the existing name/approvals are preserved.
//
// Usage: node scripts/workshop-add-brandspoint.mjs
import { initializeApp } from 'firebase/app';
import { getFirestore, doc, getDoc, setDoc } from 'firebase/firestore';

const firebaseConfig = {
  apiKey: 'AIzaSyDGhwmtpHazLrDWDXjK3WoGPh610mrJeaI',
  authDomain: 'whatanagent-a1e59.firebaseapp.com',
  projectId: 'whatanagent-a1e59',
  storageBucket: 'whatanagent-a1e59.firebasestorage.app',
  messagingSenderId: '410197132578',
  appId: '1:410197132578:web:97cfc3ae33f39ed3df917b'
};

const db = getFirestore(initializeApp(firebaseConfig));
const KEY = 'brandspoint.ae';
const NOW = Date.now();

const NOTES = [
  'LIVE Shopify store (brandspointae.myshopify.com, AED, English). Cosmetics and beauty catalogue mirrored into the Databases for Websites page: 695 products, 736 variants, 3,084 images, 66 collections.',
  'Host: the storefront is Shopify. The store agent (formerly shopifybrandsai on Render) now runs on the Tencent VPS inside WhatAnAgent at /ecommerce, admin-guarded with the same ADMIN_TOKEN as this dashboard.',
  'Agent scope: products, customers, abandoned checkouts, orders, AI SEO (Gemini + DeepSeek), Google Ads, Merchant Center, Search Console indexing, PageSpeed, Facebook and Instagram posting.',
  'Video Studio was removed on purpose (2026-11-29): two ffmpeg routes plus the canvas dependency, so the agent no longer spends RAM or disk on rendering video.',
  'Security: API keys live only in the server .env. The browser bundle no longer embeds the Shopify token, Gemini key, DeepSeek key or Facebook token, and /api/credentials returns capability flags only.',
  'Render is still live as a fallback. Remove it once the VPS agent has run clean for two weeks.'
].join('\n');

const seoSite = {
  url: 'https://brandspoint.ae',
  cmsPlatform: 'Shopify',
  cmsAdminUrl: 'https://admin.shopify.com/store/brandspointae',
  cmsNote: 'Storefront and theme are Shopify-managed. The e-commerce agent runs on the WhatAnAgent VPS at /ecommerce.',
  sitemapUrl: 'https://brandspoint.ae/sitemap.xml',
  notes: NOTES,
  updatedAt: NOW
};

const wsSite = {
  name: 'BRANDSPOINT.AE ECOMMERCE AGENT',
  notes: NOTES,
  approvals: {},
  host: { provider: 'Shopify + Tencent VPS' },
  engineerIds: [],
  health: null,
  addedAt: NOW,
  updatedAt: NOW
};

const seoSnap = await getDoc(doc(db, 'appData', 'seoAgent'));
const wsSnap = await getDoc(doc(db, 'appData', 'websitesWorkshop'));
const seo = seoSnap.exists() ? seoSnap.data() : {};
const ws = wsSnap.exists() ? wsSnap.data() : {};

const prevSeo = (seo.sites || {})[KEY] || {};
const prevWs = (ws.sites || {})[KEY] || {};

await setDoc(
  doc(db, 'appData', 'seoAgent'),
  { sites: { [KEY]: { ...prevSeo, ...seoSite } }, updatedAt: NOW },
  { merge: true }
);
console.log('seoAgent.sites.' + KEY + ' written');

await setDoc(
  doc(db, 'appData', 'websitesWorkshop'),
  {
    sites: {
      [KEY]: {
        ...prevWs,
        ...wsSite,
        // keep whatever was already assigned / approved
        name: prevWs.name || wsSite.name,
        approvals: { ...(prevWs.approvals || {}), ...wsSite.approvals },
        engineers: prevWs.engineers || [],
        addedAt: prevWs.addedAt || NOW
      }
    },
    updatedAt: NOW
  },
  { merge: true }
);
console.log('websitesWorkshop.sites.' + KEY + ' written as "' + (prevWs.name || wsSite.name) + '"');
