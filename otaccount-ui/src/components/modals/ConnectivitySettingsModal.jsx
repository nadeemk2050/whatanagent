import { useCallback, useEffect, useMemo, useState } from "react";
import { deleteDoc, doc, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { usePermissions } from "../../context/PermissionsContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import InventorySyncPanel from "../connectivity/InventorySyncPanel";
import { linkLocalProducts, pushLocalProducts, summarisePush } from "../../connectivity/syncToWebsite";
import { compareInventories, buildWebsiteSeedDocs } from "../../connectivity/inventorySync";
import { logProductActivity } from "../../connectivity/productLog";

const NEAR_LABEL = {
  spacing: "Space or punctuation only",
  spelling: "Spelling difference",
  digits: "Size / number differs",
};

const cleanName = (value) => String(value || "")
  .toLowerCase()
  .replace(/&amp;/g, "and")
  .replace(/[^a-z0-9]+/g, " ")
  .trim();

const cleanSku = (value) => String(value || "").trim().toUpperCase();

export default function ConnectivitySettingsModal({ isOpen, onClose }) {
  const { products: localProducts, appId, dataScopeId } = useData();
  const { userProfile } = useAuth();
  const { can } = usePermissions();
  const { showMessageBox } = useMessageBox();
  const canOverride = can("stock.override");
  const actorName = (userProfile?.name && userProfile.name.trim() !== "")
    ? userProfile.name
    : (userProfile?.email || "Unknown");
  const [tab, setTab] = useState("agent");
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState(null);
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
  const [report, setReport] = useState(null);
  const [compareBusy, setCompareBusy] = useState(false);

  const websiteIndex = useMemo(() => {
    const bySku = new Map();
    const byName = new Map();
    const byId = new Map();
    for (const web of websiteProducts || []) {
      byId.set(String(web.id), web);
      const sku = cleanSku(web.sku);
      if (sku && !bySku.has(sku)) bySku.set(sku, web);
      const name = cleanName(web.title);
      if (name && !byName.has(name)) byName.set(name, web);
    }
    return { bySku, byName, byId };
  }, [websiteProducts]);

  // A local product maps to exactly one website product: an explicit stored link
  // first, then SKU, then the exact cleaned name. Quantities are only ever compared
  // across a confident match — never a guess.
  const localLinks = useMemo(() => {
    const map = new Map();
    for (const product of localProducts || []) {
      const explicit = product.websiteProductId && websiteIndex.byId.get(String(product.websiteProductId));
      if (explicit) { map.set(product.id, explicit); continue; }
      const sku = cleanSku(product.sku);
      const match = (sku && websiteIndex.bySku.get(sku)) || websiteIndex.byName.get(cleanName(product.name)) || null;
      if (match) map.set(product.id, match);
    }
    return map;
  }, [localProducts, websiteIndex]);

  const comparison = useMemo(() => {
    const localByWebsite = new Map();
    // Explicitly linked products always win a website product over a name match.
    const ordered = [...(localProducts || [])].sort((a, b) => (b.websiteProductId ? 1 : 0) - (a.websiteProductId ? 1 : 0));
    for (const product of ordered) {
      const web = localLinks.get(product.id);
      const key = web ? String(web.id) : "";
      if (key && !localByWebsite.has(key)) localByWebsite.set(key, product);
    }
    return (websiteProducts || []).map((web) => {
      const local = localByWebsite.get(String(web.id)) || null;
      return {
        ...web,
        local,
        nameMatches: !!local,
        quantityMatches: !!local && Number(local.stock || 0) === Number(web.quantity || 0),
      };
    });
  }, [websiteProducts, localProducts, localLinks]);

  const matched = comparison.filter((row) => row.local);
  const mismatched = matched.filter((row) => !row.quantityMatches);
  const unmatchedLocal = useMemo(() => (localProducts || []).filter((product) => !localLinks.has(product.id)), [localProducts, localLinks]);
  const matchedUnits = matched.reduce((sum, row) => sum + (Number(row.local.stock) || 0), 0);

  // What the next push would actually change for products that are already linked,
  // counted the same way the stock-list sync counts them.
  const pushSummary = useMemo(() => summarisePush(localProducts || []), [localProducts]);
  const filtered = comparison.filter((row) => {
    const q = search.toLowerCase();
    return !q || row.title.toLowerCase().includes(q) || row.sku.toLowerCase().includes(q);
  });

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const next = await window.OT.connectivity.status();
      setStatus(next);
      setStatusError(null);
      return next;
    } catch (error) {
      // A website whose store is not in the agent yet is a setup state, not a crash.
      // Keeping it on screen (and not reopening a message box) also stops the old
      // retry loop that fired one error per render while the 409 lasted.
      setStatus(null);
      setStatusError(error);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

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
    const site = status?.binding?.key || window.OT?.site || "this website";
    const email = status?.ownership?.ownerEmail || userProfile?.email || "this account";
    const already = !!status?.agent?.connected;
    showMessageBox(
      already ? "Re-verify the live connection?" : "Permanently connect this account?",
      already
        ? `Check that ${site} still answers the Shopify AI Brands Agent for ${email}? The connection is already saved on the server, so it stays live after you sign out or close the app.`
        : `Connect ${email} to ${site}? The live Shopify connection is saved on the server for this website, so it stays connected after you sign out or close the app.`,
      "confirm",
      async () => {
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
    );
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

  function askOverrideWebsite() {
    if (!matched.length) {
      return showMessageBox("Nothing matched", "No OTACCOUNT product matches a website product by SKU or exact name yet. Use the Link button or the Solution Centre first.");
    }
    showMessageBox(
      "Override website quantities?",
      `Yes: ${matched.length} matched product(s) will receive their OTACCOUNT quantity — ${matchedUnits} unit(s) in total. Names and prices are not changed.`
      + (unmatchedLocal.length ? ` ${unmatchedLocal.length} unmatched item(s) are skipped and can be sent to the Solution Centre.` : ""),
      "confirm",
      runOverrideWebsite,
    );
  }

  async function runOverrideWebsite() {
    if (!appId || !dataScopeId) return showMessageBox("Not signed in", "Sign in before updating the website.");
    setLoading(true);
    try {
      const base = (typeof window !== "undefined" && (
        window.OT_BINDING?.url
        || window.OT?.url
        || (window.OT?.site ? "https://" + window.OT.site : "")
      )) || "";
      // Storing the link first turns a name-matched item into a product that can
      // actually be written to; then every matched quantity is sent as an absolute value.
      const link = await linkLocalProducts({
        appId, scope: dataScopeId, localProducts, websiteProducts, siteBase: base,
      });
      const results = await pushLocalProducts({
        appId, scope: dataScopeId, productIds: matched.map((row) => row.local.id), fields: ["stock"],
      });
      const stockByName = new Map(matched.map((row) => [row.local.name, Number(row.local.stock) || 0]));
      const units = results.updated.reduce((sum, name) => sum + (stockByName.get(name) || 0), 0);
      const fresh = await window.OT.connectivity.products(true);
      setWebsiteProducts(fresh.products || []);
      showMessageBox(
        "Website updated",
        results.updated.length
          ? `${results.updated.length} product(s), ${units} unit(s) overridden from OTACCOUNT.`
            + (link.linked.length ? ` ${link.linked.length} newly linked.` : "")
            + (results.failed.length ? ` ${results.failed.length} failed (${results.failed[0].error}).` : "")
          : `No quantities were written.${results.failed.length ? ` ${results.failed.length} failed: ${results.failed[0].error}.` : " Link or match the items first."}`,
      );
    } catch (error) {
      showMessageBox("Override failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  // Password-gated wipe of the stock side only. Team members, roles, settings and
  // the website connection are never part of the paths sent below.
  function askCleanStock() {
    const password = window.prompt("Enter the clean password to delete all OTACCOUNT stock data");
    if (password === null) return;
    showMessageBox(
      "Clean OTACCOUNT stock?",
      "Every product, purchase invoice, sales voucher, sales order and pending sync note is deleted. "
      + "Team members, roles, settings and the website connection stay untouched. "
      + "A backup is saved on the server first. Continue?",
      "confirm",
      () => runCleanStock(password.trim()),
      null,
      false,
    );
  }

  async function runCleanStock(password) {
    if (!appId || !dataScopeId) return showMessageBox("Not signed in", "Sign in before cleaning stock.");
    if (!password) return showMessageBox("Password required", "Type the clean password.");
    setLoading(true);
    try {
      const paths = ["products", "purchaseInvoices", "salesVouchers", "salesOrders", "solutionCentre"]
        .map((name) => `artifacts/${appId}/users/${dataScopeId}/${name}`);
      const result = await window.OT.cleanStock(password, paths);
      if (!result.removed) {
        return showMessageBox(
          "Nothing removed",
          "The server found no stock records in this workspace. Check that you are signed in to the account that owns the data.",
        );
      }
      setReport(null);
      setWebsiteProducts([]);
      setInventoryChecked(false);
      showMessageBox(
        "OTACCOUNT cleaned",
        `${result.removed} record(s) removed. Team members, roles and settings were not touched.`,
        "alert",
        () => window.location.reload(),
      );
    } catch (error) {
      showMessageBox("Clean failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  // The reverse of the button above: throw away the OTACCOUNT side and rebuild it
  // from the live website, with one opening purchase invoice per in-stock item.
  function askOverrideOtaccount() {
    showMessageBox(
      "Override OTACCOUNT from website?",
      "This DELETES every product, purchase invoice, sales voucher and sales order in OTACCOUNT, then rebuilds the catalogue from the live website. "
      + "In-stock items get one opening purchase invoice each, with the website price as the sell price. "
      + "A backup of the current data is saved on the server first. Continue?",
      "confirm",
      runOverrideOtaccount,
      null,
      false,
    );
  }

  async function runOverrideOtaccount() {
    if (!appId || !dataScopeId) return showMessageBox("Not signed in", "Sign in before overriding stock.");
    setLoading(true);
    try {
      const list = await window.OT.connectivity.products(true);
      const website = list.products || [];
      if (!website.length) return showMessageBox("Nothing to import", "The connected website returned no products.");
      const base = (typeof window !== "undefined" && (
        window.OT_BINDING?.url
        || window.OT?.url
        || (window.OT?.site ? "https://" + window.OT.site : "")
      )) || "";
      const date = new Date().toISOString().slice(0, 10);
      const { docs, created, invoices } = buildWebsiteSeedDocs({
        websiteProducts: website,
        localProducts: [],
        appId,
        scope: dataScopeId,
        date,
        createInvoices: true,
        actor: userProfile?.name || "OTACCOUNT",
        siteBase: base,
      });
      const paths = ["products", "purchaseInvoices", "salesVouchers", "salesOrders", "solutionCentre"]
        .map((name) => `artifacts/${appId}/users/${dataScopeId}/${name}`);
      await window.OT.overrideStock(docs, paths);
      const fresh = await window.OT.connectivity.products(true);
      setWebsiteProducts(fresh.products || []);
      setInventoryChecked(true);
      showMessageBox(
        "OTACCOUNT rebuilt",
        `${created} product(s) created with ${invoices} opening purchase invoice(s) dated ${date}.`,
        "alert",
        () => window.location.reload(),
      );
    } catch (error) {
      showMessageBox("Override failed", error.message);
    } finally {
      setLoading(false);
    }
  }

  // Anything that does not share a SKU or exact name with the website goes to the
  // Solution Centre, where it can be linked, renamed from the cosmetics database,
  // or added as a new website product.
  async function sendUnmatchedToSolutionCentre() {
    if (!unmatchedLocal.length) return;
    if (!appId || !dataScopeId) return showMessageBox("Not signed in", "Sign in first.");
    const path = `artifacts/${appId}/users/${dataScopeId}/solutionCentre`;
    const records = unmatchedLocal.map((product) => ({
      id: `sol-local-${product.id}`,
      reason: "missing",
      detail: "No website product matches this name or SKU. Link it to an existing product, or add/rename it with the cosmetics database.",
      name: product.name || product.id,
      sku: product.sku || "",
      qty: Number(product.stock) || 0,
      price: product.price ?? null,
      websiteProductId: null,
      websiteVariantId: null,
      websiteTitle: "",
      source: "connectivity",
      createdAt: new Date().toISOString(),
      status: "open",
    }));
    setLoading(true);
    try {
      for (let index = 0; index < records.length; index += 40) {
        await Promise.all(records.slice(index, index + 40).map((record) => setDoc(doc(db, path, record.id), record)));
      }
      window.dispatchEvent(new CustomEvent("ot-solution-updated"));
      showMessageBox(
        "Sent to Solution Centre",
        `${records.length} product(s) queued. Open Stock Sync → Solution Centre to link each one to an existing website product or add it from the cosmetics database.`,
      );
    } catch (error) {
      showMessageBox("Could not send", error.message);
    } finally {
      setLoading(false);
    }
  }

  // Website vs OTACCOUNT report: exact names (with quantities), spacing/spelling/number
  // near duplicates, and what exists on one side only.
  async function compareWebsite() {
    setCompareBusy(true);
    try {
      let website = (websiteProducts || []).slice();
      if (!website.length) {
        const list = await window.OT.connectivity.products(true);
        website = list.products || [];
        setWebsiteProducts(website);
        setInventoryChecked(true);
      }
      setReport(compareInventories(localProducts || [], website));
    } catch (error) {
      showMessageBox("Comparison failed", error.message);
    } finally {
      setCompareBusy(false);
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
        await logProductActivity({
          appId, scope: dataScopeId, action: "updated",
          productId: editing.local.id, productName: editing.title.trim(), stock: quantity,
          fields: ["name", "stock", ...(price !== undefined ? ["price"] : [])], by: actorName,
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
  const autoConnected = !!status?.agent?.autoConnected;
  const storeLabel = status?.agent?.storeUrl || "the live store";

  return (
    <div className="modal-overlay" onClick={onClose} style={{ alignItems: "flex-start" }}>
      <div className="modal-content" onClick={(event) => event.stopPropagation()} style={{
        width: "100vw", height: "100vh", maxWidth: "none", maxHeight: "none",
        borderRadius: 0, margin: 0, overflowY: "auto", padding: "24px",
      }}>
        <button className="modal-close-btn" onClick={onClose}>&times;</button>
        <h2 style={{ marginTop: 0 }}>🔗 Connectivity Settings</h2>
        <p style={{ color: "#607d8b" }}>This website’s Shopify store connects automatically through the Workshop and is saved on the server. Use this panel to verify live inventory and safely correct website stock.</p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12, margin: "20px 0" }}>
          {[
            ["agent", "1", "Shopify AI Brands Agent", connected ? (autoConnected ? "Auto-connected" : "Connected") : statusError ? "Needs setup" : "Checking…"],
            ["inventory", "2", "Website Inventory", connected ? (inventoryChecked ? "Checked" : "Check now") : "After step 1"],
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
            <h3>🤖 Shopify AI Brands Agent</h3>
            <p>OTACCOUNT talks to the live Shopify AI Brands Agent on the server. Credentials stay on the VPS and are never sent to this browser.</p>

            {connected ? (
              <div style={{ background: "#e8f5e9", borderRadius: 8, padding: 14, marginBottom: 16 }}>
                <strong>✅ Fully connected{autoConnected ? " — automatically" : ""}</strong><br />
                Store: {storeLabel}<br />
                AI: Gemini {status?.agent?.ai?.gemini ? "✅" : "❌"} · DeepSeek {status?.agent?.ai?.deepseek ? "✅" : "❌"}<br />
                Website owner: {status?.ownership?.ownerEmail || "No owner account yet"} {status?.ownership?.canManage ? "✅" : ""}
                {status?.agent?.tokenReady === false && (
                  <p style={{ margin: "8px 0 0", fontSize: ".82rem", color: "#b26a00" }}>
                    ⚠️ The store is registered, but the agent has not obtained an Admin token yet. Check its credentials on the server.
                  </p>
                )}
                <p style={{ margin: "10px 0 0", fontSize: ".85rem", color: "#2e7d32" }}>
                  {autoConnected
                    ? "Saved on the server for this website. The installed app, every phone and every browser start connected — no pairing step and no long session to keep alive."
                    : "Saved on the server for this website, so it stays connected after you sign out or close the app."}
                </p>
              </div>
            ) : statusError ? (
              <div style={{ background: "#fff1f2", border: "1px solid #fecdd3", borderRadius: 8, padding: 14, marginBottom: 16 }}>
                <strong>🔴 This website’s store is not connected yet</strong>
                <p style={{ margin: "8px 0 0" }}>{statusError.message}</p>
                {statusError.hint && <p style={{ margin: "6px 0 0", fontSize: ".88rem" }}>{statusError.hint}</p>}
                {Array.isArray(statusError.steps) && statusError.steps.length > 0 && (
                  <ol style={{ margin: "10px 0 0 18px", fontSize: ".88rem", lineHeight: 1.7 }}>
                    {statusError.steps.map((step, index) => <li key={index}>{step}</li>)}
                  </ol>
                )}
                {Array.isArray(statusError.configuredStores) && statusError.configuredStores.length > 0 && (
                  <p style={{ margin: "10px 0 0", fontSize: ".82rem" }}>
                    The agent already serves: <strong>{statusError.configuredStores.join(", ")}</strong>
                  </p>
                )}
                <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={loadStatus} disabled={loading}>
                  {loading ? "Checking…" : "Check again"}
                </button>
              </div>
            ) : (
              <div style={{ background: "#fff8e1", borderRadius: 8, padding: 14, marginBottom: 16 }}>
                <strong>🟡 Checking the live connection…</strong>
              </div>
            )}

            {connected ? (
              <button className="btn btn-secondary" onClick={connectAgent} disabled={loading || !status?.ownership?.canManage}>
                {loading ? "Verifying live Shopify access..." : "Re-verify connection"}
              </button>
            ) : (!statusError && status) ? (
              <button className="btn btn-success" onClick={connectAgent} disabled={loading || !status?.ownership?.canManage}>
                {loading ? "Verifying live Shopify access..." : "Connect & Verify Agent"}
              </button>
            ) : null}

            {!connected && !statusError && status && !status.ownership?.canManage && (
              <p style={{ color: "#c62828" }}>Sign in with this website’s first OTACCOUNT owner account to manage the live connection.</p>
            )}
            {connected && !status?.ownership?.ownerEmail && (
              <p style={{ fontSize: ".82rem", color: "#8d6e00", marginTop: 10 }}>
                Live store data is available on every device. Create the first email account in this app to become the website owner who can send changes to the live store.
              </p>
            )}
            {connected && status?.ownership?.ownerEmail && !status?.ownership?.canManage && (
              <p style={{ fontSize: ".82rem", color: "#8d6e00", marginTop: 10 }}>
                Live store data is available on every device. Only this website’s OTACCOUNT owner ({status.ownership.ownerEmail}) can change the live store.
              </p>
            )}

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
                <div className="stat-card"><b>{matched.length}</b><br />Matched by SKU/name</div>
                <div className="stat-card"><b>{mismatched.length}</b><br />Need correction</div>
              </div>
            )}
            {inventoryChecked && (
              <div style={{ marginTop: 18, borderTop: "1px dashed #cfd8dc", paddingTop: 14 }}>
                <h4 style={{ margin: 0 }}>🔄 Override website quantities from OTACCOUNT</h4>
                <p style={{ margin: "4px 0 10px", fontSize: ".85rem", color: "#607d8b" }}>
                  Matched products (same SKU or exact name) receive the OTACCOUNT quantity. Names and prices are never changed. Anything unmatched is skipped.
                </p>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(120px, 1fr))", gap: 10, marginBottom: 10 }}>
                  <div className="stat-card"><b>{matched.length}</b><br />Matched · will override</div>
                  <div className="stat-card"><b>{matchedUnits}</b><br />Units to send</div>
                  <div className="stat-card"><b>{unmatchedLocal.length}</b><br />Unmatched</div>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-success" onClick={askOverrideWebsite} disabled={loading || !matched.length}>
                    Yes — override website quantities
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={() => showMessageBox("Website unchanged", "No quantity was written. OTACCOUNT keeps its data.")}
                    disabled={loading}
                  >
                    No
                  </button>
                  {unmatchedLocal.length > 0 && (
                    <button className="btn btn-secondary" onClick={sendUnmatchedToSolutionCentre} disabled={loading}>
                      🧩 Send {unmatchedLocal.length} unmatched to Solution Centre
                    </button>
                  )}
                </div>
                {unmatchedLocal.length > 0 && (
                  <p style={{ margin: "8px 0 0", fontSize: ".8rem", color: "#8d6e00" }}>
                    Unmatched items keep their OTACCOUNT quantity. In the Solution Centre you can link one to an existing website product or add/rename it with the cosmetics database. To correct a name already on the website, use 🧩 Fix name in the table below.
                  </p>
                )}
              </div>
            )}
            <div style={{ marginTop: 18, borderTop: "1px dashed #cfd8dc", paddingTop: 14 }}>
              <h4 style={{ margin: 0 }}>🔍 Compare website vs OTACCOUNTS</h4>
              <p style={{ margin: "4px 0 10px", fontSize: ".85rem", color: "#607d8b" }}>
                Finds names that are exactly the same (and compares their quantities), near duplicates caused only by spacing, spelling or a number, and products that exist on one side only.
              </p>
              <button className="btn btn-secondary" onClick={compareWebsite} disabled={compareBusy || loading}>
                {compareBusy ? "Comparing…" : report ? "Compare again" : "Compare now"}
              </button>

              {report && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(130px, 1fr))", gap: 10 }}>
                    <div className="stat-card"><b>{report.exact.length}</b><br />Same name</div>
                    <div className="stat-card"><b>{report.qtyMismatch.length}</b><br />Quantity differs</div>
                    <div className="stat-card"><b>{report.near.length}</b><br />Near duplicates</div>
                    <div className="stat-card"><b>{report.otOnly.length}</b><br />OTACCOUNT only</div>
                    <div className="stat-card"><b>{report.websiteOnly.length}</b><br />Website only</div>
                    <div className="stat-card"><b>{report.duplicates.ot.length + report.duplicates.website.length}</b><br />Duplicates inside a list</div>
                  </div>

                  <details open style={{ marginTop: 12 }}>
                    <summary style={{ cursor: "pointer", fontSize: ".9rem" }}>
                      <strong>Same name in both — quantities compared ({report.exact.length})</strong>
                    </summary>
                    {report.exact.length === 0 ? (
                      <p style={{ fontSize: ".82rem", color: "#607d8b" }}>No exact name matches.</p>
                    ) : (
                      <div style={{ maxHeight: 260, overflow: "auto", marginTop: 8, border: "1px solid #e5e7eb", borderRadius: 8 }}>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: ".8rem" }}>
                          <thead>
                            <tr style={{ position: "sticky", top: 0, background: "#eef2f7" }}>
                              <th style={{ textAlign: "left", padding: 8 }}>Product</th>
                              <th style={{ textAlign: "right", padding: 8 }}>Website</th>
                              <th style={{ textAlign: "right", padding: 8 }}>OTACCOUNT</th>
                              <th style={{ textAlign: "right", padding: 8 }}>Difference</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.exact.slice(0, 150).map((row, index) => (
                              <tr key={`same-${index}`} style={{ borderTop: "1px solid #eef0f3", background: row.match ? undefined : "#fff8e1" }}>
                                <td style={{ padding: 8 }}>{row.websiteName}</td>
                                <td style={{ padding: 8, textAlign: "right" }}>{row.websiteQty}</td>
                                <td style={{ padding: 8, textAlign: "right" }}>{row.localQty}</td>
                                <td style={{ padding: 8, textAlign: "right", fontWeight: 700, color: row.match ? "#1b5e20" : "#b26a00" }}>
                                  {row.match ? "✓" : (row.difference > 0 ? "+" + row.difference : row.difference)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </details>

                  <details style={{ marginTop: 12 }}>
                    <summary style={{ cursor: "pointer", fontSize: ".9rem" }}>
                      <strong>Near duplicates — spacing / spelling / number ({report.near.length})</strong>
                    </summary>
                    {report.near.length === 0 ? (
                      <p style={{ fontSize: ".82rem", color: "#607d8b" }}>Nothing is close enough to be a duplicate.</p>
                    ) : (
                      <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                        {report.near.slice(0, 100).map((pair, index) => (
                          <div key={`near-${index}`} style={{ border: "1px solid #e0e7ef", borderRadius: 8, padding: 10, background: "#fff" }}>
                            <div style={{ fontSize: ".82rem" }}>
                              <strong>{pair.localName}</strong> ↔ <strong>{pair.websiteName}</strong>
                            </div>
                            <div style={{ fontSize: ".75rem", marginTop: 2, color: pair.kind === "digits" ? "#b26a00" : "#8d6e00" }}>
                              {NEAR_LABEL[pair.kind]} · {pair.distance === 0 ? "same letters" : pair.distance + " character(s)"}
                              {pair.kind === "digits" ? " — different size/quantity number, check before merging." : ""}
                            </div>
                            <div style={{ marginTop: 6 }}>
                              <button className="btn btn-secondary" onClick={() => moveToSolutionCentre(pair.website)} disabled={loading}>
                                🧩 Fix website name
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </details>

                  <details style={{ marginTop: 12 }}>
                    <summary style={{ cursor: "pointer", fontSize: ".9rem" }}>
                      <strong>OTACCOUNT products not on the website ({report.otOnly.length})</strong>
                    </summary>
                    {report.otOnly.length === 0 ? (
                      <p style={{ fontSize: ".82rem", color: "#607d8b" }}>Every OTACCOUNT name exists on the website.</p>
                    ) : (
                      <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: ".8rem", maxHeight: 220, overflow: "auto" }}>
                        {report.otOnly.slice(0, 200).map((product, index) => (
                          <li key={`ot-only-${index}`}>{product.name} — qty {Number(product.stock) || 0}</li>
                        ))}
                      </ul>
                    )}
                  </details>

                  <details style={{ marginTop: 12 }}>
                    <summary style={{ cursor: "pointer", fontSize: ".9rem" }}>
                      <strong>Website products not in OTACCOUNT ({report.websiteOnly.length})</strong>
                    </summary>
                    {report.websiteOnly.length === 0 ? (
                      <p style={{ fontSize: ".82rem", color: "#607d8b" }}>Every website name exists in OTACCOUNT.</p>
                    ) : (
                      <ul style={{ margin: "8px 0 0", paddingLeft: 18, fontSize: ".8rem", maxHeight: 220, overflow: "auto" }}>
                        {report.websiteOnly.slice(0, 200).map((product, index) => (
                          <li key={`web-only-${index}`}>{product.title || product.name} — qty {Number(product.quantity) || 0}</li>
                        ))}
                      </ul>
                    )}
                  </details>

                  <details style={{ marginTop: 12 }}>
                    <summary style={{ cursor: "pointer", fontSize: ".9rem" }}>
                      <strong>Possible duplicates inside the lists ({report.duplicates.ot.length + report.duplicates.website.length})</strong>
                    </summary>
                    <div style={{ display: "grid", gap: 10, marginTop: 8 }}>
                      <div>
                        <strong style={{ fontSize: ".8rem" }}>Inside OTACCOUNT ({report.duplicates.ot.length})</strong>
                        <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: ".8rem", maxHeight: 160, overflow: "auto" }}>
                          {report.duplicates.ot.length === 0 && <li>None.</li>}
                          {report.duplicates.ot.slice(0, 100).map((pair, index) => (
                            <li key={`dup-ot-${index}`}>{pair.a} ↔ {pair.b} — {NEAR_LABEL[pair.kind]}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <strong style={{ fontSize: ".8rem" }}>Inside the website ({report.duplicates.website.length})</strong>
                        <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: ".8rem", maxHeight: 160, overflow: "auto" }}>
                          {report.duplicates.website.length === 0 && <li>None.</li>}
                          {report.duplicates.website.slice(0, 100).map((pair, index) => (
                            <li key={`dup-web-${index}`}>{pair.a} ↔ {pair.b} — {NEAR_LABEL[pair.kind]}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </details>

                  <p style={{ fontSize: ".75rem", color: "#90a4ae", marginTop: 8 }}>
                    Compared {report.totals.website} website products with {report.totals.ot} OTACCOUNT products. Quantities are compared only on identical names. Long lists show the first 150–200 rows.
                  </p>
                </div>
              )}
            </div>
            <div style={{ marginTop: 18, borderTop: "1px dashed #fca5a5", paddingTop: 14 }}>
              <h4 style={{ margin: 0 }}>🧹 Clean OTACCOUNT stock for fresh data</h4>
              <p style={{ margin: "4px 0 10px", fontSize: ".85rem", color: "#607d8b" }}>
                Deletes every product, purchase invoice, sales voucher, sales order and pending sync note. Team members, roles, settings and the website connection are not touched. A backup is saved on the server first.
              </p>
              <button
                className="btn"
                onClick={askCleanStock}
                disabled={loading}
                style={{ background: "#b91c1c", color: "#fff", border: "none" }}
              >
                {loading ? "Working…" : "Clean stock…"}
              </button>
            </div>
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
            {canOverride && (
              <div style={{ border: "1px solid #fecaca", background: "#fff1f2", borderRadius: 10, padding: 12, margin: "4px 0 16px", display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ minWidth: 220, flex: 1 }}>
                  <strong style={{ color: "#991b1b" }}>⟲ Override OTACCOUNT stock from website</strong>
                  <p style={{ margin: "4px 0 0", fontSize: ".82rem", color: "#7f1d1d" }}>
                    Deletes all products, purchases, sales and orders, then rebuilds them from the live website — one opening purchase invoice per in-stock item, priced at the website price. A backup is saved on the server first.
                  </p>
                </div>
                <button
                  className="btn"
                  onClick={askOverrideOtaccount}
                  disabled={loading}
                  style={{ background: "#b91c1c", color: "#fff", border: "none" }}
                >
                  {loading ? "Working…" : "Override OTACCOUNT"}
                </button>
              </div>
            )}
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
