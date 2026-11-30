import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, getDocs, setDoc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { useData } from "../../context/DataContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import {
  analyseRows, buildImportDocs, buildWebsiteSeedDocs, chunk, cleanName, cleanSku,
  parseInventoryFile, solutionRecord,
} from "../../connectivity/inventorySync";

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
  "website-error": "Website write failed",
};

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
  const { showMessageBox } = useMessageBox();
  const scope = dataScopeId;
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
      // A backup is not a stock-count file. Point the operator at the real restore
      // instead of failing later with "No rows found".
      if (/\.json$/i.test(file.name)) {
        let raw = null;
        try { raw = JSON.parse(await file.text()); } catch { raw = null; }
        const looksLikeBackup = raw && (raw.format === "otaccount-backup"
          || Array.isArray(raw.docs)
          || (raw.data && (raw.data.products || raw.data.purchaseInvoices || raw.data.salesVouchers))
          || (raw.collections && typeof raw.collections === "object"));
        if (looksLikeBackup) {
          showMessageBox(
            "This is a backup file",
            "Use the main menu → Restore Full Backup to restore a backup. This upload box is only for stock-count files (CSV, Excel or a JSON list of rows).",
          );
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
            ...(row.priceNum !== null && row.priceNum !== undefined ? { price: Number(row.priceNum).toFixed(2) } : {}),
          });
          updated += 1;
        } catch (error) {
          failures.push(solutionRecord(row, "website-error", error.message));
        }
      }
      await persistSolution(failures);
      if (failures.length) setShowSolution(true);
      setStep("synced");
      showMessageBox("Website updated", `${updated} product(s) overridden on the website. ${failures.length} row(s) sent to the Solution Centre.`);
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

  async function createOnWebsite(item) {
    setBusy(true);
    try {
      const price = item.price !== null && item.price !== undefined && Number.isFinite(Number(item.price))
        ? Number(item.price).toFixed(2) : "0.00";
      const created = await window.OT.connectivity.store("products", {
        method: "POST",
        body: {
          title: item.name,
          status: "active",
          variants: [{ price, ...(item.sku ? { sku: item.sku } : {}) }],
        },
      });
      const product = created?.product;
      const variantId = product?.variants?.[0]?.id;
      const quantity = Number(item.qty) || 0;
      if (variantId && quantity > 0) {
        await window.OT.connectivity.setStock({ variantId, available: quantity });
      }
      if (product?.id) {
        await window.OT.importDocs([{
          path: productsPath,
          id: `web-${product.id}`,
          data: {
            name: item.name,
            stock: quantity,
            ...(item.sku ? { sku: item.sku } : {}),
            ...(item.price !== null && item.price !== undefined ? { price: Number(item.price) } : {}),
            websiteProductId: String(product.id),
            ...(variantId ? { websiteVariantId: String(variantId) } : {}),
            ...(product.handle ? { websiteHandle: product.handle } : {}),
            ...(product.image ? { image: product.image } : {}),
            ...(product.handle && siteBase ? { websiteUrl: `${siteBase.replace(/\/+$/, "")}/products/${encodeURIComponent(product.handle)}` } : {}),
            source: "solution",
            importedAt: new Date().toISOString(),
          },
        }]);
      }
      await removeSolution(item.id);
      await refreshWebsite().catch(() => {});
      showMessageBox("Created on website", `"${item.name}" was created on the website with quantity ${quantity}.`);
    } catch (error) {
      showMessageBox("Create failed", error.message);
    } finally {
      setBusy(false);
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
        ...(item.price !== null && item.price !== undefined ? { price: Number(item.price).toFixed(2) } : {}),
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
      } else if (item.websiteProductId && item.websiteVariantId) {
        await window.OT.connectivity.updateProduct({
          productId: item.websiteProductId,
          variantId: item.websiteVariantId,
          quantity: qty,
        });
      } else {
        const local = findLocal(item);
        if (local) await updateDoc(doc(db, productsPath, local.id), { stock: qty });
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
                    <td style={{ padding: 8 }}>{row.name}</td>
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
              <strong>4. Update this stock in website?</strong>
              <p style={{ margin: "4px 0 10px", fontSize: ".83rem", color: "#455a64" }}>
                Yes overrides the website quantities with the values above. Rows that are not on the website, fuzzy or duplicated are kept in the Solution Centre for a decision.
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn btn-success" onClick={() => updateWebsite("yes")} disabled={busy}>{busy ? "Updating website…" : "Yes, override website stock"}</button>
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
                      <button className="btn btn-success" onClick={() => createOnWebsite(item)} disabled={busy}>Create new website product</button>
                    </>
                  )}
                  <button className="btn btn-secondary" onClick={() => ignoreSolution(item)} disabled={busy}>Ignore</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
