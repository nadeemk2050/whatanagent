import { useState, useMemo, useEffect } from "react";
import { doc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { usePermissions } from "../../context/PermissionsContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { matchesSearch } from "../../utils/searchMatch";
import { pushProduct, syncAvailable } from "../../connectivity/syncToWebsite";
import WebsiteLinkButton from "../ui/WebsiteLinkButton";
import {
  FaStar,
  FaPlus,
  FaSearch,
  FaTimes,
  FaTrash,
  FaSyncAlt,
  FaCheckCircle,
  FaExclamationTriangle,
  FaArrowLeft,
  FaBoxOpen,
} from "react-icons/fa";

const FILTERS = [
  { id: "not-added", label: "Not Added Yet" },
  { id: "all", label: "All Products" },
  { id: "zero-stock", label: "Stock Zero (0)" },
  { id: "in-stock", label: "In Stock (>0)" },
  { id: "website-linked", label: "Website Linked" },
];

function isSpecialPriority(product) {
  return Boolean(product?.specialPriority || product?.inventoryPolicy === "continue");
}

function productImage(product) {
  if (!product) return "";
  if (typeof product.image === "string" && product.image.trim()) return product.image.trim();
  if (Array.isArray(product.images) && product.images.length) {
    const first = product.images[0];
    if (typeof first === "string") return first.trim();
    return String(first?.src || first?.url || "").trim();
  }
  return "";
}

function formatUpdatedAt(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}

export default function SpecialPriorityProductsView({ isActive = true, onBack }) {
  const { products, appId, dataScopeId } = useData();
  const { currentUser, userProfile } = useAuth();
  const { can } = usePermissions();
  const { showMessageBox } = useMessageBox();

  const canEdit = can("products.edit");
  const websiteConnected = syncAvailable();

  const [listSearch, setListSearch] = useState("");
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerFilter, setPickerFilter] = useState("not-added");
  const [confirmProduct, setConfirmProduct] = useState(null);
  const [busyId, setBusyId] = useState("");
  const [syncingAll, setSyncingAll] = useState(false);
  const [banner, setBanner] = useState(null); // { type: 'success' | 'warning' | 'error', text }

  useEffect(() => {
    if (!isPickerOpen) return undefined;
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (confirmProduct) setConfirmProduct(null);
      else setIsPickerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPickerOpen, confirmProduct]);

  const specialProducts = useMemo(() => {
    const base = (products || []).filter(isSpecialPriority);
    const term = String(listSearch || "").trim();
    const filtered = term
      ? base.filter((p) =>
          matchesSearch(term, [p.name, p.sku, p.id, p.barcode, p.tags, p.vendor, p.productType])
        )
      : base;
    return [...filtered].sort((a, b) => {
      const stockDiff = (Number(a.stock) || 0) - (Number(b.stock) || 0);
      if (stockDiff !== 0) return stockDiff;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  }, [products, listSearch]);

  const stats = useMemo(() => {
    const allSpecial = (products || []).filter(isSpecialPriority);
    return {
      total: allSpecial.length,
      zeroStock: allSpecial.filter((p) => (Number(p.stock) || 0) <= 0).length,
      linked: allSpecial.filter((p) => Boolean(p.websiteProductId)).length,
      unlinked: allSpecial.filter((p) => !p.websiteProductId).length,
    };
  }, [products]);

  const pickerProducts = useMemo(() => {
    const term = String(pickerSearch || "").trim();
    return (products || [])
      .filter((p) => {
        const special = isSpecialPriority(p);
        const stock = Number(p.stock) || 0;
        if (pickerFilter === "not-added" && special) return false;
        if (pickerFilter === "zero-stock" && stock > 0) return false;
        if (pickerFilter === "in-stock" && stock <= 0) return false;
        if (pickerFilter === "website-linked" && !p.websiteProductId) return false;
        if (!term) return true;
        return matchesSearch(term, [p.name, p.sku, p.id, p.barcode, p.tags, p.vendor, p.productType]);
      })
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [products, pickerSearch, pickerFilter]);

  const actorLabel = userProfile?.name || currentUser?.email || "User";

  async function saveSpecialPriority(product, enable) {
    if (!product?.id || !dataScopeId || !currentUser) return;
    if (!canEdit) {
      showMessageBox("Permission Required", "You do not have permission to edit products.");
      return;
    }
    const targetPolicy = enable ? "continue" : "deny";
    const nowIso = new Date().toISOString();
    setBusyId(product.id);
    setBanner(null);

    try {
      const ref = doc(db, `artifacts/${appId}/users/${dataScopeId}/products`, product.id);
      await updateDoc(ref, {
        specialPriority: enable,
        inventoryPolicy: targetPolicy,
        specialPriorityUpdatedAt: nowIso,
        specialPriorityUpdatedBy: actorLabel,
      });

      let websiteMessage = "";
      let bannerType = "success";

      if (product.websiteProductId && websiteConnected) {
        try {
          const result = await pushProduct(
            product,
            { inventoryPolicy: targetPolicy },
            { appId, scope: dataScopeId }
          );
          if (result.status === "updated") {
            try {
              await updateDoc(ref, {
                specialPrioritySyncedAt: new Date().toISOString(),
                websiteSyncedAt: new Date().toISOString(),
              });
            } catch {
              /* non-fatal */
            }
            websiteMessage = enable
              ? " Updated on the website (will stay available even at 0 stock)."
              : " Updated on the website (normal out-of-stock rule restored).";
          } else {
            bannerType = "warning";
            websiteMessage = ` Saved locally, but website update was ${result.status}${result.error ? ` (${result.error})` : ""}.`;
          }
        } catch (err) {
          bannerType = "warning";
          websiteMessage = ` Saved locally, but website update failed (${err.message}).`;
        }
      } else if (!product.websiteProductId) {
        bannerType = "warning";
        websiteMessage = " Saved in OTACCOUNT. This product is not linked to the website yet.";
      } else {
        bannerType = "warning";
        websiteMessage = " Saved in OTACCOUNT. Connect the website to push this setting live.";
      }

      setBanner({
        type: bannerType,
        text: `${enable ? "Added" : "Removed"} "${product.name}".${websiteMessage}`,
      });
    } catch (error) {
      setBanner({
        type: "error",
        text: `Failed to update "${product.name}": ${error.message}`,
      });
    } finally {
      setBusyId("");
      setConfirmProduct(null);
    }
  }

  function handleConfirmRemove(product) {
    showMessageBox(
      "Remove Special Priority?",
      `Remove "${product.name}" from Special Priority Products? If removed, the website will show Out of Stock when its inventory reaches zero.`,
      "confirm",
      () => saveSpecialPriority(product, false)
    );
  }

  async function handleSyncAllToWebsite() {
    if (!canEdit || !websiteConnected) return;
    const targets = (products || []).filter((p) => isSpecialPriority(p) && p.websiteProductId);
    if (!targets.length) {
      setBanner({
        type: "warning",
        text: "No website-linked Special Priority Products found to sync.",
      });
      return;
    }

    setSyncingAll(true);
    setBanner(null);
    let updated = 0;
    let failed = 0;
    const errors = [];

    for (const product of targets) {
      try {
        const result = await pushProduct(
          product,
          { inventoryPolicy: "continue" },
          { appId, scope: dataScopeId }
        );
        if (result.status === "updated") {
          updated += 1;
          try {
            const ref = doc(db, `artifacts/${appId}/users/${dataScopeId}/products`, product.id);
            await updateDoc(ref, {
              specialPrioritySyncedAt: new Date().toISOString(),
              websiteSyncedAt: new Date().toISOString(),
            });
          } catch {
            /* non-fatal */
          }
        } else {
          failed += 1;
          if (result.error) errors.push(`${product.name}: ${result.error}`);
        }
      } catch (err) {
        failed += 1;
        errors.push(`${product.name}: ${err.message}`);
      }
    }

    setSyncingAll(false);
    setBanner({
      type: failed ? "warning" : "success",
      text: `Website sync finished: ${updated} updated${failed ? `, ${failed} failed` : ""}.${errors.length ? ` (${errors[0]})` : ""}`,
    });
  }

  if (!isActive) return null;

  return (
    <div style={styles.page}>
      {/* Top hero / action bar */}
      <div style={styles.heroCard}>
        <div style={styles.heroLeft}>
          <div style={styles.heroBadge}>
            <FaStar size={12} /> Always Available On Website
          </div>
          <h1 style={styles.title}>Special Priority Products</h1>
          <p style={styles.subtitle}>
            Products in this list stay <strong>available to order on the website even when stock reaches 0</strong> and
            will never show &ldquo;Out of Stock&rdquo;. Add as many products as you need.
          </p>
        </div>

        <div style={styles.heroActions}>
          {onBack && (
            <button type="button" onClick={onBack} style={styles.secondaryBtn}>
              <FaArrowLeft size={13} /> Back
            </button>
          )}
          {websiteConnected && stats.linked > 0 && canEdit && (
            <button
              type="button"
              onClick={handleSyncAllToWebsite}
              disabled={syncingAll}
              style={styles.syncBtn}
              title="Push 'continue selling when out of stock' to every linked product in this list"
            >
              <FaSyncAlt size={13} className={syncingAll ? "spin" : ""} />
              {syncingAll ? "Syncing..." : "Sync All to Website"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (!canEdit) {
                showMessageBox("Permission Required", "You do not have permission to edit products.");
                return;
              }
              setIsPickerOpen(true);
            }}
            style={styles.addBtn}
          >
            <FaPlus size={14} /> Add Special Priority Products
          </button>
        </div>
      </div>

      {/* Status banner */}
      {banner && (
        <div
          style={{
            ...styles.banner,
            background:
              banner.type === "error"
                ? "#fef2f2"
                : banner.type === "warning"
                  ? "#fffbeb"
                  : "#ecfdf5",
            borderColor:
              banner.type === "error"
                ? "#fca5a5"
                : banner.type === "warning"
                  ? "#fcd34d"
                  : "#6ee7b7",
            color:
              banner.type === "error"
                ? "#991b1b"
                : banner.type === "warning"
                  ? "#92400e"
                  : "#065f46",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            {banner.type === "success" ? <FaCheckCircle /> : <FaExclamationTriangle />}
            {banner.text}
          </span>
          <button type="button" onClick={() => setBanner(null)} style={styles.bannerClose} aria-label="Dismiss">
            <FaTimes />
          </button>
        </div>
      )}

      {/* Summary stat cards */}
      <div style={styles.statsRow}>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>Total Priority Products</span>
          <span style={styles.statValue}>{stats.total}</span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>At Zero Stock (Still Live)</span>
          <span style={{ ...styles.statValue, color: "#b45309" }}>{stats.zeroStock}</span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>Website Linked</span>
          <span style={{ ...styles.statValue, color: "#047857" }}>{stats.linked}</span>
        </div>
        <div style={styles.statCard}>
          <span style={styles.statLabel}>Not Linked Yet</span>
          <span style={{ ...styles.statValue, color: stats.unlinked ? "#b91c1c" : "#64748b" }}>
            {stats.unlinked}
          </span>
        </div>
      </div>

      {/* Search bar for the saved special priority list */}
      <div style={styles.listCard}>
        <div style={styles.listToolbar}>
          <div style={styles.searchWrap}>
            <FaSearch size={14} style={styles.searchIcon} />
            <input
              type="text"
              placeholder="Search your special priority products by name, SKU, barcode or tag..."
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              style={styles.searchInput}
            />
            {listSearch && (
              <button
                type="button"
                onClick={() => setListSearch("")}
                style={styles.clearSearchBtn}
                aria-label="Clear search"
              >
                <FaTimes size={12} />
              </button>
            )}
          </div>
          <span style={styles.countText}>
            Showing <strong>{specialProducts.length}</strong> of <strong>{stats.total}</strong>
          </span>
        </div>

        {specialProducts.length === 0 ? (
          <div style={styles.emptyState}>
            <div style={styles.emptyIcon}>
              <FaStar size={28} />
            </div>
            <h3 style={{ margin: "10px 0 6px", color: "#1e293b" }}>
              {stats.total === 0
                ? "No Special Priority Products yet"
                : "No products match your search"}
            </h3>
            <p style={{ margin: "0 0 18px", color: "#64748b", maxWidth: 420 }}>
              {stats.total === 0
                ? "Click \"Add Special Priority Products\" to choose products that must remain available on the website even when inventory becomes zero."
                : "Try clearing the search filter to see all saved priority products."}
            </p>
            {stats.total === 0 && (
              <button type="button" onClick={() => setIsPickerOpen(true)} style={styles.addBtn}>
                <FaPlus size={14} /> Add Special Priority Products
              </button>
            )}
          </div>
        ) : (
          <div style={styles.tableWrap}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Product</th>
                  <th style={styles.th}>SKU</th>
                  <th style={{ ...styles.th, textAlign: "right" }}>Stock</th>
                  <th style={styles.th}>Website Status</th>
                  <th style={styles.th}>Added / Updated</th>
                  <th style={{ ...styles.th, textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {specialProducts.map((product) => {
                  const stock = Number(product.stock) || 0;
                  const img = productImage(product);
                  const isBusy = busyId === product.id;
                  return (
                    <tr key={product.id} style={styles.tr}>
                      <td style={styles.td}>
                        <div style={styles.productCell}>
                          {img ? (
                            <img src={img} alt="" style={styles.thumb} />
                          ) : (
                            <div style={styles.thumbPlaceholder}>
                              <FaBoxOpen size={14} color="#94a3b8" />
                            </div>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={styles.productNameRow}>
                              <FaStar size={12} color="#f59e0b" title="Special Priority Product" style={{ flexShrink: 0 }} />
                              <span style={styles.productName}>{product.name}</span>
                              {product.websiteProductId && <WebsiteLinkButton product={product} />}
                            </div>
                            {product.vendor && <div style={styles.productMeta}>{product.vendor}</div>}
                          </div>
                        </div>
                      </td>
                      <td style={styles.td}>
                        <span style={styles.skuText}>{product.sku || "—"}</span>
                      </td>
                      <td style={{ ...styles.td, textAlign: "right" }}>
                        <span
                          style={{
                            ...styles.stockBadge,
                            background: stock <= 0 ? "#fef3c7" : "#ecfdf5",
                            color: stock <= 0 ? "#92400e" : "#065f46",
                            borderColor: stock <= 0 ? "#fcd34d" : "#a7f3d0",
                          }}
                        >
                          {stock <= 0 ? "0 — Still Available" : `${stock} in stock`}
                        </span>
                      </td>
                      <td style={styles.td}>
                        {product.websiteProductId ? (
                          <span style={styles.websiteOkBadge}>
                            <FaCheckCircle size={11} /> Always Available
                          </span>
                        ) : (
                          <span style={styles.websiteWarnBadge}>
                            <FaExclamationTriangle size={11} /> Not Linked
                          </span>
                        )}
                      </td>
                      <td style={styles.td}>
                        <span style={styles.dateText}>
                          {formatUpdatedAt(product.specialPrioritySyncedAt || product.specialPriorityUpdatedAt) || "—"}
                        </span>
                      </td>
                      <td style={{ ...styles.td, textAlign: "right" }}>
                        <button
                          type="button"
                          disabled={isBusy || !canEdit}
                          onClick={() => handleConfirmRemove(product)}
                          style={styles.removeBtn}
                          title="Remove from Special Priority Products"
                        >
                          <FaTrash size={12} /> {isBusy ? "..." : "Remove"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Picker Modal */}
      {isPickerOpen && (
        <div
          style={styles.modalOverlay}
          onClick={(e) => {
            if (e.target === e.currentTarget && !confirmProduct) setIsPickerOpen(false);
          }}
        >
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <div>
                <h2 style={{ margin: 0, fontSize: "1.2rem", color: "#0f172a", display: "flex", alignItems: "center", gap: 8 }}>
                  <FaStar color="#f59e0b" /> Add Special Priority Products
                </h2>
                <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "#64748b" }}>
                  Search and filter products below. Click any product to confirm keeping it available even when inventory is zero.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setConfirmProduct(null);
                  setIsPickerOpen(false);
                }}
                style={styles.modalCloseBtn}
                aria-label="Close modal"
              >
                <FaTimes size={18} />
              </button>
            </div>

            <div style={styles.modalSearchRow}>
              <div style={styles.searchWrap}>
                <FaSearch size={14} style={styles.searchIcon} />
                <input
                  type="text"
                  autoFocus
                  placeholder="Search by product name, SKU, barcode, vendor, tag..."
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  style={styles.searchInput}
                />
                {pickerSearch && (
                  <button
                    type="button"
                    onClick={() => setPickerSearch("")}
                    style={styles.clearSearchBtn}
                    aria-label="Clear search"
                  >
                    <FaTimes size={12} />
                  </button>
                )}
              </div>
            </div>

            <div style={styles.filterChips}>
              {FILTERS.map((f) => {
                const active = pickerFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setPickerFilter(f.id)}
                    style={{
                      ...styles.chip,
                      background: active ? "#0f766e" : "#f1f5f9",
                      color: active ? "#ffffff" : "#334155",
                      borderColor: active ? "#0f766e" : "#cbd5e1",
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
              <span style={{ marginLeft: "auto", fontSize: "0.8rem", color: "#64748b", alignSelf: "center" }}>
                {pickerProducts.length} product(s)
              </span>
            </div>

            <div style={styles.pickerList}>
              {pickerProducts.length === 0 ? (
                <div style={{ padding: "36px 20px", textAlign: "center", color: "#64748b" }}>
                  No products found matching your search and filter.
                </div>
              ) : (
                pickerProducts.map((product) => {
                  const alreadyAdded = isSpecialPriority(product);
                  const stock = Number(product.stock) || 0;
                  const img = productImage(product);
                  const isBusy = busyId === product.id;
                  return (
                    <div
                      key={product.id}
                      onClick={() => {
                        if (alreadyAdded || isBusy) return;
                        setConfirmProduct(product);
                      }}
                      style={{
                        ...styles.pickerItem,
                        cursor: alreadyAdded ? "default" : "pointer",
                        background: alreadyAdded ? "#f8fafc" : "#ffffff",
                        opacity: alreadyAdded ? 0.78 : 1,
                      }}
                    >
                      <div style={styles.productCell}>
                        {img ? (
                          <img src={img} alt="" style={styles.thumb} />
                        ) : (
                          <div style={styles.thumbPlaceholder}>
                            <FaBoxOpen size={14} color="#94a3b8" />
                          </div>
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: "#0f172a", fontSize: "0.93rem" }}>
                            {product.name}
                          </div>
                          <div style={{ fontSize: "0.78rem", color: "#64748b", display: "flex", gap: 10, flexWrap: "wrap", marginTop: 2 }}>
                            {product.sku && <span>SKU: {product.sku}</span>}
                            <span style={{ color: stock <= 0 ? "#b45309" : "#047857", fontWeight: 600 }}>
                              Stock: {stock}
                            </span>
                            <span>
                              {product.websiteProductId ? "Linked to website" : "Not linked"}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div>
                        {alreadyAdded ? (
                          <span style={styles.alreadyBadge}>
                            <FaStar size={11} /> Added
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmProduct(product);
                            }}
                            style={styles.selectBtn}
                          >
                            {isBusy ? "Saving..." : "Select"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div style={styles.modalFooter}>
              <button
                type="button"
                onClick={() => {
                  setConfirmProduct(null);
                  setIsPickerOpen(false);
                }}
                style={styles.secondaryBtn}
              >
                Done
              </button>
            </div>
          </div>

          {/* Confirmation Dialog when a product is selected */}
          {confirmProduct && (
            <div style={styles.confirmOverlay}>
              <div style={styles.confirmCard}>
                <div style={styles.confirmIcon}>
                  <FaStar size={24} color="#f59e0b" />
                </div>
                <h3 style={{ margin: "10px 0 8px", color: "#0f172a", fontSize: "1.15rem" }}>
                  Make Always Available on Website?
                </h3>
                <p style={{ margin: "0 0 12px", color: "#334155", fontSize: "0.95rem", lineHeight: 1.5 }}>
                  Do you want <strong>{confirmProduct.name}</strong> to stay available in the website even if its
                  inventory is zero (never show Out of Stock)?
                </p>
                <div style={styles.confirmMeta}>
                  <span>Current stock: <strong>{Number(confirmProduct.stock) || 0}</strong></span>
                  <span>
                    {confirmProduct.websiteProductId
                      ? "Will update live on website immediately"
                      : "Not linked to website yet (saved locally)"}
                  </span>
                </div>
                <div style={styles.confirmActions}>
                  <button
                    type="button"
                    disabled={busyId === confirmProduct.id}
                    onClick={() => setConfirmProduct(null)}
                    style={styles.secondaryBtn}
                  >
                    No, Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busyId === confirmProduct.id}
                    onClick={() => saveSpecialPriority(confirmProduct, true)}
                    style={styles.addBtn}
                  >
                    {busyId === confirmProduct.id
                      ? "Saving..."
                      : "Yes, Make Available"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const styles = {
  page: {
    display: "flex",
    flexDirection: "column",
    gap: 16,
    padding: "16px 0 40px",
  },
  heroCard: {
    background: "linear-gradient(135deg, #0f766e 0%, #115e59 100%)",
    color: "#ffffff",
    borderRadius: 14,
    padding: "22px 24px",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 16,
    boxShadow: "0 6px 20px rgba(15, 118, 110, 0.18)",
  },
  heroLeft: {
    flex: "1 1 320px",
  },
  heroBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    background: "rgba(255,255,255,0.18)",
    color: "#fef3c7",
    padding: "4px 10px",
    borderRadius: 999,
    fontSize: "0.75rem",
    fontWeight: 700,
    letterSpacing: "0.3px",
    marginBottom: 8,
  },
  title: {
    margin: 0,
    fontSize: "1.6rem",
    fontWeight: 800,
    letterSpacing: "-0.3px",
  },
  subtitle: {
    margin: "6px 0 0",
    fontSize: "0.9rem",
    color: "rgba(255,255,255,0.9)",
    maxWidth: 640,
    lineHeight: 1.45,
  },
  heroActions: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    flexWrap: "wrap",
  },
  addBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    background: "#f59e0b",
    color: "#0f172a",
    border: "none",
    borderRadius: 10,
    padding: "10px 18px",
    fontWeight: 700,
    fontSize: "0.9rem",
    cursor: "pointer",
    boxShadow: "0 2px 8px rgba(245,158,11,0.35)",
  },
  syncBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 8,
    background: "rgba(255,255,255,0.16)",
    color: "#ffffff",
    border: "1px solid rgba(255,255,255,0.35)",
    borderRadius: 10,
    padding: "10px 14px",
    fontWeight: 600,
    fontSize: "0.86rem",
    cursor: "pointer",
  },
  secondaryBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 7,
    background: "#ffffff",
    color: "#334155",
    border: "1px solid #cbd5e1",
    borderRadius: 10,
    padding: "9px 15px",
    fontWeight: 600,
    fontSize: "0.88rem",
    cursor: "pointer",
  },
  banner: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    padding: "11px 14px",
    borderRadius: 10,
    border: "1px solid",
    fontSize: "0.88rem",
    fontWeight: 600,
  },
  bannerClose: {
    background: "transparent",
    border: "none",
    cursor: "pointer",
    color: "inherit",
    padding: 4,
  },
  statsRow: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
    gap: 12,
  },
  statCard: {
    background: "#ffffff",
    border: "1px solid #e2e8f0",
    borderRadius: 12,
    padding: "14px 16px",
    display: "flex",
    flexDirection: "column",
    gap: 4,
    boxShadow: "0 1px 3px rgba(15,23,42,0.04)",
  },
  statLabel: {
    fontSize: "0.78rem",
    fontWeight: 600,
    color: "#64748b",
  },
  statValue: {
    fontSize: "1.55rem",
    fontWeight: 800,
    color: "#0f172a",
  },
  listCard: {
    background: "#ffffff",
    border: "1px solid #e2e8f0",
    borderRadius: 14,
    overflow: "hidden",
    boxShadow: "0 2px 10px rgba(15,23,42,0.04)",
  },
  listToolbar: {
    padding: "14px 16px",
    borderBottom: "1px solid #e2e8f0",
    display: "flex",
    alignItems: "center",
    gap: 14,
    flexWrap: "wrap",
    background: "#f8fafc",
  },
  searchWrap: {
    position: "relative",
    flex: "1 1 280px",
    display: "flex",
    alignItems: "center",
  },
  searchIcon: {
    position: "absolute",
    left: 12,
    color: "#64748b",
    pointerEvents: "none",
  },
  searchInput: {
    width: "100%",
    padding: "9px 34px 9px 36px",
    borderRadius: 9,
    border: "1px solid #cbd5e1",
    fontSize: "0.9rem",
    outline: "none",
    background: "#ffffff",
  },
  clearSearchBtn: {
    position: "absolute",
    right: 8,
    background: "transparent",
    border: "none",
    color: "#64748b",
    cursor: "pointer",
    padding: 4,
  },
  countText: {
    fontSize: "0.84rem",
    color: "#475569",
    whiteSpace: "nowrap",
  },
  emptyState: {
    padding: "48px 20px",
    textAlign: "center",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
  },
  emptyIcon: {
    width: 60,
    height: 60,
    borderRadius: "50%",
    background: "#fef3c7",
    color: "#d97706",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  tableWrap: {
    overflowX: "auto",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
  },
  th: {
    textAlign: "left",
    padding: "11px 14px",
    fontSize: "0.78rem",
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.4px",
    color: "#475569",
    background: "#f8fafc",
    borderBottom: "1px solid #e2e8f0",
    whiteSpace: "nowrap",
  },
  tr: {
    borderBottom: "1px solid #f1f5f9",
  },
  td: {
    padding: "12px 14px",
    fontSize: "0.9rem",
    color: "#1e293b",
    verticalAlign: "middle",
  },
  productCell: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: 8,
    objectFit: "cover",
    border: "1px solid #e2e8f0",
    flexShrink: 0,
  },
  thumbPlaceholder: {
    width: 40,
    height: 40,
    borderRadius: 8,
    background: "#f1f5f9",
    border: "1px solid #e2e8f0",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  productNameRow: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontWeight: 600,
    color: "#0f172a",
  },
  productName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  productMeta: {
    fontSize: "0.76rem",
    color: "#64748b",
    marginTop: 2,
  },
  skuText: {
    fontFamily: "monospace",
    fontSize: "0.82rem",
    color: "#475569",
  },
  stockBadge: {
    display: "inline-block",
    padding: "3px 9px",
    borderRadius: 999,
    border: "1px solid",
    fontSize: "0.78rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  websiteOkBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    padding: "3px 9px",
    borderRadius: 999,
    background: "#dcfce7",
    color: "#166534",
    fontSize: "0.78rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  websiteWarnBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    padding: "3px 9px",
    borderRadius: 999,
    background: "#fef3c7",
    color: "#92400e",
    fontSize: "0.78rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  dateText: {
    fontSize: "0.82rem",
    color: "#64748b",
    whiteSpace: "nowrap",
  },
  removeBtn: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    background: "#fef2f2",
    color: "#b91c1c",
    border: "1px solid #fecaca",
    borderRadius: 8,
    padding: "6px 10px",
    fontSize: "0.8rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  modalOverlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(15, 23, 42, 0.55)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    zIndex: 1300,
  },
  modalCard: {
    background: "#ffffff",
    borderRadius: 14,
    width: "100%",
    maxWidth: 720,
    maxHeight: "88vh",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    boxShadow: "0 20px 50px rgba(15,23,42,0.28)",
  },
  modalHeader: {
    padding: "16px 20px",
    borderBottom: "1px solid #e2e8f0",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
  },
  modalCloseBtn: {
    background: "transparent",
    border: "none",
    color: "#64748b",
    cursor: "pointer",
    padding: 4,
  },
  modalSearchRow: {
    padding: "12px 20px 8px",
  },
  filterChips: {
    padding: "4px 20px 12px",
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
    borderBottom: "1px solid #e2e8f0",
  },
  chip: {
    padding: "5px 11px",
    borderRadius: 999,
    border: "1px solid",
    fontSize: "0.78rem",
    fontWeight: 600,
    cursor: "pointer",
  },
  pickerList: {
    overflowY: "auto",
    flex: 1,
    padding: "6px 12px",
  },
  pickerItem: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    padding: "10px 12px",
    borderBottom: "1px solid #f1f5f9",
    borderRadius: 8,
  },
  selectBtn: {
    background: "#0f766e",
    color: "#ffffff",
    border: "none",
    borderRadius: 8,
    padding: "6px 14px",
    fontSize: "0.82rem",
    fontWeight: 700,
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  alreadyBadge: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    background: "#fef3c7",
    color: "#92400e",
    padding: "4px 10px",
    borderRadius: 999,
    fontSize: "0.78rem",
    fontWeight: 700,
    whiteSpace: "nowrap",
  },
  modalFooter: {
    padding: "12px 20px",
    borderTop: "1px solid #e2e8f0",
    display: "flex",
    justifyContent: "flex-end",
    background: "#f8fafc",
  },
  confirmOverlay: {
    position: "fixed",
    inset: 0,
    background: "rgba(15, 23, 42, 0.55)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
    zIndex: 1400,
  },
  confirmCard: {
    background: "#ffffff",
    borderRadius: 14,
    padding: "24px",
    width: "100%",
    maxWidth: 440,
    textAlign: "center",
    boxShadow: "0 20px 50px rgba(15,23,42,0.32)",
  },
  confirmIcon: {
    width: 52,
    height: 52,
    borderRadius: "50%",
    background: "#fef3c7",
    margin: "0 auto",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmMeta: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    fontSize: "0.8rem",
    color: "#475569",
    background: "#f8fafc",
    border: "1px solid #e2e8f0",
    borderRadius: 8,
    padding: "8px 12px",
    marginBottom: 18,
  },
  confirmActions: {
    display: "flex",
    justifyContent: "center",
    gap: 10,
    flexWrap: "wrap",
  },
};
