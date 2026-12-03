// ============================================================================
// 📱 EVERY STORE'S E-COMMERCE AGENT IS ITS OWN INSTALLABLE APP
// ============================================================================
// The agent is one SPA, but each shop gets:
//   page      /ecommerce/s/<store>          (the agent, preselected to that store)
//   manifest  /ecommerce/manifest.webmanifest?site=<store>
//   icon      /ecommerce/icon.svg?site=<store>&size=512
//
// A browser keeps two installs apart by the manifest `id` and `start_url`, and both
// carry the store, so a phone can hold one agent app per shop. The name under the
// icon is the "AI agent name" saved in the Workshop, which appNames.mjs mirrors to
// the VPS so this never needs a Firestore round trip.
//
// This lives outside index.js so the route contract can be tested without booting
// the whole server (scripts/pwa-app-identity-test.mjs).
// ============================================================================
import fs from 'node:fs';
import { buildManifest, pwaIconSvg, pwaProfile } from './pwaProfile.mjs';
import { injectOtaccountShell } from './otaccountShell.mjs';
import { namesFor } from './appNames.mjs';

const SITE_RE = /^[a-z0-9.-]{3,80}$/i;

/** PWA profile for one store, or null when the store key is not a sane domain. */
export function ecoProfileFor(rawSite, rawName) {
  const site = String(rawSite || '').trim();
  if (!SITE_RE.test(site)) return null;
  const fixed = namesFor(site);
  const label = String(fixed.agentName || rawName || '').trim();
  try {
    return pwaProfile({
      site,
      name: label || site,
      url: `https://${site}`,
      shortName: label,
      kind: 'eco',
    });
  } catch (e) {
    console.warn('[ECOM] PWA profile failed for ' + site + ': ' + e.message);
    return null;
  }
}

/** The agent shell rewritten so this store installs under its own name. */
export function injectEcoShell(html, profile) {
  return injectOtaccountShell(html, profile);
}

/** Add the neutral picker manifest to a shell that has no manifest link at all. */
export function linkNeutralManifest(html) {
  const out = String(html || '');
  if (/<link\b[^>]*\brel\s*=\s*["']manifest["'][^>]*>/i.test(out)) return out;
  const tag = '<link rel="manifest" href="/ecommerce/manifest.webmanifest">';
  if (/<head[^>]*>/i.test(out)) return out.replace(/<head([^>]*)>/i, (m, attrs) => `<head${attrs}>\n    ${tag}`);
  return tag + out;
}

/**
 * Register the per-store PWA routes. `shellPath` is the built agent index.html.
 * Must be registered BEFORE express.static and before the /ecommerce/* SPA fallback.
 */
export function registerEcommercePwaRoutes(app, { shellPath, staticManifestPath }) {
  app.get('/ecommerce/manifest.webmanifest', (req, res) => {
    const profile = ecoProfileFor(req.query.site, req.query.name);
    if (!profile) {
      // No site: hand back the neutral manifest rather than an error, so an install
      // triggered from the bare /ecommerce page still works.
      if (staticManifestPath && fs.existsSync(staticManifestPath)) return res.sendFile(staticManifestPath);
      return res.status(404).json({ ok: false, error: 'unknown site' });
    }
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.type('application/manifest+json').send(JSON.stringify(buildManifest(profile)));
  });

  app.get('/ecommerce/icon.svg', (req, res) => {
    const profile = ecoProfileFor(req.query.site);
    if (!profile) return res.status(400).type('text').send('unknown site');
    const size = Math.min(1024, Math.max(48, Number(req.query.size) || 512));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.type('image/svg+xml').send(pwaIconSvg(profile, size));
  });

  /** Shared by the two page routes: serve the shell, injected when we know the store. */
  function serveShell(req, res, rawStore) {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    const profile = ecoProfileFor(rawStore, req.query.name);
    if (!profile) {
      // The picker page still gets a manifest so it is installable on its own; every
      // store agent installs separately and is unaffected by this one.
      try {
        const html = fs.readFileSync(shellPath, 'utf8');
        return res.type('html').send(linkNeutralManifest(html));
      } catch (e) {
        return res.sendFile(shellPath);
      }
    }
    try {
      return res.type('html').send(injectEcoShell(fs.readFileSync(shellPath, 'utf8'), profile));
    } catch (e) {
      console.warn('[ECOM] PWA shell injection failed:', e.message);
      return res.sendFile(shellPath);
    }
  }

  app.get(['/ecommerce', '/ecommerce/'], (req, res) => serveShell(req, res, req.query.site));

  app.get('/ecommerce/s/:store', (req, res) => {
    let store = req.params.store;
    try { store = decodeURIComponent(store); } catch (e) { /* keep raw */ }
    return serveShell(req, res, store);
  });

  return { ecoProfileFor, injectEcoShell };
}
