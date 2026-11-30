import { useCallback, useEffect, useMemo, useState } from "react";
import { deleteDoc, doc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { useData } from "../../context/DataContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import InventorySyncPanel from "../connectivity/InventorySyncPanel";
import { linkLocalProducts, summarisePush } from "../../connectivity/syncToWebsite";

const cleanName = (value) => String(value || "")
  .toLowerCase()
  .replace(/&amp;/g, "and")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

export default function ConnectivitySettingsModal({ isOpen, onClose }) {
  const { products: localProducts, appId, dataScopeId } = useData();
  const { showMessageBox } = useMessageBox();
  const [tab, setTab] = useState("agent");
  const [status, setStatus] = useState(null);
  const [apiInfo, setApiInfo] = useState(null);
  const [pwaName, setPwaName] = useState("");
  const [websiteProducts, setWebsiteProducts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [inventoryChecked, setInventoryChecked] = useState(false);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [editCatalogQuery, setEditCatalogQuery] = useState("");
  const [editCatalogResults, setEditCatalogResults] = useState([]);
  const [editCatalogBusy, setEditCatalogBusy] = useState(false);

  const localByName = useMemo(() => {
    const map = new Map();
    for (const product of localProducts || []) map.set(cleanName(product.name), product);
    return map;
  }, [localProducts]);

  const comparison = useMemo(() => websiteProducts.map((web) => {
    const local = localByName.get(cleanName(web.title)) || null;
    return {
      ...web,
      local,
      nameMatches: !!local && cleanName(local.name) === cleanName(web.title),
      quantityMatches: !!local && Number(local.stock || 0) === Number(web.quantity || 0),
    };
  }), [websiteProducts, localByName]);

  const matched = comparison.filter((row) => row.local);
  const mismatched = matched.filter((row) => !row.quantityMatches || !row.nameMatches);

  // What the next push would actually change, counted the same way the sync does.
  const pushSummary = useMemo(() => summarisePush(localProducts || []), [localProducts]);
  const filtered = comparison.filter((row) => {
    const q = search.toLowerCase();
    return !q || row.title.toLowerCase().includes(q) || row.sku.toLowerCase().includes(q);
  });

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await window.OT.connectivity.status());
    } catch (error) {
      showMessageBox("Connection Check Failed", error.message);
    } finally {
      setLoading(false);
    }
  }, [showMessageBox]);

  useEffect(() => {
    if (isOpen) loadStatus();
  }, [isOpen, loadStatus]);

  useEffect(() => {
    if (status?.binding) setPwaName(status.binding.pwaName || "");
  }, [status]);

  // The catalogue is what the server will actually forward. Showing it here means an
  // operator can see every store operation before using one, instead of guessing.
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    window.OT.connectivity.apis()
      .then((info) => { if (live) setApiInfo(info); })
      .catch(() => { if (live) setApiInfo(null); });
    return () => { live = false; };
  }, [isOpen]);

  async function savePwaName() {
    const name = pwaName.trim();
    if (!/^[A-Za-z0-9 .&_-]{2,16}$/.test(name)) {
      showMessageBox("Invalid app name", "Use 2–16 letters, numbers, spaces or . & _ -");
      return;
    }
    setLoading(true);
    try {
      await window.OT.connectivity.setPwaName(name);
      await loadStatus();
      showMessageBox("App name saved", `"${name}" will appear under the home-screen icon. Reload this page, then update or reinstall the app if it is already installed.`);
    } catch (error) {
      showMessageBox("Could not save", error.message);
    } finally {
      setLoading(false);
    }
  }

  async function connectAgent() {
    setLoading(true);
    try {
      const result = await window.OT.connectivity.connect();
      await loadStatus();
      showMessageBox("Connected", `Shopify AI Brands Agent connected successfully. ${result.products} live products are available.`);
      setTab("inventory");
    } catch (error) {
      showMessageBox("Connection Failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  async function checkInventory(refresh = true) {
    setLoading(true);
    try {
      const result = await window.OT.connectivity.products(refresh);
      setWebsiteProducts(result.products || []);
      setInventoryChecked(true);
      setTab("inventory");
    } catch (error) {
      showMessageBox("Inventory Check Failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  async function linkWebsiteProducts() {
    setLoading(true);
    try {
      const list = await window.OT.connectivity.products(true);
      const website = list.products || [];
      setWebsiteProducts(website);
      const base = (typeof window !== "undefined" && (
        window.OT_BINDING?.url
        || window.OT?.url
        || (window.OT?.site ? "https://" + window.OT.site : "")
      )) || "";
      const result = await linkLocalProducts({
        appId, scope: dataScopeId, localProducts, websiteProducts: website, siteBase: base,
      });
      let media = null;
      try { media = await window.OT.connectivity.backfillMedia(); } catch { media = null; }
      showMessageBox(
        "Link check finished",
        `${result.linked.length} product(s) linked by SKU or exact name · ${result.unmatched.length} still unmatched`
        + (result.failed.length ? ` · ${result.failed.length} failed (${result.failed[0].error})` : "")
        + (media ? ` · ${media.images || 0} image(s), ${media.links || 0} link(s) filled` : "")
        + ". Unmatched items can be added from the Solution Centre, then their quantity sent.",
      );
    } catch (error) {
      showMessageBox("Linking failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  async function searchEditCatalog() {
    setEditCatalogBusy(true);
    try {
      const response = await fetch(`/api/catalog/cosmetics?q=${encodeURIComponent(editCatalogQuery)}&limit=6`);
      const data = await response.json();
      setEditCatalogResults(Array.isArray(data.products) ? data.products : []);
    } catch (error) {
      showMessageBox("Catalogue unavailable", error.message);
    } finally {
      setEditCatalogBusy(false);
    }
  }

  // A website product whose name is wrong can be queued for the cosmetics-assisted
  // rename instead of being retyped from memory.
  async function moveToSolutionCentre(web) {
    if (!appId || !dataScopeId) return showMessageBox("Not signed in", "Open this after signing in.");
    const id = `sol-rename-${web.id}`;
    try {
      await setDoc(doc(db, `artifacts/${appId}/users/${dataScopeId}/solutionCentre`, id), {
        id,
        reason: "rename",
        detail: "The website name needs correcting — use the cosmetics database or type the right name.",
        name: web.title,
        sku: web.sku || "",
        qty: Number(web.quantity) || 0,
        price: web.price !== null && web.price !== undefined && web.price !== "" ? Number(web.price) : null,
        websiteProductId: String(web.id),
        websiteVariantId: web.variantId ? String(web.variantId) : null,
        websiteTitle: web.title,
        createdAt: new Date().toISOString(),
        status: "open",
      });
      window.dispatchEvent(new CustomEvent("ot-solution-updated"));
      showMessageBox("Sent to Solution Centre", `“${web.title}” is waiting in Stock Sync → Solution Centre. Choose “Fix name with cosmetics…” there.`);
    } catch (error) {
      showMessageBox("Could not send", error.message);
    }
  }

  async function saveCorrection() {
    if (!editing) return;
    const quantity = Number(editing.quantity);
    if (!editing.title.trim() || !Number.isInteger(quantity) || quantity < 0) {
      showMessageBox("Invalid Values", "Enter a product name and a non-negative whole stock quantity.");
      return;
    }
    const rawPrice = String(editing.price ?? "").trim();
    const price = rawPrice === "" ? undefined : Number(rawPrice);
    if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
      showMessageBox("Invalid Price", "Enter a price of zero or more, or leave it empty to keep the current price.");
      return;
    }
    setLoading(true);
    try {
      await window.OT.connectivity.updateProduct({
        productId: editing.id,
        variantId: editing.variantId,
        title: editing.title.trim(),
        quantity,
        ...(price !== undefined ? { price: price.toFixed(2) } : {}),
      });
      // Keep the matched OTACCOUNT item aligned with the live website. Shopify is
      // updated first; a local failure is reported rather than pretending both saved.
      if (editing.local && dataScopeId) {
        await updateDoc(doc(db, `artifacts/${appId}/users/${dataScopeId}/products`, editing.local.id), {
          name: editing.title.trim(),
          stock: quantity,
          ...(price !== undefined ? { price } : {}),
          websiteProductId: editing.id,
          websiteVariantId: editing.variantId,
          websiteSyncedAt: new Date().toISOString(),
        });
      }
      setWebsiteProducts((rows) => rows.map((row) => row.id === editing.id
        ? { ...row, title: editing.title.trim(), quantity, ...(price !== undefined ? { price: price.toFixed(2) } : {}) }
        : row));
      // A name that was sent to the Solution Centre is done now.
      if (appId && dataScopeId) {
        try {
          await deleteDoc(doc(db, `artifacts/${appId}/users/${dataScopeId}/solutionCentre`, `sol-rename-${editing.id}`));
          window.dispatchEvent(new CustomEvent("ot-solution-updated"));
        } catch { /* the record may not exist */ }
      }
      setEditing(null);
      showMessageBox("Updated Everywhere", "Product name, stock quantity and price were updated on the live Shopify website and the matched OTACCOUNT item.");
    } catch (error) {
      showMessageBox("Update Failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  if (!isOpen) return null;
  const connected = !!status?.agent?.connected;

  return (
    <div className="modal-overlay" onClick={onClose} style={{ alignItems: "flex-start" }}>
      <div className="modal-content" onClick={(event) => event.stopPropagation()} style={{
        width: "100vw", height: "100vh", maxWidth: "none", maxHeight: "none",
        borderRadius: 0, margin: 0, overflowY: "auto", padding: "24px",
      }}>
        <button className="modal-close-btn" onClick={onClose}>&times;</button>
        <h2 style={{ marginTop: 0 }}>🔗 Connectivity Settings</h2>
        <p style={{ color: "#607d8b" }}>Connect OTACCOUNT to the Shopify AI Brands Agent, verify live inventory, and safely correct website stock.</p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12, margin: "20px 0" }}>
          {[
            ["agent", "1", "Shopify AI Brands Agent", connected ? "Connected" : "Required first"],
            ["inventory", "2", "Website Inventory", inventoryChecked ? "Checked" : "Check after step 1"],
            ["correct", "3", "Show & Correct Stock", inventoryChecked ? "Ready" : "Check inventory first"],
          ].map(([key, number, label, note]) => (
            <button key={key} className={`btn ${tab === key ? "btn-success" : "btn-secondary"}`}
              disabled={(key !== "agent" && !connected) || (key === "correct" && !inventoryChecked)}
              onClick={() => setTab(key)} style={{ padding: 16, textAlign: "left" }}>
              <strong>{number}. {label}</strong><br /><small>{note}</small>
            </button>
          ))}
        </div>

        {tab === "agent" && (
          <section style={{ border: "1px solid #dfe7e3", borderRadius: 12, padding: 20 }}>
            <h3>🤖 Connect with Shopify AI Brands Agent</h3>
            <p>This secure server-to-server connection unlocks the existing agent’s Shopify products, inventory, orders, customers, SEO, ads, Merchant and social controls. Credentials remain on the VPS and are never sent to this browser.</p>
            <div style={{ background: connected ? "#e8f5e9" : "#fff8e1", borderRadius: 8, padding: 14, marginBottom: 16 }}>
              <strong>{connected ? "✅ Fully connected" : status?.agent?.available ? "🟡 Agent available — verification required" : "🔴 Agent unavailable"}</strong><br />
              Store: {status?.agent?.storeUrl || "Not configured"}<br />
              AI: Gemini {status?.agent?.ai?.gemini ? "✅" : "❌"} · DeepSeek {status?.agent?.ai?.deepseek ? "✅" : "❌"}<br />
              Website owner: {status?.ownership?.ownerEmail || "No owner account yet"} {status?.ownership?.canManage ? "✅" : ""}
            </div>
            {!status?.ownership?.canManage && <p style={{ color: "#c62828" }}>Sign in with this website’s first OTACCOUNT owner account to manage the live connection.</p>}
            <button className="btn btn-success" onClick={connectAgent} disabled={loading || connected || !status?.ownership?.canManage}>
              {loading ? "Verifying live Shopify access..." : connected ? "Connected" : "Connect & Verify Agent"}
            </button>

            <div style={{ marginTop: 18, borderTop: "1px solid #dfe7e3", paddingTop: 16 }}>
              <h4 style={{ margin: 0 }}>📱 Home-screen app name</h4>
              <p style={{ margin: "4px 0 10px", fontSize: ".85rem", color: "#607d8b" }}>
                One phone can keep several OTACCOUNT apps. Give each shop its own name — for example <strong>BRANDSACC</strong> for brandspoint.ae.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  className="form-input"
                  value={pwaName}
                  onChange={(event) => setPwaName(event.target.value)}
                  placeholder="e.g. BRANDSACC"
                  maxLength={16}
                  style={{ maxWidth: 220 }}
                />
                <button className="btn btn-secondary" onClick={savePwaName} disabled={loading || !status?.ownership?.canManage}>
                  Save app name
                </button>
                <span style={{ fontSize: ".78rem", color: "#607d8b" }}>
                  {status?.binding?.pwaName ? `Current: ${status.binding.pwaName}` : "Not set — derived from the website name"}
                </span>
              </div>
            </div>

            {apiInfo && (
              <div style={{ marginTop: 20, borderTop: "1px solid #dfe7e3", paddingTop: 16 }}>
                <h4 style={{ margin: 0 }}>🔌 Store APIs available to OTACCOUNT</h4>
                <p style={{ fontSize: ".85rem", color: "#607d8b", margin: "4px 0 10px" }}>
                  {apiInfo.counts.total} operations · {apiInfo.counts.read} read · {apiInfo.counts.write} write
                  {apiInfo.agent?.available ? " · live agent reachable" : " · live agent not reachable yet"}
                </p>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                  {apiInfo.counts.categories.map((category) => (
                    <span key={category} style={{ background: "#eef2f7", borderRadius: 999, padding: "2px 10px", fontSize: ".75rem" }}>
                      {category}
                    </span>
                  ))}
                </div>
                <details>
                  <summary style={{ cursor: "pointer", fontSize: ".85rem" }}>Show every endpoint</summary>
                  <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: ".8rem" }}>
                    {apiInfo.apis.map((api) => (
                      <li key={`${api.method} ${api.path}`}>
                        <code>{api.method} {api.path}</code> — {api.description}{api.write ? " (owner only)" : ""}
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            )}
          </section>
        )}

        {tab === "inventory" && (
          <section style={{ border: "1px solid #dfe7e3", borderRadius: 12, padding: 20 }}>
            <h3>📦 Connect with Website Inventory Stock & Quantity</h3>
            <p>This performs a second independent check: it reads the current live website catalogue and compares names and quantities against OTACCOUNT.</p>
            <button className="btn btn-success" onClick={() => checkInventory(true)} disabled={loading}>
              {loading ? "Checking live website inventory..." : inventoryChecked ? "Recheck Website Inventory" : "Check Website Inventory Connection"}
            </button>
            {inventoryChecked && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 10, marginTop: 18 }}>
                <div className="stat-card"><b>{websiteProducts.length}</b><br />Website products</div>
                <div className="stat-card"><b>{localProducts.length}</b><br />OTACCOUNT products</div>
                <div className="stat-card"><b>{matched.length}</b><br />Name matches</div>
                <div className="stat-card"><b>{mismatched.length}</b><br />Need correction</div>
              </div>
            )}
            {inventoryChecked && <button className="btn" style={{ marginTop: 16 }} onClick={() => setTab("correct")}>Open Stock Correction →</button>}
          </section>
        )}

        {tab === "correct" && (
          <section style={{ border: "1px solid #dfe7e3", borderRadius: 12, padding: 20 }}>
            <h3 style={{ marginTop: 0 }}>🎯 Ready to send to the website</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 10, marginBottom: 14 }}>
              <div className="stat-card"><b>{pushSummary.total}</b><br />OTACCOUNT products</div>
              <div className="stat-card"><b>{pushSummary.linked}</b><br />Linked to website</div>
              <div className="stat-card"><b>{pushSummary.linkedStock}</b><br />Units to send</div>
              <div className="stat-card"><b>{pushSummary.unlinked}</b><br />Not linked</div>
            </div>
            {pushSummary.unlinked > 0 && (
              <div style={{ border: "1px solid #ffe0b2", background: "#fff8e1", borderRadius: 10, padding: 12, marginBottom: 14, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontSize: ".85rem", color: "#8d6e00" }}>
                  <strong>{pushSummary.unlinked}</strong> product(s) carrying <strong>{pushSummary.unlinkedStock}</strong> unit(s) have no website link, so their quantity cannot be sent.
                </span>
                <button className="btn btn-secondary" onClick={linkWebsiteProducts} disabled={loading}>
                  {loading ? "Linking…" : "🔗 Link to website"}
                </button>
              </div>
            )}
            {pushSummary.linked > 0 && (
              <p style={{ margin: "0 0 14px", fontSize: ".83rem", color: "#1b5e20" }}>
                The sync button in the stock list will ask for confirmation before writing these {pushSummary.linked} product(s) / {pushSummary.linkedStock} unit(s).
              </p>
            )}
            <InventorySyncPanel websiteProducts={websiteProducts} onWebsiteProducts={setWebsiteProducts} />
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div><h3 style={{ margin: 0 }}>✏️ Show and Correct Stock & Quantity</h3><p>Viewing is always safe. Press Edit only when a correction is needed.</p></div>
              <input className="form-input" placeholder="Search name or SKU..." value={search} onChange={(event) => setSearch(event.target.value)} style={{ maxWidth: 320 }} />
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr><th>Website Product</th><th>SKU</th><th>Website Qty</th><th>Website Price</th><th>OTACCOUNT Qty</th><th>Match</th><th>Action</th></tr></thead>
                <tbody>{filtered.map((row) => (
                  <tr key={row.id} style={{ borderTop: "1px solid #e5e7eb" }}>
                    <td style={{ padding: 10 }}>{row.title}</td><td>{row.sku || "—"}</td><td>{row.quantity}</td>
                    <td>{row.price ? `AED ${Number(row.price).toFixed(2)}` : "—"}</td>
                    <td>{row.local ? row.local.stock : "Not matched"}</td>
                    <td>{row.local && row.quantityMatches ? "✅" : "⚠️"}</td>
                    <td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        className="btn btn-secondary"
                        onClick={() => { setEditing({ ...row }); setEditCatalogQuery(row.title); setEditCatalogResults([]); }}
                      >
                        View / Edit
                      </button>
                      <button
                        className="btn btn-secondary"
                        title="Send this product to the Solution Centre to fix its name with the cosmetics database"
                        onClick={() => moveToSolutionCentre(row)}
                      >
                        🧩 Fix name
                      </button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </section>
        )}

        {editing && (
          <div className="message-box-overlay" style={{ display: "flex", zIndex: 12000 }}>
            <div className="message-box" style={{ width: "min(520px, 94vw)" }}>
              <h3>Correct Website Product</h3>
              <div style={{ border: "1px solid #e0e7ef", borderRadius: 8, padding: 10, background: "#f7fafc", marginBottom: 12 }}>
                <strong style={{ fontSize: ".82rem" }}>🧪 From the cosmetics database</strong>
                <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                  <input
                    className="form-input"
                    placeholder="Search the correct name…"
                    value={editCatalogQuery}
                    onChange={(event) => setEditCatalogQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        searchEditCatalog();
                      }
                    }}
                    style={{ flex: 1 }}
                  />
                  <button type="button" className="btn btn-secondary" onClick={searchEditCatalog} disabled={editCatalogBusy}>
                    {editCatalogBusy ? "…" : "Search"}
                  </button>
                </div>
                {editCatalogResults.length > 0 && (
                  <div style={{ display: "grid", gap: 4, marginTop: 6, maxHeight: 160, overflowY: "auto" }}>
                    {editCatalogResults.map((item) => (
                      <button
                        key={item.handle}
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => {
                          setEditing((current) => current ? ({ ...current, title: item.title }) : current);
                          setEditCatalogResults([]);
                        }}
                        style={{ textAlign: "left", fontSize: ".82rem" }}
                      >
                        {item.title}{item.skus?.[0] ? ` · SKU ${item.skus[0]}` : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <label>Product Name</label>
              <input className="form-input" value={editing.title} onChange={(event) => setEditing({ ...editing, title: event.target.value })} />
              <label style={{ marginTop: 12, display: "block" }}>Stock Quantity</label>
              <input className="form-input" type="number" min="0" step="1" value={editing.quantity} onChange={(event) => setEditing({ ...editing, quantity: event.target.value })} />
              <label style={{ marginTop: 12, display: "block" }}>Price (AED)</label>
              <input className="form-input" type="number" min="0" step="0.01" value={editing.price ?? ""} onChange={(event) => setEditing({ ...editing, price: event.target.value })} />
              <p style={{ fontSize: ".82rem", color: "#607d8b" }}>{editing.local ? "A matching OTACCOUNT product was found and will also be updated." : "No exact OTACCOUNT name match was found. This update will change Shopify only."}</p>
              <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
                <button className="btn btn-success" onClick={saveCorrection} disabled={loading}>{loading ? "Updating..." : "Update Website Now"}</button>
                <button className="btn btn-secondary" onClick={() => setEditing(null)} disabled={loading}>Cancel</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
