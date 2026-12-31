/* ============================================================================
 * ☁️ Sidebar entry for myProCloud
 * ============================================================================
 * Loaded by /admin.html. Adds one menu button right after GDrive API Service
 * Centre without modifying any existing sidebar items.
 * ==========================================================================*/
(function () {
  'use strict';

  if (window.__MYPROCLOUD_MENU_LOADED__) return;
  window.__MYPROCLOUD_MENU_LOADED__ = true;

  const ITEM_ID = 'myProCloudMenuItem';

  function build() {
    const div = document.createElement('div');
    div.className = 'menu-item';
    div.id = ITEM_ID;
    div.style.cssText = 'display:flex;justify-content:space-between;align-items:center;' +
      'background:rgba(16,185,129,0.08);border-left:4px solid #10b981;cursor:pointer;';
    div.innerHTML = '<span>🗂️ myProCloud</span>' +
      '<span style="font-size:8px;padding:1px 7px;border-radius:12px;background:#10b981;color:#fff;font-weight:bold;">SYNC</span>';
    div.addEventListener('click', function () { window.location.href = '/myprocloud/admin'; });
    return div;
  }

  function inject() {
    if (document.getElementById(ITEM_ID)) return true;
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return false;

    const item = build();
    let anchor = document.getElementById('gdriveServiceMenuItem');
    if (!anchor) {
      for (const el of sidebar.querySelectorAll('.menu-item')) {
        if (/GDrive API Service Centre|WhatsApp Web/i.test(el.textContent || '')) { anchor = el; break; }
      }
    }
    if (anchor && anchor.nextSibling) sidebar.insertBefore(item, anchor.nextSibling);
    else if (anchor) sidebar.appendChild(item);
    else {
      const close = sidebar.querySelector('.sidebar-close');
      if (close && close.nextSibling) sidebar.insertBefore(item, close.nextSibling);
      else sidebar.appendChild(item);
    }
    return true;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', inject);
  } else {
    inject();
  }

  let tries = 0;
  const timer = setInterval(function () {
    tries += 1;
    inject();
    if (tries > 30) clearInterval(timer);
  }, 1000);
})();
