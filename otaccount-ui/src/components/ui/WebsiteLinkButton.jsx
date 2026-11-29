import { useState } from "react";
import { FaGlobe } from "react-icons/fa";

// Where the shop lives. The page is opened as
//   /otaccount/?site=brandspoint.ae&name=…&url=https://brandspoint.ae
// so the query is the best source; the binding is the fallback after a reload.
function siteBase() {
  if (typeof window === "undefined") return "";
  const raw = (window.OT_BINDING && window.OT_BINDING.url)
    || (window.OT && window.OT.url)
    || "";
  const value = raw || (window.OT && window.OT.site ? "https://" + window.OT.site : "");
  if (!value) return "";
  return (/^https?:\/\//i.test(value) ? value : "https://" + value).replace(/\/+$/, "");
}

/**
 * Tiny globe in front of a product name. Opens the product page on the live
 * website in a new tab.
 *
 * The URL is written into the OTACCOUNT item during a sync (websiteUrl /
 * websiteHandle). Items synced before that only carry websiteProductId, so the
 * handle is resolved through the store API on first click and cached for the
 * rest of the session.
 */
export default function WebsiteLinkButton({ product }) {
  const [busy, setBusy] = useState(false);
  const [resolved, setResolved] = useState("");

  const base = siteBase();
  const handle = product?.websiteHandle || product?.handle || "";
  const knownUrl = resolved
    || product?.websiteUrl
    || (base && handle ? `${base}/products/${encodeURIComponent(handle)}` : "");
  const canResolve = !!product?.websiteProductId && !!base;

  if (!knownUrl && !canResolve) return null;

  const label = "Open this product on the website";

  async function resolveUrl() {
    if (!canResolve || !window.OT?.connectivity?.store) return "";
    try {
      const data = await window.OT.connectivity.store(`products/${encodeURIComponent(product.websiteProductId)}`);
      const liveHandle = data?.product?.handle;
      if (!liveHandle) return "";
      const url = `${base}/products/${encodeURIComponent(liveHandle)}`;
      setResolved(url);
      return url;
    } catch {
      return "";
    }
  }

  async function openProduct(event) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    let target = knownUrl;
    if (!target) {
      setBusy(true);
      try { target = await resolveUrl(); } finally { setBusy(false); }
    }
    // Last resort: the shop's own search, so the button never looks dead.
    if (!target) {
      const query = product?.sku || product?.name || "";
      if (query) target = `${base}/search?q=${encodeURIComponent(query)}`;
    }
    if (target) window.open(target, "_blank", "noopener,noreferrer");
  }

  const style = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    marginRight: 6,
    borderRadius: 4,
    border: "1px solid #cfd8dc",
    background: "#f4f8f6",
    color: "#008060",
    cursor: busy ? "wait" : "pointer",
    opacity: busy ? 0.5 : 1,
    verticalAlign: "middle",
    textDecoration: "none",
    flex: "0 0 auto",
  };

  if (knownUrl) {
    return (
      <a
        href={knownUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={label}
        aria-label={label}
        onClick={(event) => event.stopPropagation()}
        style={style}
      >
        <FaGlobe size={10} />
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={openProduct}
      title={label}
      aria-label={label}
      disabled={busy}
      style={style}
    >
      <FaGlobe size={10} />
    </button>
  );
}
