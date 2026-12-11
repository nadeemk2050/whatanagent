=== OhhWowGo ===
Contributors: ohhwowgo
Requires at least: 6.4
Tested up to: 6.8
Requires PHP: 8.0
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

A lightweight classifieds theme for Oman and the UAE: custom listing type, direct posting, WhatsApp contact, AI-assisted ads, no required plugins.

== Description ==

OhhWowGo is a custom marketplace theme built for two markets (Oman and the UAE).
It registers a `listing` post type with market, category and city taxonomies, a front-end
posting form with photo upload, an optional AI draft that is proxied through a VPS, JSON-LD,
a generated sitemap, llms.txt and a robots policy that allows AI crawlers.

No page builder, no jQuery on the front end, one stylesheet, two small scripts.

== Installation ==

1. Upload the `ohhwowgo` folder to `wp-content/themes/`.
2. Activate it under Appearance → Themes.
3. Open Settings → Permalinks and save once.
4. Optional: import the demo catalogue with `wp owg-demo-import`.

Full setup, Cloudflare, AI and operations notes are in the project README.

== Changelog ==

= 1.0.0 =
* First build: listing CPT, taxonomies, posting flow, AI draft, SEO, safety page.
