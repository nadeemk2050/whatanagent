// ============================================================================
// 📱 OTACCOUNT SHELL INJECTION
// ============================================================================
// The built index.html carries one generic manifest. At serve time we replace
// that link (and the title / Apple meta) with the profile for ?site=… so the
// browser installs this shop as its own app, with its own home-screen name.
//
// Implemented as a pure string transform so it can be tested without a server.
// ============================================================================

const escape = (value) => String(value === null || value === undefined ? "" : value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

function ensureMeta(html, name, content) {
  const tag = `<meta name="${name}" content="${escape(content)}">`;
  const pattern = new RegExp(`<meta\\s+name=["']${name}["'][^>]*>`, "i");
  if (pattern.test(html)) return html.replace(pattern, tag);
  return html.replace(/<\/head>/i, `    ${tag}\n  </head>`);
}

export function injectOtaccountShell(html, profile) {
  let out = String(html || "");
  const suffix = profile.titleSuffix || "OTACCOUNTS";
  const touchIcon = profile.touchIconHref || "/otaccount/pwa-192x192.png";
  const title = `${profile.shortName} — ${suffix}`;

  out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escape(title)}</title>`);

  const linkTag = `<link id="ot-manifest" rel="manifest" href="${escape(profile.manifestUrl)}">`;
  if (/<link\b[^>]*\brel\s*=\s*["']manifest["'][^>]*>/i.test(out)) {
    out = out.replace(/<link\b[^>]*\brel\s*=\s*["']manifest["'][^>]*>/i, linkTag);
  } else if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, (match, attrs) => `<head${attrs}>\n    ${linkTag}`);
  } else {
    out = linkTag + out;
  }

  out = ensureMeta(out, "application-name", profile.shortName);
  out = ensureMeta(out, "apple-mobile-web-app-title", profile.shortName);
  // iOS ignores SVG manifest icons, so keep a PNG touch icon. The e-commerce shell has no
  // PNG of its own, so it keeps the SVG it ships with instead of a 404 route.
  if (!/<link\b[^>]*rel=["']apple-touch-icon["']/i.test(out)) {
    const type = /\.png$/i.test(touchIcon) ? "" : ' type="image/svg+xml"';
    out = out.replace(/<\/head>/i, `    <link rel="apple-touch-icon" href="${escape(touchIcon)}"${type}>\n  </head>`);
  }
  out = out.replace(
    /<meta\s+name=["']theme-color["'][^>]*>/i,
    `<meta name="theme-color" content="${escape(profile.themeColor)}">`,
  );

  return out;
}
