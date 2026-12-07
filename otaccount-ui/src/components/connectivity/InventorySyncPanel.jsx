import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, getDocs, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import {
  analyseRows, buildImportDocs, buildWebsiteProductPayload, buildWebsiteSeedDocs, chunk, cleanName, cleanSku,
  parseInventoryFile, solutionRecord,
} from "../../connectivity/inventorySync";
import { describeBackup, normalizeBackup, safeLocalCache } from "../../connectivity/backupFormat";
import { logProductActivity } from "../../connectivity/productLog";

const today = () => new Date().toISOString().slice(0, 10);

const STATUS_STYLE = {
  matched: { label: "Matched", color: "#1b5e20", background: "#e8f5e9" },
  fuzzy: { label: "Fuzzy — decide", color: "#8d6e00", background: "#fff8e1" },
  missing: { label: "Not on website", color: "#b26a00", background: "#fff3e0" },
  duplicate: { label: "Duplicate", color: "#b71c1c", background: "#ffebee" },
  invalid: { label: "Invalid row", color: "#b71c1c", background: "#ffebee" },
};

const REASON_LABEL = {
  missing: "Not on website",
  fuzzy: "Fuzzy match",
  duplicate: "Duplicate in file",
  invalid: "Invalid row",
  rename: "Website name needs fixing",
  "website-error": "Website write failed",
};

const LABEL_STYLE = { display: "grid", gap: 4, fontSize: ".8rem", color: "#455a64", fontWeight: 600 };

const BACKUP_COLLECTIONS = ["products", "purchaseInvoices", "salesVouchers", "salesOrders", "team_members", "solutionCentre"];

/** True for a full backup exported by OTACCOUNT or NADSTOCK — not a stock-count list. */
function looksLikeBackup(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  if (raw.format === "otaccount-backup") return true;
  if (Array.isArray(raw.docs)) return true;
  if (raw.docs && typeof raw.docs === "object") return true;
  if (raw.collections && typeof raw.collections === "object") return true;
  if (raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)) {
    return BACKUP_COLLECTIONS.some((name) => raw.data[name] != null);
  }
  return false;
}

function Chip({ status }) {
  const style = STATUS_STYLE[status] || STATUS_STYLE.missing;
  return (
    <span style={{ color: style.color, background: style.background, borderRadius: 999, padding: "2px 9px", fontSize: ".72rem", whiteSpace: "nowrap" }}>
      {style.label}
    </span>
  );
}

/**
 * Stage 3 companion: move stock between the live website and OTACCOUNT.
 *
 * Two ways in:
 *   1. Fetch & Save  — every website product becomes an OTACCOUNT item, in-stock
 *      newcomers get one opening purchase voucher dated by the operator.
 *   2. Upload file   — CSV/TSV/JSON/XLSX shown for review, then written to
 *      OTACCOUNT, then optionally pushed back over the website quantities.
 *
 * Anything that cannot be decided automatically is persisted to a Solution
 * Centre collection so the decision survives a reload.
 */
export default function InventorySyncPanel({ websiteProducts, onWebsiteProducts }) {
  const { products, appId, dataScopeId } = useData();
  const { currentUser, userProfile } = useAuth();
  const { showMessageBox } = useMessageBox();
  const scope = dataScopeId;
  const actorName = (userProfile?.name && userProfile.name.trim() !== "")
    ? userProfile.name
    : (currentUser?.displayName || currentUser?.email || "OTACCOUNT");
  const productsPath = `artifacts/${appId}/users/${scope}/products`;
  const solutionPath = `artifacts/${appId}/users/${scope}/solutionCentre`;
  const siteBase = (typeof window !== "undefined" && (
    window.OT_BINDING?.url
    || window.OT?.url
    || (window.OT?.site ? "https://" + window.OT.site : "")
  )) || "";

  const [busy, setBusy] = useState(false);
  const [showFetch, setShowFetch] = useState(false);
  const [openDate, setOpenDate] = useState(today);
  const [makeInvoices, setMakeInvoices] = useState(true);
  const [step, setStep] = useState("idle");          // idle | preview | imported | synced
  const [rows, setRows] = useState([]);
  const [fileName, setFileName] = useState("");
  const [solution, setSolution] = useState([]);
  const [showSolution, setShowSolution] = useState(true);
  const [linkChoice, setLinkChoice] = useState({});
  const [creator, setCreator] = useState(null);
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogResults, setCatalogResults] = useState([]);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);

  const loadSolution = useCallback(async () => {
    if (!scope) return;
    try {
      const snapshot = await getDocs(collection(db, solutionPath));
      setSolution(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
    } catch {
      setSolution([]);
    }
  }, [scope, solutionPath]);

  useEffect(() => { loadSolution(); }, [loadSolution]);

  // A name queued from the website table lands in this list without a reload.
  useEffect(() => {
    const handler = () => loadSolution();
    window.addEventListener("ot-solution-updated", handler);
    return () => window.removeEventListener("ot-solution-updated", handler);
  }, [loadSolution]);

  const counts = useMemo(() => {
    const base = { total: rows.length, matched: 0, fuzzy: 0, missing: 0, duplicate: 0, invalid: 0 };
    for (const row of rows) base[row.status] = (base[row.status] || 0) + 1;
    return base;
  }, [rows]);

  async function importDocs(docs) {
    for (const part of chunk(docs, 200)) await window.OT.importDocs(part);
  }

  async function persistSolution(records) {
    if (!records.length) return;
    for (const record of records) await setDoc(doc(db, solutionPath, record.id), record);
    await loadSolution();
  }

  async function refreshWebsite() {
    const result = await window.OT.connectivity.products(true);
    const list = result.products || [];
    onWebsiteProducts?.(list);
    return list;
  }

  async function backfillMedia() {
    setBusy(true);
    try {
      const result = await window.OT.connectivity.backfillMedia();
      showMessageBox(
        "Images & links updated",
        result.scanned === 0
          ? (result.message || "Nothing to backfill.")
          : `${result.updated} product(s) updated · ${result.images} image(s) · ${result.links} link(s)`
            + (result.missing ? ` · ${result.missing} not found on the website` : "")
            + ". Re-open Share and download the cards again to see the thumbnails.",
      );
    } catch (error) {
      showMessageBox("Backfill failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- 1. Fetch & Save ---------------------------------------------------
  async function runFetchSave() {
    if (!scope) return showMessageBox("Not signed in", "Sign in to OTACCOUNT first.");
    if (!openDate) return showMessageBox("Date required", "Choose the date for the opening purchase vouchers.");
    setBusy(true);
    try {
      const website = await refreshWebsite();
      const { docs, created, skipped, invoices } = buildWebsiteSeedDocs({
        websiteProducts: website,
        localProducts: products,
        appId,
        scope,
        date: openDate,
        createInvoices: makeInvoices,
        actor: "OTACCOUNT",
        siteBase,
      });
      if (docs.length === 0) {
        showMessageBox("Nothing to add", `All ${skipped} website products are already in OTACCOUNT.`);
        return;
      }
      await importDocs(docs);
      if (created > 0) {
        await logProductActivity({
          appId, scope, action: "imported",
          productName: `Fetched ${created} new product(s) from the website`,
          by: actorName,
        });
      }
      setShowFetch(false);
      showMessageBox(
        "Saved to OTACCOUNT",
        `${created} new item(s) added, ${skipped} already existed.`
        + (makeInvoices ? ` ${invoices} opening purchase voucher(s) dated ${openDate}.` : " No purchase vouchers were created.")
        + " Products with zero stock were saved without a purchase.",
      );
    } catch (error) {
      showMessageBox("Fetch & Save failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- 2. Upload ---------------------------------------------------------
  async function onFilePicked(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      // A backup is not a stock-count file. Restore it here instead of failing
      // later with "No rows found".
      if (/\.json$/i.test(file.name)) {
        let raw = null;
        try { raw = JSON.parse(await file.text()); } catch { raw = null; }
        if (looksLikeBackup(raw)) {
          await restoreBackupFile(file);
          return;
        }
      }
      const parsed = await parseInventoryFile(file);
      if (!parsed.length) throw new Error("No rows found in the file.");
      const website = websiteProducts?.length ? websiteProducts : await refreshWebsite();
      const analysis = analyseRows(parsed, website);
      setRows(analysis);
      setFileName(file.name);
      setStep("preview");
    } catch (error) {
      showMessageBox("Cannot read file", error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- 2b. Restore a full backup ----------------------------------------
  async function restoreBackupFile(file) {
    if (!scope) return showMessageBox("Not signed in", "Sign in before restoring a backup.");
    let parsed;
    try {
      parsed = normalizeBackup(JSON.parse(await file.text()), { appId, scope });
    } catch (error) {
      return showMessageBox("Cannot read backup", error.message);
    }
    showMessageBox(
      "Restore this backup?",
      `This replaces this account with ${describeBackup(parsed)} from “${parsed.source}”. Products, purchase vouchers, sales, team members, the Solution Centre and saved settings are all restored, then the app reloads.`,
      "confirm",
      async () => {
        setBusy(true);
        try {
          await window.OT.restoreBackup(parsed.docs, parsed.binding, parsed.paths, parsed.profiles);
          for (const [key, value] of Object.entries(safeLocalCache(parsed.localCache))) {
            localStorage.setItem(key, String(value));
          }
          showMessageBox("Restore complete", `${parsed.docs.length} record(s) restored. Reloading…`, "alert", () => location.reload());
        } catch (error) {
          showMessageBox("Restore failed", error.message);
        } finally {
          setBusy(false);
        }
      },
    );
  }

  async function onRestorePicked(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    let raw = null;
    try { raw = JSON.parse(await file.text()); } catch { raw = null; }
    if (!looksLikeBackup(raw)) {
      showMessageBox("Not a backup file", "That file is a stock-count list. Use “Upload Import Data” instead.");
      return;
    }
    await restoreBackupFile(file);
  }

  // ---- 3. Set this data in OTACCOUNT ------------------------------------
  async function applyToOtaccount() {
    if (!scope) return showMessageBox("Not signed in", "Sign in to OTACCOUNT first.");
    setBusy(true);
    try {
      const usable = rows.filter((row) => ["matched", "fuzzy", "missing"].includes(row.status));
      const { docs, created, updated } = buildImportDocs({
        rows: usable, localProducts: products, appId, scope, date: today(), createInvoices: false, actor: "OTACCOUNT", siteBase,
      });
      await importDocs(docs);
      if (created + updated > 0) {
        await logProductActivity({
          appId, scope, action: "imported",
          productName: `Inventory file import — ${created} new, ${updated} updated`,
          by: actorName,
        });
      }

      // Everything the file could not settle goes to the Solution Centre now,
      // so a decision is not lost if the operator reloads the page.
      const pending = rows
        .filter((row) => ["fuzzy", "missing", "duplicate", "invalid"].includes(row.status))
        .map((row) => solutionRecord(row, row.status));
      await persistSolution(pending);
      if (pending.length) setShowSolution(true);

      setStep("imported");
      showMessageBox("Saved to OTACCOUNT", `${created} new item(s), ${updated} updated. ${pending.length} row(s) need a decision in the Solution Centre.`);
    } catch (error) {
      showMessageBox("Save failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- 4. Update the website? -------------------------------------------
  async function updateWebsite(choice) {
    if (choice !== "yes") { setStep("synced"); return; }
    setBusy(true);
    try {
      const failures = [];
      let updated = 0;
      for (const row of rows) {
        if (row.status !== "matched" || !row.websiteMatch) continue;
        const match = row.websiteMatch;
        if (!match.variantId) {
          failures.push(solutionRecord(row, "website-error", "That website product has no variant to update."));
          continue;
        }
        try {
          await window.OT.connectivity.updateProduct({
            productId: match.id,
            variantId: match.variantId,
            quantity: row.qty,
          });
          updated += 1;
        } catch (error) {
          failures.push(solutionRecord(row, "website-error", error.message));
        }
      }
      await persistSolution(failures);
      if (failures.length) setShowSolution(true);
      setStep("synced");
      showMessageBox("Website updated", `${updated} existing product(s) had their quantity overridden on the website. ${failures.length} row(s) sent to the Solution Centre.`);
    } catch (error) {
      showMessageBox("Website update failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  // ---- Solution Centre actions ------------------------------------------
  function findLocal(item) {
    const sku = cleanSku(item.sku);
    const name = cleanName(item.name);
    return products.find((product) => sku && cleanSku(product.sku) === sku)
      || products.find((product) => name && cleanName(product.name) === name)
      || null;
  }

  async function removeSolution(id) {
    await deleteDoc(doc(db, solutionPath, id));
    setSolution((list) => list.filter((item) => item.id !== id));
  }

  async function openCreator(item) {
    setCreator({
      item,
      title: item.name || "",
      sku: item.sku || "",
      barcode: "",
      price: item.price !== null && item.price !== undefined ? String(item.price) : "",
      descriptionHtml: "",
      vendor: "",
      productType: "",
      tags: "",
      imageUrl: "",
      imageAttachment: "",
      imageFilename: "",
      imagePreview: "",
      quantity: Number(item.qty) || 0,
    });
    setCatalogQuery(item.name || "");
    setCatalogResults([]);
  }

  async function searchCatalog() {
    setCatalogBusy(true);
    try {
      const response = await fetch(`/api/catalog/cosmetics?q=${encodeURIComponent(catalogQuery)}&limit=8`);
      const data = await response.json();
      setCatalogResults(Array.isArray(data.products) ? data.products : []);
    } catch (error) {
      showMessageBox("Catalogue unavailable", error.message);
    } finally {
      setCatalogBusy(false);
    }
  }

  async function pickCatalog(handle) {
    setCatalogBusy(true);
    try {
      const response = await fetch(`/api/catalog/cosmetics/${encodeURIComponent(handle)}`);
      const data = await response.json();
      if (!data.product) throw new Error("That catalogue item could not be loaded.");
      const product = data.product;
      const variant = product.variants?.[0] || {};
      setCreator((current) => current ? ({
        ...current,
        title: product.title || current.title,
        sku: product.skus?.[0] || variant.sku || current.sku,
        barcode: product.barcodes?.[0] || variant.barcode || current.barcode,
        price: product.priceFrom !== null && product.priceFrom !== undefined
          ? String(product.priceFrom)
          : (variant.price !== null && variant.price !== undefined ? String(variant.price) : current.price),
        descriptionHtml: product.descriptionHtml || "",
        vendor: product.vendor || "",
        productType: product.productType || "",
        tags: Array.isArray(product.tags) ? product.tags.join(", ") : "",
        imageUrl: product.images?.[0]?.src || current.imageUrl,
        imagePreview: product.images?.[0]?.src || "",
        imageAttachment: "",
        imageFilename: "",
      }) : current);
    } catch (error) {
      showMessageBox("Catalogue item failed", error.message);
    } finally {
      setCatalogBusy(false);
    }
  }

  function onCreatorImage(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      setCreator((current) => current ? ({
        ...current,
        imageAttachment: result.split("base64,")[1] || "",
        imageFilename: file.name,
        imageUrl: "",
        imagePreview: result,
      }) : current);
    };
    reader.readAsDataURL(file);
  }

  function updateCreatorField(field, value) {
    setCreator((current) => current ? ({ ...current, [field]: value }) : current);
  }

  async function renameWebsiteProduct() {
    if (!creator) return;
    const item = creator.item || {};
    const title = String(creator.title || "").trim();
    if (!title) return showMessageBox("Name required", "Enter the correct product name.");
    if (!item.websiteProductId) return showMessageBox("Not linked", "This row is not linked to a website product.");
    setCreateBusy(true);
    try {
      let variantId = item.websiteVariantId || null;
      if (!variantId) {
        const data = await window.OT.connectivity.store(`products/${encodeURIComponent(item.websiteProductId)}`);
        variantId = data?.product?.variants?.[0]?.id || null;
      }
      if (!variantId) throw new Error("The website product has no variant to update.");
      // Only the name is written: price and quantity stay exactly as they are.
      await window.OT.connectivity.updateProduct({
        productId: String(item.websiteProductId),
        variantId: String(variantId),
        title,
      });
      const local = (products || []).find((product) => String(product.websiteProductId) === String(item.websiteProductId));
      if (local) {
        await updateDoc(doc(db, productsPath, local.id), { name: title, websiteSyncedAt: new Date().toISOString() });
        await logProductActivity({
          appId, scope, action: "updated", productId: local.id, productName: title,
          stock: local.stock, fields: ["name"], by: actorName,
        });
      }
      await removeSolution(item.id);
      setCreator(null);
      await refreshWebsite().catch(() => {});
      showMessageBox("Name updated", `The website product is now “${title}”. Quantity and price were not changed.`);
    } catch (error) {
      showMessageBox("Rename failed", error.message);
    } finally {
      setCreateBusy(false);
    }
  }

  async function createWebsiteProduct() {
    if (!creator) return;
    if (creator.item?.reason === "rename") {
      await renameWebsiteProduct();
      return;
    }
    setCreateBusy(true);
    try {
      const payload = buildWebsiteProductPayload({
        title: creator.title,
        sku: creator.sku,
        barcode: creator.barcode,
        price: creator.price,
        descriptionHtml: creator.descriptionHtml,
        vendor: creator.vendor,
        productType: creator.productType,
        tags: creator.tags,
        imageUrl: creator.imageUrl,
        imageAttachment: creator.imageAttachment,
        imageFilename: creator.imageFilename,
      });
      const created = await window.OT.connectivity.store("products", { method: "POST", body: payload });
      const product = created?.product;
      if (!product?.id) throw new Error("The website did not return the new product.");
      const variantId = product?.variants?.[0]?.id;
      const quantity = Number(creator.quantity) || 0;
      let stockNote = "";
      if (variantId && quantity > 0) {
        try {
          await window.OT.connectivity.setStock({ variantId, available: quantity });
        } catch (error) {
          // The product exists now; never fail the whole step and leave a duplicate
          // waiting to be created again on the next retry.
          stockNote = ` The product was created, but its website quantity could not be set automatically (${error.message}). Set it once from the product page.`;
        }
      }

      const websiteUrl = product.handle && siteBase
        ? `${siteBase.replace(/\/+$/, "")}/products/${encodeURIComponent(product.handle)}`
        : "";
      const createdImage = product?.images?.[0]?.src || creator.imageUrl || creator.imagePreview || "";
      const patch = {
        name: creator.title.trim(),
        stock: quantity,
        ...(creator.sku ? { sku: creator.sku } : {}),
        ...(creator.barcode ? { barcode: creator.barcode } : {}),
        ...(creator.price !== "" ? { price: Number(creator.price) } : {}),
        ...(createdImage ? { image: createdImage } : {}),
        websiteProductId: String(product.id),
        ...(variantId ? { websiteVariantId: String(variantId) } : {}),
        ...(product.handle ? { websiteHandle: product.handle } : {}),
        ...(websiteUrl ? { websiteUrl } : {}),
        websiteSyncedAt: new Date().toISOString(),
      };
      const local = findLocal(creator.item);
      if (local) {
        await updateDoc(doc(db, productsPath, local.id), patch);
        await logProductActivity({
          appId, scope, action: "updated", productId: local.id, productName: patch.name,
          stock: quantity, fields: ["name", "stock", "website link"], by: actorName,
        });
      } else {
        await window.OT.importDocs([{
          path: productsPath,
          id: `web-${product.id}`,
          data: { ...patch, source: "solution", importedAt: new Date().toISOString() },
        }]);
        await logProductActivity({
          appId, scope, action: "created", productId: `web-${product.id}`,
          productName: patch.name, stock: quantity, by: actorName,
        });
      }
      await removeSolution(creator.item.id);
      setCreator(null);
      await refreshWebsite().catch(() => {});
      showMessageBox("Added to website", `"${creator.title.trim()}" was created with quantity ${quantity}.${stockNote}`);
    } catch (error) {
      showMessageBox("Create failed", error.message);
    } finally {
      setCreateBusy(false);
    }
  }

  async function linkExisting(item) {
    const choice = linkChoice[item.id] ?? item.websiteProductId;
    const target = (websiteProducts || []).find((product) => String(product.id) === String(choice));
    if (!target) return showMessageBox("Choose a product", "Select the website product this row belongs to.");
    if (!target.variantId) return showMessageBox("Nothing to update", "That website product has no variant to write to.");
    setBusy(true);
    try {
      await window.OT.connectivity.updateProduct({
        productId: target.id,
        variantId: target.variantId,
        quantity: Number(item.qty) || 0,
      });
      await removeSolution(item.id);
      showMessageBox("Linked", `"${item.name}" now points at "${target.title}" (quantity ${Number(item.qty) || 0}).`);
    } catch (error) {
      showMessageBox("Link failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  async function retrySolution(item) {
    if (!item.websiteProductId) return showMessageBox("No target", "This row has no website product yet. Create it or link one first.");
    await linkExisting({ ...item, websiteProductId: item.websiteProductId });
  }

  async function fixDuplicate(item, where) {
    const promptText = where === "import"
      ? `Correct quantity from the imported file for "${item.name}":`
      : `Correct the OTACCOUNT stock for "${item.name}":`;
    const answer = window.prompt(promptText, String(item.qty ?? 0));
    if (answer === null) return;
    const qty = Number(answer);
    if (!Number.isFinite(qty) || qty < 0) return showMessageBox("Invalid quantity", "Enter a non-negative whole number.");
    setBusy(true);
    try {
      if (where === "otaccount") {
        const local = findLocal(item);
        if (!local) return showMessageBox("Not in OTACCOUNT", "No matching OTACCOUNT item. Use “Fix in imported data” instead.");
        await updateDoc(doc(db, productsPath, local.id), { stock: qty });
        await logProductActivity({
          appId, scope, action: "updated", productId: local.id, productName: local.name || item.name,
          stock: qty, fields: ["stock"], by: actorName,
        });
      } else if (item.websiteProductId && item.websiteVariantId) {
        await window.OT.connectivity.updateProduct({
          productId: item.websiteProductId,
          variantId: item.websiteVariantId,
          quantity: qty,
        });
      } else {
        const local = findLocal(item);
        if (local) {
          await updateDoc(doc(db, productsPath, local.id), { stock: qty });
          await logProductActivity({
            appId, scope, action: "updated", productId: local.id, productName: local.name || item.name,
            stock: qty, fields: ["stock"], by: actorName,
          });
        }
      }
      await removeSolution(item.id);
      showMessageBox("Fixed", where === "otaccount" ? "OTACCOUNT stock corrected." : "Website stock corrected from the imported value.");
    } catch (error) {
      showMessageBox("Fix failed", error.message);
    } finally {
      setBusy(false);
    }
  }

  async function ignoreSolution(item) {
    await removeSolution(item.id);
  }

  const visibleRows = rows.slice(0, 50);
  const isRename = creator?.item?.reason === "rename";

  // Renaming a counted row re-checks it against the website straight away, so a
  // corrected name becomes a match instead of a Solution Centre row.
  function renameRow(key, value) {
    const name = String(value || "").trim();
    if (!name) return;
    setRows((current) => {
      const updated = current.map((row) => (
        row.key === key ? { ...row, sourceName: row.sourceName || row.name, name } : row
      ));
      return analyseRows(updated, websiteProducts || []);
    });
  }

  return (
    <div style={{ border: "1px solid #dfe7e3", borderRadius: 12, padding: 16, marginBottom: 18, background: "#fbfdfc" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div>
          <h4 style={{ margin: 0 }}>🔁 Stock Sync</h4>
          <p style={{ margin: "4px 0 0", fontSize: ".85rem", color: "#607d8b" }}>
            Bring the live website into OTACCOUNT, or upload counted stock and push it back.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-success" onClick={() => setShowFetch((open) => !open)} disabled={busy}>
            ⬇️ Fetch &amp; Save to OTACCOUNT
          </button>
          <label className="btn btn-secondary" style={{ cursor: busy ? "wait" : "pointer", margin: 0 }}>
            📤 Upload Import Data
            <input type="file" accept=".csv,.tsv,.txt,.json,.xlsx,.xls" onChange={onFilePicked} disabled={busy} style={{ display: "none" }} />
          </label>
          <button className="btn btn-secondary" onClick={backfillMedia} disabled={busy} title="Fetch missing product images and website links from Shopify">
            🖼 Backfill images
          </button>
          <label className="btn btn-secondary" style={{ cursor: busy ? "wait" : "pointer", margin: 0 }} title="Restore a full backup exported from OTACCOUNTS">
            ♻️ Restore backup
            <input type="file" accept=".json,application/json" onChange={onRestorePicked} disabled={busy} style={{ display: "none" }} />
          </label>
          <button className="btn btn-secondary" onClick={() => setShowSolution((open) => !open)}>
            🧩 Solution Centre ({solution.length})
          </button>
        </div>
      </div>

      {showFetch && (
        <div style={{ marginTop: 14, padding: 14, border: "1px solid #e0e7ef", borderRadius: 10, background: "#fff" }}>
          <h5 style={{ margin: 0 }}>First opening purchase</h5>
          <p style={{ margin: "4px 0 10px", fontSize: ".83rem", color: "#607d8b" }}>
            Existing OTACCOUNT items are left untouched. Only new website products are added, and zero-stock items are saved without a purchase.
          </p>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <label style={{ fontSize: ".85rem" }}>
              Opening date:&nbsp;
              <input type="date" className="form-input" value={openDate} onChange={(event) => setOpenDate(event.target.value)} style={{ width: 170 }} />
            </label>
            <label style={{ fontSize: ".85rem", display: "flex", alignItems: "center", gap: 6 }}>
              <input type="checkbox" checked={makeInvoices} onChange={(event) => setMakeInvoices(event.target.checked)} />
              Create a purchase voucher for every in-stock item
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
            <button className="btn btn-success" onClick={runFetchSave} disabled={busy}>{busy ? "Fetching website…" : "Fetch & Save"}</button>
            <button className="btn btn-secondary" onClick={() => setShowFetch(false)} disabled={busy}>Cancel</button>
          </div>
        </div>
      )}

      {step !== "idle" && (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
            <strong style={{ fontSize: ".9rem" }}>{fileName}</strong>
            <span style={{ fontSize: ".8rem", color: "#607d8b" }}>{counts.total} rows</span>
            <span style={{ fontSize: ".8rem", color: "#1b5e20" }}>{counts.matched} matched</span>
            <span style={{ fontSize: ".8rem", color: "#8d6e00" }}>{counts.fuzzy} fuzzy</span>
            <span style={{ fontSize: ".8rem", color: "#b26a00" }}>{counts.missing} not on website</span>
            <span style={{ fontSize: ".8rem", color: "#b71c1c" }}>{counts.duplicate} duplicate</span>
            {counts.invalid > 0 && <span style={{ fontSize: ".8rem", color: "#b71c1c" }}>{counts.invalid} invalid</span>}
          </div>

          <div style={{ maxHeight: 260, overflow: "auto", border: "1px solid #e5e7eb", borderRadius: 8 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: ".82rem" }}>
              <thead>
                <tr style={{ position: "sticky", top: 0, background: "#eef2f7" }}>
                  <th style={{ textAlign: "left", padding: 8 }}>Imported item</th>
                  <th style={{ textAlign: "left", padding: 8 }}>SKU</th>
                  <th style={{ textAlign: "right", padding: 8 }}>Qty</th>
                  <th style={{ textAlign: "right", padding: 8 }}>Price</th>
                  <th style={{ textAlign: "left", padding: 8 }}>Website match</th>
                  <th style={{ textAlign: "left", padding: 8 }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.key} style={{ borderTop: "1px solid #eef0f3" }}>
                    <td style={{ padding: 8 }}>
                      <input
                        className="form-input"
                        defaultValue={row.name}
                        title="Correct the name if the file spells it differently — the row is re-checked against the website."
                        onBlur={(event) => renameRow(row.key, event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            renameRow(row.key, event.currentTarget.value);
                            event.currentTarget.blur();
                          }
                        }}
                        style={{ minWidth: 190, padding: "4px 6px", fontSize: ".8rem" }}
                      />
                    </td>
                    <td style={{ padding: 8 }}>{row.sku || "—"}</td>
                    <td style={{ padding: 8, textAlign: "right" }}>{row.qty ?? "—"}</td>
                    <td style={{ padding: 8, textAlign: "right" }}>{row.priceNum !== null ? row.priceNum : "—"}</td>
                    <td style={{ padding: 8 }}>{row.websiteMatch ? row.websiteMatch.title : "—"}</td>
                    <td style={{ padding: 8 }}><Chip status={row.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > visibleRows.length && (
            <p style={{ fontSize: ".78rem", color: "#607d8b", margin: "6px 0 0" }}>
              Showing the first {visibleRows.length} of {rows.length} rows. All rows are processed.
            </p>
          )}
          <p style={{ fontSize: ".78rem", color: "#607d8b", margin: "6px 0 0" }}>
            A name can be corrected in the table — press Enter to re-check it. Anything still not matched goes to the Solution Centre, where the cosmetics database can supply the right name and image.
          </p>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <button className="btn btn-success" onClick={applyToOtaccount} disabled={busy || step !== "preview"}>
              3. Set this data in OTACCOUNT
            </button>
            <button className="btn btn-secondary" onClick={() => { setRows([]); setStep("idle"); setFileName(""); }} disabled={busy}>
              Start over
            </button>
          </div>

          {step === "imported" && (
            <div style={{ marginTop: 12, padding: 12, border: "1px solid #cfe9d5", background: "#f1fbf3", borderRadius: 8 }}>
              <strong>4. Do you want to set and override this data on the website?</strong>
              <p style={{ margin: "4px 0 10px", fontSize: ".83rem", color: "#455a64" }}>
                <strong>{counts.matched}</strong> item(s) already exist on the website — only their quantities will be updated.
                {" "}<strong>{counts.missing + counts.fuzzy + counts.duplicate}</strong> item(s) are not a confident match and go to the Solution Centre, where you can add the product (image, SKU, price) from the cosmetics database or manually, then set its quantity.
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-success" onClick={() => updateWebsite("yes")} disabled={busy}>{busy ? "Updating website…" : "Yes, update website quantities"}</button>
                <button className="btn btn-secondary" onClick={() => updateWebsite("no")} disabled={busy}>No, keep website stock</button>
              </div>
            </div>
          )}

          {step === "synced" && (
            <p style={{ marginTop: 10, fontSize: ".85rem", color: "#1b5e20" }}>
              Done. {solution.length > 0 ? `${solution.length} row(s) still need a decision in the Solution Centre.` : "Nothing left to resolve."}
            </p>
          )}
        </div>
      )}

      {showSolution && (
        <div style={{ marginTop: 16, borderTop: "1px solid #dfe7e3", paddingTop: 12 }}>
          <h4 style={{ margin: 0 }}>🧩 Solution Centre</h4>
          <p style={{ margin: "4px 0 10px", fontSize: ".85rem", color: "#607d8b" }}>
            Decide what each row becomes. A decision is saved here, so it survives a reload.
          </p>
          {solution.length === 0 && (
            <div style={{ border: "1px dashed #cfd8dc", borderRadius: 10, padding: 14, background: "#fff", fontSize: ".85rem", color: "#607d8b" }}>
              Nothing waiting. Rows that are duplicate, fuzzy, not on the website or failed to write will appear here after you upload a file or sync stock.
            </div>
          )}
          <div style={{ display: "grid", gap: 10 }}>
            {solution.map((item) => (
              <div key={item.id} style={{ border: "1px solid #e0e7ef", borderRadius: 10, padding: 12, background: "#fff" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div>
                    <strong>{item.name}</strong>
                    <div style={{ fontSize: ".8rem", color: "#607d8b" }}>
                      {item.sku ? `SKU ${item.sku} · ` : ""}Qty {item.qty ?? "—"}{item.price !== null && item.price !== undefined ? ` · Price ${item.price}` : ""}
                    </div>
                    <div style={{ fontSize: ".8rem", color: "#b26a00" }}>
                      {REASON_LABEL[item.reason] || item.reason}{item.detail ? ` — ${item.detail}` : ""}
                    </div>
                  </div>
                  {item.websiteTitle && <span style={{ fontSize: ".78rem", color: "#455a64" }}>Closest: {item.websiteTitle}</span>}
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
                  {item.reason === "duplicate" ? (
                    <>
                      <button className="btn btn-secondary" onClick={() => fixDuplicate(item, "import")} disabled={busy}>Fix in imported data</button>
                      <button className="btn btn-secondary" onClick={() => fixDuplicate(item, "otaccount")} disabled={busy}>Fix in OTACCOUNT</button>
                    </>
                  ) : item.reason === "rename" ? (
                    <>
                      <button className="btn btn-success" onClick={() => openCreator(item)} disabled={busy} title="Pick the right name from the cosmetics database or type it">
                        🗂 Fix name with cosmetics…
                      </button>
                      <span style={{ fontSize: ".78rem", color: "#607d8b" }}>Only the name changes — quantity and price stay as they are.</span>
                    </>
                  ) : (
                    <>
                      <select
                        className="form-input"
                        value={linkChoice[item.id] ?? item.websiteProductId ?? ""}
                        onChange={(event) => setLinkChoice({ ...linkChoice, [item.id]: event.target.value })}
                        style={{ maxWidth: 320 }}
                      >
                        <option value="">Select existing website product…</option>
                        {(websiteProducts || []).map((product) => (
                          <option key={product.id} value={product.id}>{product.title}</option>
                        ))}
                      </select>
                      <button className="btn btn-secondary" onClick={() => linkExisting(item)} disabled={busy}>Link &amp; set stock</button>
                      {item.reason === "website-error" && (
                        <button className="btn btn-secondary" onClick={() => retrySolution(item)} disabled={busy}>Retry</button>
                      )}
                      <button className="btn btn-success" onClick={() => openCreator(item)} disabled={busy} title="Search the cosmetics database or enter the product details by hand">
                        🗂 Fix name or add…
                      </button>
                    </>
                  )}
                  <button className="btn btn-secondary" onClick={() => ignoreSolution(item)} disabled={busy}>Ignore</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {creator && (
        <div
          className="message-box-overlay"
          style={{ zIndex: 13000 }}
          onClick={() => (createBusy ? null : setCreator(null))}
        >
          <div
            className="message-box"
            style={{ width: 620, maxWidth: "94vw", maxHeight: "90vh", overflowY: "auto", textAlign: "left" }}
            onClick={(event) => event.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>{isRename ? "Fix website product name" : "Add product to website"}</h3>
            <p style={{ margin: "0 0 12px", fontSize: ".85rem", color: "#607d8b" }}>
              {isRename
                ? `“${creator.item?.name}” needs a corrected name. Pick the right item from the cosmetics database or type the name — only the website name changes, quantity and price stay as they are.`
                : `“${creator.item?.name}” is not on the live website yet. Create it here — or load it from the cosmetics database — then the imported quantity is set on the new product.`}
            </p>

            <div style={{ border: "1px solid #e0e7ef", borderRadius: 10, padding: 10, background: "#f7fafc", marginBottom: 12 }}>
              <strong style={{ fontSize: ".85rem" }}>🧪 From the cosmetics database</strong>
              <p style={{ margin: "2px 0 8px", fontSize: ".78rem", color: "#607d8b" }}>
                One click fills {isRename ? "the correct name" : "the title, SKU, barcode, price, image and description"} from WHATANAGENT.
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="form-input"
                  placeholder="Search by name or SKU…"
                  value={catalogQuery}
                  onChange={(event) => setCatalogQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      searchCatalog();
                    }
                  }}
                  style={{ flex: 1 }}
                />
                <button type="button" className="btn btn-secondary" onClick={searchCatalog} disabled={catalogBusy}>
                  {catalogBusy ? "…" : "Search"}
                </button>
              </div>
              {catalogResults.length > 0 && (
                <div style={{ display: "grid", gap: 6, marginTop: 8, maxHeight: 210, overflowY: "auto" }}>
                  {catalogResults.map((catalogItem) => (
                    <button
                      key={catalogItem.handle}
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => pickCatalog(catalogItem.handle)}
                      disabled={catalogBusy}
                      style={{ display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: 6 }}
                    >
                      {catalogItem.images?.[0]?.thumb || catalogItem.images?.[0]?.src ? (
                        <img
                          src={catalogItem.images[0].thumb || catalogItem.images[0].src}
                          alt=""
                          style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 6 }}
                        />
                      ) : (
                        <span style={{ width: 34, height: 34, borderRadius: 6, background: "#e0e7ef", display: "inline-block" }} />
                      )}
                      <span style={{ display: "grid" }}>
                        <span style={{ fontSize: ".82rem", fontWeight: 600, color: "#263238" }}>{catalogItem.title}</span>
                        <span style={{ fontSize: ".74rem", color: "#607d8b" }}>
                          {catalogItem.skus?.[0] ? `SKU ${catalogItem.skus[0]}` : "No SKU"}
                          {catalogItem.priceFrom !== null && catalogItem.priceFrom !== undefined ? ` · ${catalogItem.priceFrom}` : ""}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div style={{ display: "grid", gap: 10 }}>
              <label style={LABEL_STYLE}>
                <span>Title *</span>
                <input className="form-input" value={creator.title} onChange={(event) => updateCreatorField("title", event.target.value)} />
              </label>
              {isRename && (
                <p style={{ margin: 0, fontSize: ".8rem", color: "#1b5e20" }}>
                  Only the name is written to the website. Quantity and price are not changed.
                </p>
              )}

              <div style={{ display: isRename ? "none" : "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={LABEL_STYLE}>
                  <span>SKU</span>
                  <input className="form-input" value={creator.sku} onChange={(event) => updateCreatorField("sku", event.target.value)} />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Barcode</span>
                  <input className="form-input" value={creator.barcode} onChange={(event) => updateCreatorField("barcode", event.target.value)} />
                </label>
              </div>

              <div style={{ display: isRename ? "none" : "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={LABEL_STYLE}>
                  <span>Price</span>
                  <input className="form-input" type="number" min="0" step="0.01" value={creator.price} onChange={(event) => updateCreatorField("price", event.target.value)} />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Quantity</span>
                  <input className="form-input" type="number" min="0" step="1" value={creator.quantity} onChange={(event) => updateCreatorField("quantity", event.target.value)} />
                </label>
              </div>

              <div style={{ display: isRename ? "none" : "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label style={LABEL_STYLE}>
                  <span>Vendor</span>
                  <input className="form-input" value={creator.vendor} onChange={(event) => updateCreatorField("vendor", event.target.value)} />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Product type</span>
                  <input className="form-input" value={creator.productType} onChange={(event) => updateCreatorField("productType", event.target.value)} />
                </label>
              </div>

              <label style={isRename ? { ...LABEL_STYLE, display: "none" } : LABEL_STYLE}>
                <span>Tags</span>
                <input className="form-input" placeholder="comma, separated, tags" value={creator.tags} onChange={(event) => updateCreatorField("tags", event.target.value)} />
              </label>

              <label style={isRename ? { ...LABEL_STYLE, display: "none" } : LABEL_STYLE}>
                <span>Description</span>
                <textarea
                  className="form-input"
                  rows={3}
                  placeholder="Optional — plain text or HTML"
                  value={creator.descriptionHtml}
                  onChange={(event) => updateCreatorField("descriptionHtml", event.target.value)}
                />
              </label>

              <div style={{ display: isRename ? "none" : "grid", gap: 6, fontSize: ".8rem", color: "#455a64", fontWeight: 600 }}>
                <span>Product image</span>
                <input
                  className="form-input"
                  placeholder="https://… image URL"
                  value={creator.imageUrl}
                  onChange={(event) => {
                    updateCreatorField("imageUrl", event.target.value);
                    updateCreatorField("imagePreview", event.target.value);
                    updateCreatorField("imageAttachment", "");
                    updateCreatorField("imageFilename", "");
                  }}
                />
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <label className="btn btn-secondary" style={{ cursor: createBusy ? "wait" : "pointer", margin: 0 }}>
                    🖼 Upload image
                    <input type="file" accept="image/*" onChange={onCreatorImage} disabled={createBusy} style={{ display: "none" }} />
                  </label>
                  {creator.imageFilename && <span style={{ fontSize: ".75rem", color: "#607d8b", fontWeight: 400 }}>{creator.imageFilename}</span>}
                </div>
                {(creator.imagePreview || creator.imageUrl) && (
                  <img
                    src={creator.imagePreview || creator.imageUrl}
                    alt="Product preview"
                    style={{ width: 64, height: 64, objectFit: "cover", borderRadius: 8, border: "1px solid #e0e7ef" }}
                  />
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 16, flexWrap: "wrap" }}>
              <button className="btn btn-secondary" onClick={() => setCreator(null)} disabled={createBusy}>Cancel</button>
              <button
                className="btn btn-success"
                onClick={createWebsiteProduct}
                disabled={createBusy || !creator.title.trim()}
              >
                {createBusy ? (isRename ? "Saving…" : "Creating…") : (isRename ? "Save name on website" : "Create on website & set quantity")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
