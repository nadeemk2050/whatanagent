/**
 * Brand Lovers PK — update legal policies with full NAP
 * Run in GitHub Actions where BRANDLOVERS_CLIENT_ID + BRANDLOVERS_CLIENT_SECRET exist.
 */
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

const MUTATION = `
mutation ShopPolicyUpdate($shopPolicy: ShopPolicyInput!) {
  shopPolicyUpdate(shopPolicy: $shopPolicy) {
    shopPolicy { id title body url }
    userErrors { code field message }
  }
}`;

const CONTACT = `Brand Lovers PK, ANAM BUILDING, OFFICE 802, S.I.T.E AREA, Karachi, Pakistan. WhatsApp +92 315 2504604 or email info.brandloverspk@gmail.com`;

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
<li>Contact us on WhatsApp within <strong>7 days of delivery</strong> if your item arrives damaged, is the wrong item, or is expired.</li>
<li>For <strong>change-of-mind</strong> returns, contact us on WhatsApp within <strong>24 hours of delivery</strong>.</li>
<li>Share your order number and clear photos of the item and packaging so we can verify the issue quickly.</li>
<li>To be eligible for a return or exchange, the product must be unused, unopened and in its original packaging with all seals intact.</li>
<li>For hygiene and safety reasons, opened or used cosmetics, skincare and fragrance products cannot be returned unless they are faulty, damaged, wrong or expired.</li>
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
<p><strong>COD available in Karachi only · Delivery in Karachi within 2 days · Outside Karachi: advance payment by bank transfer, JazzCash or EasyPaisa, delivery in 2–3 working days · Shipping Rs 299 nationwide.</strong></p>
<p>Orders outside Karachi are dispatched after advance payment is confirmed on WhatsApp +92 315 2504604.</p>
<h2>Shipping charges</h2>
<ul>
<li>Flat shipping charge of Rs. 299 per order anywhere in Pakistan, regardless of the number of items.</li>
<li>Cash on Delivery (COD) is available in <strong>Karachi only</strong>.</li>
<li>Outside Karachi: advance payment by <strong>bank transfer, JazzCash, or EasyPaisa</strong>.</li>
</ul>
<h2>Dispatch and delivery</h2>
<ul>
<li><strong>Inside Karachi:</strong> maximum 2 days delivery (Cash on Delivery available).</li>
<li><strong>Outside Karachi:</strong> usually 2–3 working days delivery after advance payment is confirmed on WhatsApp +92 315 2504604. Remote areas and public holidays may take longer.</li>
<li>Once dispatched, we share tracking details on WhatsApp where available.</li>
</ul>
<h2>Delivery address and failed deliveries</h2>
<ul>
<li>Please provide a complete, accurate address and an active phone number at checkout.</li>
<li>If a courier cannot reach you or the parcel is refused, it will be returned to us. We may contact you to arrange re-shipment at an additional shipping charge.</li>
</ul>
<h2>Damage or missing items</h2>
<p>If your parcel arrives damaged, wrong, or expired, contact us on WhatsApp within 7 days of delivery with your order number and clear photos so we can resolve it quickly.</p>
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