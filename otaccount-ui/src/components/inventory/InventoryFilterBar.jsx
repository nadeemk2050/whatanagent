import { useMemo, useState } from "react";
import {
  FaFileCsv, FaListUl, FaThLarge, FaShareAlt, FaPlus, FaTrashAlt,
  FaSave, FaMinusCircle, FaTimes, FaSyncAlt, FaCloudDownloadAlt,
} from "react-icons/fa";
import { useMessageBox } from "../../context/MessageBoxContext";
import { useData } from "../../context/DataContext";
import { describePushSummary, linkLocalProducts, pushLocalProducts, summarisePush, syncNote } from "../../connectivity/syncToWebsite";
import {
  FILTER_FIELDS, OPERATOR_LABELS, activeFilterCount, buildCsv, buildInteractiveHtml,
  buildTextList, describeFilters, downloadText, fieldById, newFilter, shareFileSupported,
} from "../../connectivity/inventoryFilters";

const storageKey = () => `ot_filter_sets_${(typeof window !== "undefined" && window.OT?.site) || "site"}`;

function loadSets() {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey()) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSets(sets) {
  try { localStorage.setItem(storageKey(), JSON.stringify(sets)); } catch { /* private mode */ }
}

function siteBase() {
  if (typeof window === "undefined") return "";
  const raw = window.OT_BINDING?.url || window.OT?.url || (window.OT?.site ? "https://" + window.OT.site : "");
  if (!raw) return "";
  return (/^https?:\/\//i.test(raw) ? raw : "https://" + raw).replace(/\/+$/, "");
}

const today = () => new Date().toISOString().slice(0, 10);

const compact = { padding: "4px 7px", fontSize: ".82rem", height: 32 };

/** Small square icon button used for every action in the panel. */
function IconButton({ title, onClick, disabled, children, tone = "plain" }) {
  const palette = tone === "primary"
    ? { background: "#1b8a5a", border: "1px solid #177a4f", color: "#fff" }
    : tone === "danger"
      ? { background: "#fff", border: "1px solid #e0b4b4", color: "#b3261e" }
      : { background: "#fff", border: "1px solid #cfd8dc", color: "#455a64" };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      style={{
        display: "inline-flex", alignItems: "center", justifyContent: "center",
        width: 32, height: 32, borderRadius: 6, cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.45 : 1, ...palette,
      }}
    >
      {children}
    </button>
  );
}

/**
 * Compact filter + export toolbox.
 *
 * Mounted only while the header search icon is open, so the dashboard stays
 * clean. Actions are icon-only (title tooltips) because the old wide buttons
 * pushed the stock table too far down.
 */
export default function InventoryFilterBar({ filtered = [], filters = { mode: "and", rows: [] }, onChange, totalQty = 0 }) {
  const { showMessageBox } = useMessageBox();
  const { appId, dataScopeId } = useData();
  const [syncing, setSyncing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [layout, setLayout] = useState("list");
  const [includeImages, setIncludeImages] = useState(true);
  const [sets, setSets] = useState(() => loadSets());
  const [selectedSet, setSelectedSet] = useState("");
  const [exported, setExported] = useState("");

  const rows = filters.rows || [];
  const active = activeFilterCount(filters);
  const summary = useMemo(() => describeFilters(filters), [filters]);
  const base = siteBase();
  const fileBase = `stock-${(typeof window !== "undefined" && window.OT?.site) || "shop"}-${today()}`;

  function update(next) { onChange?.(next); }

  // Pull the live website into the workspace. The server's mirror runs on a timer too;
  // this button is the "I changed something on Shopify, show it now" path.
  async function pullFromWebsite() {
    if (!window.OT?.connectivity?.sync) {
      return showMessageBox("Not available", "This copy of the app cannot reach the website sync service.");
    }
    setPulling(true);
    try {
      const result = await window.OT.connectivity.sync(true);
      const changed = (result.updated || 0) + (result.adopted || 0) + (result.created || 0);
      showMessageBox(
        "Website sync",
        result.skipped === 'fresh'
          ? "The workspace was checked a moment ago. Nothing new was pulled."
          : changed
            ? `${changed} product(s) refreshed from the live website (names, prices, photos and stock).`
            : "Everything already matches the live website.",
      );
    } catch (error) {
      showMessageBox("Website sync failed", error.message || "Could not reach the AI Brands Agent.");
    } finally {
      setPulling(false);
    }
  }

  function addRow(field) {
    update({ ...filters, rows: [...rows, newFilter(field)] });
  }

  function patchRow(id, patch) {
    update({ ...filters, rows: rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  }

  function changeField(row, field) {
    const definition = fieldById(field);
    patchRow(row.id, { field, op: definition.ops[0], value: "", value2: "" });
  }

  function removeRow(id) {
    update({ ...filters, rows: rows.filter((row) => row.id !== id) });
  }

  function clearAll() {
    update({ mode: "and", rows: [] });
    setSelectedSet("");
  }

  function saveCurrentSet() {
    if (active === 0) return showMessageBox("Nothing to save", "Add at least one complete filter first.");
    const name = window.prompt("Name this filter set:", summary || "My filter");
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const next = [...sets.filter((set) => set.name !== trimmed), { name: trimmed, filters: JSON.parse(JSON.stringify(filters)), savedAt: new Date().toISOString() }];
    saveSets(next);
    setSets(next);
    setSelectedSet(trimmed);
    showMessageBox("Filter saved", `"${trimmed}" is available in the saved list.`);
  }

  function loadSet(name) {
    setSelectedSet(name);
    const found = sets.find((set) => set.name === name);
    if (found) update(JSON.parse(JSON.stringify(found.filters)));
  }

  function deleteSet() {
    if (!selectedSet) return;
    const next = sets.filter((set) => set.name !== selectedSet);
    saveSets(next);
    setSets(next);
    setSelectedSet("");
  }

  function htmlFor(chosenLayout) {
    return buildInteractiveHtml({
      products: filtered,
      layout: chosenLayout,
      siteBase: base,
      title: `Stock list — ${(typeof window !== "undefined" && window.OT?.name) || window.OT?.site || ""}`.trim(),
      includeImages,
      filterText: summary,
    });
  }

  function downloadHtml(chosenLayout = layout) {
    const html = htmlFor(chosenLayout);
    downloadText(`${fileBase}-${chosenLayout}.html`, html, "text/html;charset=utf-8");
    setExported(chosenLayout === "cards" ? "Thumbnail HTML downloaded." : "List HTML downloaded.");
  }

  function downloadCsv() {
    downloadText(`${fileBase}.csv`, buildCsv(filtered, base), "text/csv;charset=utf-8");
    setExported("CSV downloaded.");
  }

  async function copyTextList() {
    const text = buildTextList(filtered, base, `Stock list — ${filtered.length} item(s)`);
    try {
      await navigator.clipboard.writeText(text);
      showMessageBox("Copied", "The list with clickable links is on your clipboard — paste it into WhatsApp or email.");
    } catch {
      showMessageBox("Copy failed", "Your browser blocked the clipboard. Use the HTML download instead.");
    }
  }

  async function linkUnlinkedProducts() {
    setSyncing(true);
    try {
      const list = await window.OT.connectivity.products(true);
      const website = list.products || [];
      const result = await linkLocalProducts({
        appId, scope: dataScopeId, localProducts: filtered, websiteProducts: website, siteBase: siteBase(),
      });
      let media = null;
      try { media = await window.OT.connectivity.backfillMedia(); } catch { media = null; }
      showMessageBox(
        "Link check finished",
        `${result.linked.length} of ${filtered.length} product(s) linked by SKU or name`
        + (result.unmatched.length ? ` · ${result.unmatched.length} not found on the website` : "")
        + (result.failed.length ? ` · ${result.failed.length} failed (${result.failed[0].error})` : "")
        + (media ? ` · ${media.images || 0} image(s) filled` : "")
        + ". Press the sync button again to send their quantities.",
      );
    } catch (error) {
      showMessageBox("Linking failed", error.message);
    } finally {
      setSyncing(false);
    }
  }

  async function pushStockToWebsite() {
    if (!filtered.length) return;
    const summary = summarisePush(filtered);

    // Nothing to write is not an error; explain it and offer to link first.
    if (!summary.linked) {
      showMessageBox(
        "Nothing is linked yet",
        `${describePushSummary(summary)} Link these items to the live website by SKU or name now?`,
        "confirm",
        linkUnlinkedProducts,
      );
      return;
    }

    showMessageBox(
      "Send stock to the website?",
      `${describePushSummary(summary)}\n\nWebsite quantities are replaced with these OTACCOUNT values.`,
      "confirm",
      async () => {
        setSyncing(true);
        try {
          const results = await pushLocalProducts({
            appId, scope: dataScopeId, productIds: filtered.map((product) => product.id), fields: ["stock"],
          });
          const stockByName = new Map(filtered.map((product) => [product.name, Number(product.stock) || 0]));
          const units = results.updated.reduce((sum, name) => sum + (stockByName.get(name) || 0), 0);
          showMessageBox(
            "Website stock update",
            results.updated.length
              ? `${results.updated.length} product(s), ${units} unit(s) in total, now match OTACCOUNT on the website.${syncNote(results)}`
              : `No linked products were updated.${syncNote(results)}`,
          );
        } catch (error) {
          showMessageBox("Website update failed", error.message);
        } finally {
          setSyncing(false);
        }
      },
    );
  }

  async function shareHtml() {
    const html = htmlFor(layout);
    const filename = `${fileBase}-${layout}.html`;
    try {
      const file = new File([html], filename, { type: "text/html" });
      if (shareFileSupported() && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Stock list — ${(typeof window !== "undefined" && window.OT?.name) || ""}`.trim(),
          text: `${filtered.length} product(s) · total quantity ${totalQty}`,
        });
        setExported("Shared.");
        return;
      }
    } catch {
      /* fall through to download */
    }
    downloadText(filename, html, "text/html;charset=utf-8");
    showMessageBox(
      "Saved to share",
      "This browser cannot attach a file to the share sheet, so the HTML file was downloaded. Attach it in WhatsApp or email — it stays clickable.",
    );
  }

  return (
    <div className="inventory-filter-bar" style={{ marginBottom: 12 }}>
      {/* summary + actions, kept to one compact row */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontSize: ".84rem", color: "#455a64" }}>
          <strong>{filtered.length}</strong> product(s) · total qty <strong>{totalQty}</strong>
          {active > 0 && summary ? <span style={{ color: "#607d8b" }}> · {summary}</span> : null}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 6, alignItems: "center" }}>
          <IconButton title="Push the filtered stock quantities to the website" onClick={pushStockToWebsite} disabled={!filtered.length || syncing}><FaSyncAlt size={14} /></IconButton>
          <IconButton title="Pull the latest names, prices, photos and stock from the website" onClick={pullFromWebsite} disabled={pulling}><FaCloudDownloadAlt size={14} /></IconButton>
          <IconButton title="Download CSV" onClick={downloadCsv} disabled={!filtered.length}><FaFileCsv size={14} /></IconButton>
          <IconButton title="Download interactive HTML list" onClick={() => downloadHtml("list")} disabled={!filtered.length}><FaListUl size={14} /></IconButton>
          <IconButton title="Download thumbnail cards with quantities" onClick={() => downloadHtml("cards")} disabled={!filtered.length}><FaThLarge size={14} /></IconButton>
          <IconButton title="Share list or thumbnail cards" onClick={() => { setExported(""); setShareOpen(true); }} disabled={!filtered.length} tone="primary"><FaShareAlt size={14} /></IconButton>
        </div>
      </div>

      {/* filter builder, compact controls */}
      <div style={{ marginTop: 8, border: "1px solid #dfe7e3", borderRadius: 10, padding: 10, background: "#fff" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: rows.length ? 8 : 0 }}>
          <span style={{ fontSize: ".82rem", color: "#607d8b" }}>Match</span>
          <select className="form-input" value={filters.mode || "and"} onChange={(event) => update({ ...filters, mode: event.target.value })} style={{ ...compact, width: 130 }}>
            <option value="and">all conditions</option>
            <option value="or">any condition</option>
          </select>
          <span style={{ fontSize: ".78rem", color: "#90a4ae" }}>{active} active · unlimited conditions</span>
        </div>

        {rows.map((row) => {
          const definition = fieldById(row.field);
          return (
            <div key={row.id} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
              <select className="form-input" value={row.field} onChange={(event) => changeField(row, event.target.value)} style={{ ...compact, maxWidth: 160 }}>
                {FILTER_FIELDS.map((field) => <option key={field.id} value={field.id}>{field.label}</option>)}
              </select>
              <select className="form-input" value={row.op} onChange={(event) => patchRow(row.id, { op: event.target.value })} style={{ ...compact, maxWidth: 150 }}>
                {definition.ops.map((op) => <option key={op} value={op}>{OPERATOR_LABELS[op] || op}</option>)}
              </select>

              {definition.type === "choice" || row.op === "has" || row.op === "missing" ? null : definition.id === "source" ? (
                <select className="form-input" value={row.value} onChange={(event) => patchRow(row.id, { value: event.target.value })} style={{ ...compact, maxWidth: 170 }}>
                  <option value="">Choose source…</option>
                  {(definition.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                </select>
              ) : (
                <>
                  <input
                    className="form-input"
                    type={definition.type === "number" ? "number" : "text"}
                    step={definition.type === "number" ? "any" : undefined}
                    placeholder={definition.type === "number" ? "Value" : "Text"}
                    value={row.value ?? ""}
                    onChange={(event) => patchRow(row.id, { value: event.target.value })}
                    style={{ ...compact, maxWidth: 140 }}
                  />
                  {row.op === "between" && (
                    <input
                      className="form-input"
                      type="number"
                      step="any"
                      placeholder="and"
                      value={row.value2 ?? ""}
                      onChange={(event) => patchRow(row.id, { value2: event.target.value })}
                      style={{ ...compact, maxWidth: 110 }}
                    />
                  )}
                </>
              )}

              <IconButton title="Remove this filter" onClick={() => removeRow(row.id)} tone="danger"><FaTimes size={12} /></IconButton>
            </div>
          );
        })}

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
          <IconButton title="Add another filter" onClick={() => addRow("name")} tone="primary"><FaPlus size={13} /></IconButton>
          <IconButton title="Clear all filters" onClick={clearAll} disabled={!rows.length}><FaTrashAlt size={13} /></IconButton>
          <IconButton title="Save this filter set" onClick={saveCurrentSet} disabled={active === 0}><FaSave size={13} /></IconButton>
          <select className="form-input" value={selectedSet} onChange={(event) => loadSet(event.target.value)} style={{ ...compact, maxWidth: 200, marginLeft: 4 }}>
            <option value="">Saved filter sets…</option>
            {sets.map((set) => <option key={set.name} value={set.name}>{set.name}</option>)}
          </select>
          <IconButton title="Delete the selected saved filter" onClick={deleteSet} disabled={!selectedSet} tone="danger"><FaMinusCircle size={13} /></IconButton>
        </div>
      </div>

      {shareOpen && (
        <div className="message-box-overlay" style={{ display: "flex", zIndex: 12000 }}>
          <div className="message-box" style={{ width: "min(560px, 96vw)" }}>
            <h3>Share stock list</h3>
            <p style={{ fontSize: ".85rem", color: "#607d8b", marginTop: 0 }}>
              {filtered.length} product(s) · total quantity {totalQty}.
              The file is self-contained and every item opens its product page.
            </p>

            <div style={{ display: "flex", gap: 14, flexWrap: "wrap", margin: "10px 0" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: ".87rem" }}>
                <input type="radio" checked={layout === "list"} onChange={() => setLayout("list")} />
                List wise (rows)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: ".87rem" }}>
                <input type="radio" checked={layout === "cards"} onChange={() => setLayout("cards")} />
                Thumbnail boxes (image + quantity)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: ".87rem" }}>
                <input type="checkbox" checked={includeImages} onChange={(event) => setIncludeImages(event.target.checked)} />
                Include product images
              </label>
            </div>

            {exported && <p style={{ fontSize: ".82rem", color: "#1b5e20" }}>{exported}</p>}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 8 }}>
              <button className="btn btn-success" onClick={shareHtml}>Share / save file</button>
              <button className="btn btn-secondary" onClick={() => downloadHtml()}>Download HTML</button>
              <button className="btn btn-secondary" onClick={copyTextList}>Copy text list</button>
              <button className="btn btn-secondary" onClick={() => { setShareOpen(false); setExported(""); }}>Close</button>
            </div>
            <p style={{ fontSize: ".75rem", color: "#90a4ae", marginBottom: 0 }}>
              Tip: on a phone the share sheet sends the HTML file directly to WhatsApp, Telegram or Mail. On desktop it downloads the file to attach.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
