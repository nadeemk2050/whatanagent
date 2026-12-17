import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_VERSION = '2026-10';
const STORE = (process.env.BRANDLOVERS_STORE_URL || 'brandloversofficial.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const CLIENT_ID = String(process.env.BRANDLOVERS_CLIENT_ID || '').trim();
const CLIENT_SECRET = String(process.env.BRANDLOVERS_CLIENT_SECRET || '').trim();
if (!CLIENT_ID || !CLIENT_SECRET) { console.error('BRANDLOVERS_CLIENT_ID and BRANDLOVERS_CLIENT_SECRET must be set.'); process.exit(1); }

async function getToken() {
  const res = await fetch(`https://${STORE}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: CLIENT_ID, client_secret: CLIENT_SECRET })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token exchange failed ${res.status}: ${text.slice(0, 200)}`);
  const json = JSON.parse(text);
  if (!json.access_token) throw new Error('token response had no access_token');
  return json.access_token;
}
const token = await getToken();

async function gql(query, variables) {
  const res = await fetch(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${text.slice(0, 400)}`);
  const json = JSON.parse(text);
  if (json.errors) throw new Error('GraphQL errors: ' + JSON.stringify(json.errors).slice(0, 500));
  return json.data;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function restJson(url, opts = {}, label = '') {
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(1200);
    const res = await fetch(url, opts);
    if (res.status === 429 || res.status === 430) {
      const wait = Number(res.headers.get('Retry-After') || 3);
      await sleep((wait + 1) * 1000);
      continue;
    }
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${label || url} returned non-JSON (HTTP ${res.status}): ${text.slice(0, 160)}`);
    }
  }
  throw new Error(`rate limited after retries: ${label || url}`);
}
const CONTACT = `Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan. WhatsApp +92 315 2504604 or email info.brandloverspk@gmail.com`;
const OLD_PHONE_RE = /\+971\s*50\s*450\s*4831|\+971504504831|00971\s*50\s*450\s*4831|00971504504831|tel:\+971\s*50\s*450\s*4831/gi;

async function updateContactPage() {
  const DATA = `{\n  pages(first: 50) {\n    edges {\n      node {\n        id handle title body\n      }\n    }\n  }\n}`;
  const data = await gql(DATA, {});
  const pages = data.pages.edges.map(e => e.node);
  const contact = pages.find(p => p.handle === 'contact-us');
  if (!contact) throw new Error('Contact page not found');

  const PAGE_MUTATION = `\nmutation PageUpdate($id: ID!, $page: PageUpdateInput!) {\n  pageUpdate(id: $id, page: $page) {\n    page { id handle title body }\n    userErrors { code field message }\n  }\n}`;
  const address = 'Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan';
  let updatedCount = 0;

  for (const page of pages) {
    const original = page.body || '';
    let newBody = original
      .replace(/OFFICE\s*402/gi, 'OFFICE 802')
      .replace(OLD_PHONE_RE, '+92 315 2504604');

    if (page.handle === 'contact-us' && !newBody.includes(address)) {
      newBody += `\n\n${address}`;
    }

    if (newBody === original) continue;

    const result = await gql(PAGE_MUTATION, { id: page.id, page: { body: newBody } });
    if (result.pageUpdate.userErrors.length) {
      throw new Error(`Page update failed (${page.handle}): ` + JSON.stringify(result.pageUpdate.userErrors));
    }
    updatedCount++;
    console.log(`UPDATED PAGE ${page.handle}`);
  }
  console.log(`✅ PAGES updated: ${updatedCount}`);
}

async function updatePolicies() {
  const POLICIES = [
    {
      type: 'PRIVACY_POLICY',
      body: `<p>Brand Lovers PK ("we", "us", "our") operates brandloversofficialpk.com. This Privacy Policy explains what information we collect, how we use it, and the choices you have.</p>
<h2>Information we collect</h2>
<ul>
<li>Order details: name, phone number, email address, delivery address, items ordered and order value.</li>
<li>Account or contact details you share with us by phone, WhatsApp, email or social media.</li>
<li>Technical and usage data such as browser type, pages viewed, approximate location and cookies (including Google Analytics and Meta Pixel).</li>
</ul>
<h2>How we use information</h2>
<ul>
<li>To process, pack and deliver your order and contact you about it.</li>
<li>To provide customer support, handle returns or exchanges and prevent fraud.</li>
<li>To improve our website and, where you have consented or are permitted by law, to show relevant offers and measure advertising.</li>
</ul>
<h2>Sharing</h2>
<p>We share information with service providers that help us run the store, including Shopify (hosting and checkout), delivery couriers, payment providers, and analytics/advertising partners such as Google and Meta. We do not sell your personal information.</p>
<h2>Cookies</h2>
<p>Our site uses cookies and similar technologies for essential store functions, analytics and advertising measurement. You can control cookies through your browser settings; disabling them may affect some features.</p>
<h2>Retention and security</h2>
<p>We keep order and contact records only as long as needed for business, accounting and legal purposes, and use reasonable safeguards to protect them.</p>
<h2>Your rights</h2>
<p>You can ask to access, correct or delete your personal information, or withdraw marketing consent, by contacting ${CONTACT}. We will respond as required by applicable law.</p>
<h2>Changes</h2>
<p>We may update this policy from time to time. The latest version will always be posted on this page.</p>`
    },
    {
      type: 'REFUND_POLICY',
      body: `<p>We want you to be happy with your Brand Lovers PK order. Please read this Refund Policy before returning an item.</p>
<h2>Returns and exchanges</h2>
<ul>
<li>Contact us on WhatsApp within 7 days of delivery if your item arrives damaged, is the wrong item, or is expired.</li>
<li>Share your order number and clear photos of the item and packaging so we can verify the issue quickly.</li>
<li>To be eligible for a return or exchange, the product must be unused, unopened and in its original packaging with all seals intact.</li>
<li>For hygiene and safety reasons, opened or used cosmetics, skincare and fragrance products cannot be returned unless they are faulty or damaged.</li>
</ul>
<h2>Refunds</h2>
<ul>
<li>Once a return is approved and received, we will refund the item price using the original payment method (or bank/COD arrangement discussed with you).</li>
<li>Refund timing depends on your payment provider or bank; we will confirm by WhatsApp once the refund is processed.</li>
<li>Original shipping charges are non-refundable unless the return is due to our error, a damaged item or an incorrect item.</li>
</ul>
<h2>Order cancellations</h2>
<p>You can request cancellation before your order is dispatched by contacting us on WhatsApp. Once an order has been handed to the courier it cannot be cancelled; please use the returns process instead.</p>
<h2>Non-returnable items</h2>
<p>Sale or clearance items are final sale unless damaged or faulty. Promotional items must be returned with the product.</p>
<p>${CONTACT}</p>`
    },
    {
      type: 'SHIPPING_POLICY',
      body: `<p>This Shipping Policy applies to orders placed on brandloversofficialpk.com.</p>
<h2>Shipping charges</h2>
<ul>
<li>Flat shipping charge of Rs. 299 per order anywhere in Pakistan, regardless of the number of items.</li>
<li>Cash on delivery (COD) is available in Karachi. For orders outside Karachi, our team confirms payment and delivery options on WhatsApp.</li>
</ul>
<h2>Dispatch and delivery</h2>
<ul>
<li>Orders are usually dispatched within 1–2 business days after confirmation.</li>
<li>Standard delivery within Pakistan normally takes 2–5 business days after dispatch. Remote areas and public holidays may take longer.</li>
<li>Once dispatched, we share tracking details on WhatsApp where available.</li>
</ul>
<h2>Delivery address and failed deliveries</h2>
<ul>
<li>Please provide a complete, accurate address and an active phone number at checkout.</li>
<li>If a courier cannot reach you or the parcel is refused, it will be returned to us. We may contact you to arrange re-shipment at an additional shipping charge.</li>
</ul>
<h2>Damage or missing items</h2>
<p>If your parcel arrives damaged or any item is missing, contact us on WhatsApp within 48 hours of delivery with photos of the outer packaging and contents so we can resolve it quickly.</p>
<p>${CONTACT}</p>`
    },
    {
      type: 'TERMS_OF_SERVICE',
      body: `<p>Welcome to brandloversofficialpk.com. By accessing or ordering from this website you agree to these Terms of Service.</p>
<h2>Products and orders</h2>
<ul>
<li>All products are subject to availability. We may limit or cancel quantities purchased per person or per order.</li>
<li>Prices, offers and product details are shown in Pakistani Rupees (PKR) and may change without notice.</li>
<li>We try to display products and prices accurately, but errors can occur. If we discover a pricing or product error we may contact you and cancel the affected order with a full refund.</li>
<li>We reserve the right to refuse or cancel any order at our discretion, including suspected fraud or reseller activity.</li>
</ul>
<h2>Authenticity</h2>
<p>We sell genuine imported cosmetics and skincare sourced through our suppliers. Product packaging and formulations can vary by batch and region.</p>
<h2>Payment and shipping</h2>
<p>Payment methods, cash-on-delivery availability and shipping charges are described in our Shipping Policy and at checkout. Please see our Shipping Policy and Refund Policy for details.</p>
<h2>Intellectual property</h2>
<p>All content on this website, including text, graphics, logos and images, belongs to Brand Lovers PK or its licensors and may not be copied or reused without permission.</p>
<h2>Acceptable use</h2>
<p>You agree not to misuse the website, interfere with its operation, send malicious code or attempt unauthorised access to any part of the store or its services.</p>
<h2>Limitation of liability</h2>
<p>To the extent permitted by law, Brand Lovers PK is not liable for indirect or consequential losses arising from use of this website. Nothing in these terms limits rights you have under applicable consumer law.</p>
<h2>Governing law</h2>
<p>These terms are governed by the laws of Pakistan. Any dispute will be subject to the competent courts in Karachi, Pakistan.</p>
<p>${CONTACT}</p>`
    }
  ];

  let ok = 0, failed = 0;
  const MUTATION = `mutation ShopPolicyUpdate($shopPolicy: ShopPolicyInput!) { shopPolicyUpdate(shopPolicy: $shopPolicy) { shopPolicy { id title body url } userErrors { code field message } } }`;
  for (const policy of POLICIES) {
    try {
      const data = await gql(MUTATION, { shopPolicy: { type: policy.type, body: policy.body } });
      const errs = data.shopPolicyUpdate.userErrors || [];
      if (errs.length) throw new Error(JSON.stringify(errs).slice(0, 300));
      ok++;
      console.log(`UPDATED ${policy.type}: ${data.shopPolicyUpdate.shopPolicy?.url || policy.type}`);
    } catch (e) {
      failed++;
      console.error(`FAILED ${policy.type}: ${e.message}`);
    }
  }
  console.log(`Policies updated ${ok}, failed ${failed}.`);
  if (failed) process.exitCode = 1;
}

async function updateOrganizationSchema() {
  // Use REST API to find theme ID and asset
  const THEMES_QUERY = `GET /admin/api/${API_VERSION}/themes.json`;
  const themes = await fetch(`https://${STORE}/admin/api/${API_VERSION}/themes.json`, {
    headers: { 'X-Shopify-Access-Token': token }
  }).then(r => r.json());
  const theme = themes.themes.find(t => t.role === 'main');
  if (!theme) throw new Error('Main theme not found');

  const ASSETS_QUERY = `GET /admin/api/${API_VERSION}/themes/${theme.id}/assets.json?asset[key]=snippets/brandlovers-seo-schema.liquid`;
  const assets = await fetch(`https://${STORE}/admin/api/${API_VERSION}/themes/${theme.id}/assets.json?asset[key]=snippets/brandlovers-seo-schema.liquid`, {
    headers: { 'X-Shopify-Access-Token': token }
  }).then(r => r.json());
  const asset = assets.asset || (assets.assets && assets.assets[0]);
  if (!asset) throw new Error('Asset snippets/brandlovers-seo-schema.liquid not found: ' + JSON.stringify(assets).slice(0, 200));

  // Use local file as source to avoid regex fragility
  const localSchema = fs.readFileSync(path.join(__dirname, '../theme-kit/brandlovers-seo-schema.liquid'), 'utf8');
  let content = localSchema;
  
  // Ensure final JSON-LD is valid and complete
  content = content.replace(/"name": "[^"]+"/, '"name": "Brand Lovers PK"');
  content = content.replace(/"url": "[^"]+"/, '"url": "https://brandloversofficialpk.com"');
  content = content.replace(/"telephone": "[^"]+"/, '"telephone": "+92 315 2504604"');
  content = content.replace(/"email": "[^"]+"/, '"email": "info.brandloverspk@gmail.com"');
  content = content.replace(/"addressCountry": "[^"]+"/, '"addressCountry": "PK"');
  content = content.replace(/"streetAddress": "[^"]+"/, '"streetAddress": "ANAM BUILDING, OFFICE 802, S.I.T.E AREA"');
  content = content.replace(/"addressLocality": "[^"]+"/, '"addressLocality": "Karachi"');
  content = content.replace(/"logo": "[^"]+"/, '"logo": "https://brandloversofficialpk.com/cdn/shop/files/Brand_Lovers_logo.png?v=1664202147"');

  // PUT updated asset
  const PUT_ASSET = `PUT /admin/api/${API_VERSION}/themes/${theme.id}/assets.json`
  const result = await fetch(`https://${STORE}/admin/api/${API_VERSION}/themes/${theme.id}/assets.json`, {
    method: 'PUT',
    headers: {
      'X-Shopify-Access-Token': token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      asset: {
        key: 'snippets/brandlovers-seo-schema.liquid',
        value: content
      }
    })
  }).then(r => r.json());

  if (result.errors) {
    throw new Error('Asset update failed: ' + JSON.stringify(result.errors));
  }
  console.log('✅ ORGANIZATION SCHEMA updated');
}

async function removeStrayEmail() {
  // Scanning live theme assets via REST API
  const themes = await restJson(`https://${STORE}/admin/api/${API_VERSION}/themes.json`, {
    headers: { 'X-Shopify-Access-Token': token }
  }, 'themes');
  const mainTheme = themes.themes.find(t => t.role === 'main');
  if (!mainTheme) throw new Error('Main theme not found');

  // List all assets
  const ASSETS = await restJson(`https://${STORE}/admin/api/${API_VERSION}/themes/${mainTheme.id}/assets.json`, {
    headers: { 'X-Shopify-Access-Token': token }
  }, 'assets');

  const STRAY_EMAIL = 'mllegeorgesand@gmail.com';
  const OLD_PHONE = /\+971[\s-]*50[\s-]*450[\s-]*4831|00971[\s-]*50[\s-]*450[\s-]*4831/g;
  const TARGET_KEYS = /\.(liquid|json)$/i;
  const keys = (ASSETS.assets || []).map(a => a.key).filter(k => TARGET_KEYS.test(k));
  console.log(`Targeted asset scan: ${keys.length} file(s)`);
  const FOOTER_NAP = '<p class="bl-footer-nap" style="margin:0;color:#374151;font-size:12.5px;line-height:1.45">Brand Lovers PK · ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan · <a href="https://wa.me/923152504604">+92 315 2504604</a></p>';
  let changed = 0;

  for (const key of keys) {
    try {
      const resp = await restJson(`https://${STORE}/admin/api/${API_VERSION}/themes/${mainTheme.id}/assets.json?asset[key]=${encodeURIComponent(key)}`, {
        headers: { 'X-Shopify-Access-Token': token }
      }, key);
      const value = resp?.asset?.value;
      if (typeof value !== 'string') continue;

      let updated = value;
      let reasons = [];
      if (updated.includes(STRAY_EMAIL)) {
        OLD_PHONE.lastIndex = 0;
        updated = updated.replace(new RegExp(STRAY_EMAIL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), 'info.brandloverspk@gmail.com');
        reasons.push('stray-email');
      }
      if (/\+971[\s-]*50[\s-]*450[\s-]*4831|00971[\s-]*50[\s-]*450[\s-]*4831/i.test(updated)) {
        OLD_PHONE.lastIndex = 0;
        updated = updated.replace(OLD_PHONE, '+92 315 2504604');
        reasons.push('old-phone');
      }
      if (/OFFICE\s*402/i.test(updated)) {
        updated = updated.replace(/OFFICE\s*402/gi, 'OFFICE 802');
        reasons.push('office-802');
      }
      if (key === 'sections/footer.liquid' && !updated.includes('ANAM BUILDING')) {
        const tag = '<p class="bl-footer-tagline">100% Original Imported Beauty Products, Delivered Across Pakistan</p>';
        if (updated.includes(tag)) {
          updated = updated.replace(tag, tag + '\n          ' + FOOTER_NAP);
        } else if (/<p class="text-copyright[^>]*>/.test(updated)) {
          updated = updated.replace(/(<p class="text-copyright[^>]*>)/, FOOTER_NAP + '\n          $1');
        } else {
          updated = updated.replace('</footer>', FOOTER_NAP + '\n</footer>');
        }
        reasons.push('footer-nap');
      }
      if (key === 'templates/page.contact-us-v2.json') {
        const pi = updated.indexOf('+92 315 2504604');
        console.log('CONTACT TEMPLATE PHONE CONTEXT: ' + updated.slice(Math.max(0, pi - 260), pi + 260).replace(/\s+/g, ' '));
        console.log('CONTACT TEMPLATE HAS ADDRESS: ' + updated.includes('ANAM BUILDING'));
        if (!updated.includes('ANAM BUILDING')) {
          const phoneJson = '"block_texticon": "+92 315 2504604"';
          const addr = 'Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan';
          if (updated.includes(phoneJson)) {
            updated = updated.replace(phoneJson, '"block_texticon": "+92 315 2504604<br>' + addr + '"');
            reasons.push('contact-address');
          } else if (updated.includes('+92 315 2504604')) {
            updated = updated.replace('+92 315 2504604', '+92 315 2504604<br>' + addr);
            reasons.push('contact-address');
          }
        }
      }
      if (!reasons.length) continue;
      console.log(`MATCH ${key} (${reasons.join(',')})`);
      const put = await restJson(`https://${STORE}/admin/api/${API_VERSION}/themes/${mainTheme.id}/assets.json`, {
        method: 'PUT',
        headers: {
          'X-Shopify-Access-Token': token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ asset: { key, value: updated } })
      }, `PUT ${key}`);
      if (put.errors) throw new Error(JSON.stringify(put.errors));
      changed++;
      console.log(`REPLACED ${reasons.join('+')} in ${key}`);
    } catch (e) {
      console.error(`SCAN FAILED ${key}: ${e.message}`);
    }
  }
  console.log(`Stray email scan complete, ${changed} asset(s) updated.`);
}

async function main() {
  let success = 0, failed = 0;
  try {
    await updateContactPage();
    success++;
  } catch (e) {
    console.error('Failed to update contact page:', e.message);
    failed++;
  }

  try {
    await updatePolicies();
    success++;
  } catch (e) {
    console.error('Failed to update policies:', e.message);
    failed++;
  }

  try {
    await updateOrganizationSchema();
    success++;
  } catch (e) {
    console.error('Failed to update organization schema:', e.message);
    failed++;
  }

  try {
    await removeStrayEmail();
    success++;
  } catch (e) {
    console.error('Failed to remove stray email:', e.message);
    failed++;
  }

  console.log(`All tasks completed: ${success} succeeded, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

export default main;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => {
    console.error('Fatal error:', e.message);
    process.exitCode = 1;
  });
}
