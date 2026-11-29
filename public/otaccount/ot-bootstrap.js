// ============================================================================
// ot-bootstrap.js — runs before the app, paints the "whose shop is this" bar
// ============================================================================
// Classic (non-module) script so it sets window.OT_SITE before firestore-shim.js
// is evaluated. It does three jobs:
//   1. read ?site / ?name / ?url from the link the Workshop opened
//   2. draw the banner that names the website this stock belongs to and states
//      plainly that it is NOT wired to the live store yet
//   3. register the service worker so the page installs as a PWA
// ============================================================================
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  var site = (params.get('site') || 'brandspoint.ae').trim().toLowerCase();
  var name = params.get('name') || '';
  var url = params.get('url') || '';

  if (!/^[a-z0-9.-]{3,80}$/.test(site)) site = 'brandspoint.ae';
  if (!name) name = site;
  if (!url) url = 'https://' + site;

  window.OT_SITE = site;
  window.OT_NAME = name;
  window.OT_URL = url;
  window.OT_BINDING = { key: site, name: name, url: url, connected: false };

  var css = [
    '.ot-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 16px;',
    'padding:12px 18px;background:linear-gradient(120deg,#0f766e,#115e59);color:#fff;',
    'font-family:Inter,system-ui,sans-serif;font-size:14px;line-height:1.45;}',
    '.ot-bar a{color:#a7f3d0;text-decoration:none;font-weight:600;word-break:break-all;}',
    '.ot-bar a:hover{text-decoration:underline;}',
    '.ot-bar b{font-size:15px;font-weight:700;}',
    '.ot-tag{display:inline-flex;align-items:center;gap:6px;padding:3px 11px;border-radius:999px;',
    'font-size:12px;font-weight:700;letter-spacing:.02em;background:rgba(255,255,255,.16);color:#e6fffb;}',
    '.ot-tag.off{background:#7f1d1d;color:#fecaca;}',
    '.ot-tag.on{background:#14532d;color:#bbf7d0;}',
    '.ot-note{font-size:11.5px;opacity:.72;}',
    '@media (max-width:640px){.ot-bar{padding:10px 12px;font-size:13px}}'
  ].join('');

  var style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function barHtml(b) {
    var connected = !!b.connected;
    return '<span>🏬 <b>OTACCOUNT</b> · stock for <b>' + esc(b.name || b.key) + '</b></span>'
      + '<a href="' + esc(b.url || ('https://' + b.key)) + '" target="_blank" rel="noopener">'
      + esc(b.url || ('https://' + b.key)) + '</a>'
      + '<span class="ot-tag ' + (connected ? 'on' : 'off') + '">'
      + (connected ? '🔗 Connected to the store' : '⚠️ Not connected yet — independent stock')
      + '</span>'
      + '<span class="ot-note">Workspace <b>' + esc(b.key) + '</b> · data lives on our own server · '
      + 'linking to the live store comes later, Inshallah</span>';
  }

  function mount() {
    var bar = document.createElement('div');
    bar.className = 'ot-bar';
    bar.id = 'ot-binding-bar';
    bar.innerHTML = barHtml(window.OT_BINDING);
    var container = document.querySelector('body > .container') || document.body;
    if (container === document.body) document.body.insertBefore(bar, document.body.firstChild);
    else document.body.insertBefore(bar, container);

    window.addEventListener('ot-binding', function (ev) {
      if (ev.detail) { bar.innerHTML = barHtml(ev.detail); }
    });

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* not fatal */ });
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
