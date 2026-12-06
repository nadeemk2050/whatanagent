import { FaCog } from "react-icons/fa";

// The AI Brands Agent is served by the VPS. When this PWA is opened from Firebase
// hosting there is no /ecommerce API on that origin, so point that case at the VPS.
function agentOrigin() {
  if (typeof window === "undefined") return "";
  return /(^|\.)web\.app$|(^|\.)firebaseapp\.com$/.test(window.location.hostname)
    ? "https://whatanagent.duckdns.org"
    : "";
}

// The store key the e-commerce agent expects (its public domain, never a myshopify
// host). The binding is the best source; the page query is the fallback.
function siteKey() {
  if (typeof window === "undefined") return "";
  const key = (window.OT_BINDING && window.OT_BINDING.key)
    || (window.OT && window.OT.site)
    || "";
  return String(key).trim().toLowerCase().replace(/^www\./, "");
}

/**
 * Tiny gear in front of a product name. Opens that product's Edit form inside this
 * website's AI Brands Agent (Store Inventory Summary), where the Shopify-aware form
 * can change the name, price, compare-at price, quantity and tax.
 *
 * Only a product linked during a sync carries a websiteProductId, so a stock-only
 * item (not sold on the website yet) has nothing to open and shows no gear.
 */
export default function WebsiteEditButton({ product }) {
  const id = product && product.websiteProductId ? String(product.websiteProductId) : "";
  const site = siteKey();
  if (!id || !site) return null;

  const href = `${agentOrigin()}/ecommerce/s/${encodeURIComponent(site)}?editProduct=${encodeURIComponent(id)}`;
  const label = "Edit this product in the AI Brands Agent (name, price, quantity)";

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      onClick={(event) => event.stopPropagation()}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: 18,
        height: 18,
        marginRight: 6,
        borderRadius: 4,
        border: "1px solid #d8c9ef",
        background: "#f7f3fd",
        color: "#7c3aed",
        verticalAlign: "middle",
        textDecoration: "none",
        flex: "0 0 auto",
      }}
    >
      <FaCog size={10} />
    </a>
  );
}
