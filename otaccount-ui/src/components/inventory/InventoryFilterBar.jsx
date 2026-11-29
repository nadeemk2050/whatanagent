import { useMemo, useState } from "react";
import { useMessageBox } from "../../context/MessageBoxContext";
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

/**
 * Unlimited multi-filter builder with saved sets, plus the export/share menu.
 * It never owns the product list: `onChange` hands the filter object back to
 * App.jsx, which applies it next to the header search.
 */
export default function InventoryFilterBar({ filtered = [], filters = { mode: "and", rows: [] }, onChange }) {
  const { showMessageBox } = useMessageBox();
  const [open, setOpen] = useState(false);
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

  async function shareHtml() {
    const html = htmlFor(layout);
    const filename = `${fileBase}-${layout}.html`;
    try {
      const file = new File([html], filename, { type: "text/html" });
      if (shareFileSupported() && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `Stock list — ${(typeof window !== "undefined" && window.OT?.name) || ""}`.trim(),
          text: `${filtered.length} product(s) · total quantity ${filtered.reduce((sum, product) => sum + (Number(product.stock) || 0), 0)}`,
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
    <div className="inventory-filter-bar" style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn btn-secondary" onClick={() => setOpen((value) => !value)}>
          🔎 Filters {active > 0 ? `(${active})` : ""}
        </button>
        <span style={{ fontSize: ".85rem", color: "#607d8b" }}>
          {filtered.length} product(s) shown{active > 0 && summary ? ` · ${summary}` : ""}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" onClick={downloadCsv} disabled={!filtered.length}>CSV</button>
          <button className="btn btn-secondary" onClick={() => downloadHtml("list")} disabled={!filtered.length}>HTML list</button>
          <button className="btn btn-secondary" onClick={() => downloadHtml("cards")} disabled={!filtered.length}>HTML cards</button>
          <button className="btn btn-success" onClick={() => { setExported(""); setShareOpen(true); }} disabled={!filtered.length}>Share…</button>
        </div>
      </div>

      {open && (
        <div style={{ marginTop: 10, border: "1px solid #dfe7e3", borderRadius: 10, padding: 12, background: "#fff" }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
            <label style={{ fontSize: ".82rem" }}>
              Match&nbsp;
              <select className="form-input" value={filters.mode || "and"} onChange={(event) => update({ ...filters, mode: event.target.value })} style={{ width: 120 }}>
                <option value="and">all conditions</option>
                <option value="or">any condition</option>
              </select>
            </label>
            <span style={{ fontSize: ".82rem", color: "#607d8b" }}>Unlimited conditions — add as many as you need.</span>
          </div>

          {rows.map((row) => {
            const definition = fieldById(row.field);
            return (
              <div key={row.id} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                <select className="form-input" value={row.field} onChange={(event) => changeField(row, event.target.value)} style={{ maxWidth: 170 }}>
                  {FILTER_FIELDS.map((field) => <option key={field.id} value={field.id}>{field.label}</option>)}
                </select>
                <select className="form-input" value={row.op} onChange={(event) => patchRow(row.id, { op: event.target.value })} style={{ maxWidth: 150 }}>
                  {definition.ops.map((op) => <option key={op} value={op}>{OPERATOR_LABELS[op] || op}</option>)}
                </select>

                {definition.type === "choice" || row.op === "has" || row.op === "missing" ? null : definition.id === "source" ? (
                  <select className="form-input" value={row.value} onChange={(event) => patchRow(row.id, { value: event.target.value })} style={{ maxWidth: 170 }}>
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
                      style={{ maxWidth: 150 }}
                    />
                    {row.op === "between" && (
                      <input
                        className="form-input"
                        type="number"
                        step="any"
                        placeholder="and"
                        value={row.value2 ?? ""}
                        onChange={(event) => patchRow(row.id, { value2: event.target.value })}
                        style={{ maxWidth: 110 }}
                      />
                    )}
                  </>
                )}

                <button className="btn btn-secondary" onClick={() => removeRow(row.id)} title="Remove this filter">✕</button>
              </div>
            );
          })}

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
            <button className="btn btn-secondary" onClick={() => addRow("name")}>＋ Add filter</button>
            <button className="btn btn-secondary" onClick={clearAll} disabled={!rows.length}>Clear filters</button>
            <span style={{ width: 8 }} />
            <button className="btn btn-secondary" onClick={saveCurrentSet} disabled={active === 0}>Save filter set</button>
            <select className="form-input" value={selectedSet} onChange={(event) => loadSet(event.target.value)} style={{ maxWidth: 220 }}>
              <option value="">Saved filter sets…</option>
              {sets.map((set) => <option key={set.name} value={set.name}>{set.name}</option>)}
            </select>
            <button className="btn btn-secondary" onClick={deleteSet} disabled={!selectedSet}>Delete saved</button>
          </div>
        </div>
      )}

      {shareOpen && (
        <div className="message-box-overlay" style={{ display: "flex", zIndex: 12000 }}>
          <div className="message-box" style={{ width: "min(560px, 96vw)" }}>
            <h3>Share stock list</h3>
            <p style={{ fontSize: ".85rem", color: "#607d8b", marginTop: 0 }}>
              {filtered.length} product(s) · total quantity {filtered.reduce((sum, product) => sum + (Number(product.stock) || 0), 0)}.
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
