import { Fragment, useState, useEffect, useMemo } from "react";
import { useAuth } from "../../context/AuthContext";
import { useData } from "../../context/DataContext";
import { collection, query, onSnapshot } from "firebase/firestore";
import { db } from "../../firebase";
import {
    FaHistory, FaSearch, FaTimes, FaSortAmountDown, FaSortAmountUp,
    FaFileExcel, FaArrowLeft, FaListUl, FaAlignLeft, FaFilter,
    FaSyncAlt, FaExternalLinkAlt, FaCloudUploadAlt, FaExclamationTriangle,
    FaTrash,
} from "react-icons/fa";
import * as XLSX from "xlsx";
import { matchesSearch } from "../../utils/searchMatch";
import {
    formatDateDDMMYYYY,
    formatTimeShort,
    formatDateTimeDDMMYYYY,
    toISODateKey,
} from "../../utils/dateFormat";
import { invoiceImageSrc } from "../../connectivity/invoiceImages";
import { removeOutboxEntry } from "../../connectivity/voucherOutbox";

function formatMoney(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function resolveLineItem(item, productMap) {
    const p = productMap.get(item.productId) || null;
    const name = item.productName || item.name || p?.name || item.productId || "Unknown product";
    const sku = item.sku || p?.sku || "";
    const qty = Number(item.quantity) || 0;
    const rawRate = item.rate ?? item.sellPrice ?? item.unitPrice ?? item.price;
    const hasSavedRate = rawRate !== undefined && rawRate !== null && rawRate !== "" && Number.isFinite(Number(rawRate));
    const fallbackRate = p && p.price !== undefined && p.price !== null && p.price !== "" && Number.isFinite(Number(p.price))
        ? Number(p.price)
        : null;
    const rate = hasSavedRate ? Number(rawRate) : fallbackRate;
    const rateSource = hasSavedRate ? "saved" : (fallbackRate !== null ? "catalogue" : "none");
    const lineTotal = rate !== null ? qty * rate : null;
    return {
        ...item,
        resolvedName: name,
        resolvedSku: sku,
        qty,
        rate,
        rateSource,
        lineTotal,
        currentStock: p?.stock,
        barcode: p?.barcode || "",
        vendor: p?.vendor || "",
        tags: p?.tags || "",
        productType: p?.productType || "",
    };
}

function itemSummaryText(resolvedItems) {
    if (!resolvedItems.length) return "";
    return resolvedItems
        .map(it => {
            const ratePart = it.rate !== null ? ` @ ${formatMoney(it.rate)}` : "";
            return `${it.resolvedName} x${it.qty}${ratePart}`;
        })
        .join(" | ");
}

export default function LogHistoryModal({ isOpen, onClose, onViewTransaction }) {
    const { currentUser } = useAuth();
    const {
        appId,
        dataScopeId,
        ownerId,
        products = [],
        pendingVouchers = [],
        outboxSyncing,
        syncPendingVouchersNow,
        refreshPendingOutbox,
    } = useData();

    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [sortOrder, setSortOrder] = useState("desc");
    const [isSearchOpen, setIsSearchOpen] = useState(true);
    const [detailed, setDetailed] = useState(false);
    const [showFilters, setShowFilters] = useState(false);
    const [typeFilter, setTypeFilter] = useState("all");
    const [statusFilter, setStatusFilter] = useState("all");
    const [byFilter, setByFilter] = useState("all");
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");
    const [selectedLog, setSelectedLog] = useState(null);

    const targetScope = dataScopeId || ownerId || currentUser?.uid;

    const productMap = useMemo(() => {
        const map = new Map();
        for (const p of products || []) {
            if (p && p.id) map.set(p.id, p);
        }
        return map;
    }, [products]);

    useEffect(() => {
        if (!isOpen || !currentUser || !targetScope) return;

        const qPurchase = query(collection(db, `artifacts/${appId}/users/${targetScope}/purchaseInvoices`));
        const qSales = query(collection(db, `artifacts/${appId}/users/${targetScope}/salesVouchers`));
        const qProductLogs = query(collection(db, `artifacts/${appId}/users/${targetScope}/productLogs`));
        const qVoucherLogs = query(collection(db, `artifacts/${appId}/users/${targetScope}/voucherLogs`));

        let purchaseLogs = [];
        let salesLogs = [];
        let productLogs = [];
        let deletedVoucherLogs = [];

        function mergeAndSet() {
            const all = [...purchaseLogs, ...salesLogs, ...deletedVoucherLogs, ...productLogs];
            all.sort((a, b) => new Date(b.timestamp || b.date || 0) - new Date(a.timestamp || a.date || 0));
            setLogs(all);
            setLoading(false);
        }

        const unsubPurchase = onSnapshot(qPurchase, (snapshot) => {
            purchaseLogs = snapshot.docs.map(docSnap => {
                const data = docSnap.data();
                return {
                    id: docSnap.id,
                    ...data,
                    type: "Purchase",
                    partyName: data.refNo || "N/A",
                    refNo: data.refNo || "-",
                    totalQty: (data.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
                    syncState: "synced",
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history purchase listener error:", err);
            setLoading(false);
        });

        const unsubSales = onSnapshot(qSales, (snapshot) => {
            salesLogs = snapshot.docs.map(docSnap => {
                const data = docSnap.data();
                return {
                    id: docSnap.id,
                    ...data,
                    type: "Sale",
                    partyName: data.buyerName || "N/A",
                    refNo: data.refNo || "-",
                    totalQty: (data.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
                    syncState: "synced",
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history sales listener error:", err);
            setLoading(false);
        });

        // Deleted vouchers snapshot log
        const unsubVoucherLogs = onSnapshot(qVoucherLogs, (snapshot) => {
            deletedVoucherLogs = snapshot.docs.map(docSnap => {
                const data = docSnap.data();
                const isPurchase = String(data.type || "").toLowerCase() === "purchase";
                return {
                    id: docSnap.id,
                    ...data,
                    type: isPurchase ? "Purchase" : "Sale",
                    partyName: isPurchase ? (data.refNo || "N/A") : (data.buyerName || "N/A"),
                    refNo: data.refNo || "-",
                    totalQty: (data.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
                    status: data.status || "Deleted",
                    createdBy: data.deletedBy || data.lastEditedBy || data.createdBy || "Unknown",
                    syncState: "synced",
                    isDeletedVoucher: true,
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history voucher log listener error:", err);
        });

        // Catalogue activity (created / changed / deleted / imported)
        const unsubProductLogs = onSnapshot(qProductLogs, (snapshot) => {
            productLogs = snapshot.docs.map(docSnap => {
                const data = docSnap.data();
                const action = String(data.action || "").toLowerCase();
                const status = action === "created" ? "Created"
                    : action === "deleted" ? "Deleted"
                        : action === "imported" ? "Imported"
                            : "Updated";
                const at = data.timestamp || new Date().toISOString();
                return {
                    id: docSnap.id,
                    ...data,
                    type: "Product",
                    partyName: data.productName || data.productId || "Unknown product",
                    refNo: data.productId || "-",
                    totalQty: Number(data.stock) || 0,
                    status,
                    createdBy: data.by || "Unknown",
                    date: at,
                    timestamp: at,
                    isProductLog: true,
                    syncState: "synced",
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history product log listener error:", err);
        });

        return () => {
            unsubPurchase();
            unsubSales();
            unsubVoucherLogs();
            unsubProductLogs();
        };
    }, [isOpen, currentUser, appId, targetScope]);

    // Merge server logs with any device-local unsynced vouchers from the outbox.
    const enrichedLogs = useMemo(() => {
        const serverIds = new Set(logs.map(l => l.id));
        const pendingRows = (pendingVouchers || [])
            .filter(entry => entry && !serverIds.has(entry.id))
            .map(entry => {
                const data = entry.voucherData || {};
                const isPurchase = entry.type === "purchase";
                const items = Array.isArray(data.items) ? data.items : [];
                return {
                    id: entry.id,
                    ...data,
                    type: isPurchase ? "Purchase" : "Sale",
                    partyName: isPurchase ? (data.refNo || "N/A") : (data.buyerName || "N/A"),
                    refNo: isPurchase ? (data.refNo || "-") : (data.refNo || "-"),
                    totalQty: items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
                    syncState: entry.status === "error" ? "error" : "pending",
                    syncError: entry.lastError || "",
                    isOutboxOnly: true,
                    outboxEntry: entry,
                };
            });

        const combined = [...pendingRows, ...logs];
        return combined.map(log => {
            const rawItems = Array.isArray(log.items) ? log.items : [];
            const resolvedItems = rawItems.map(item => resolveLineItem(item, productMap));
            const totalValue = resolvedItems.reduce((sum, it) => sum + (it.lineTotal ?? 0), 0);
            const hasAnyPrice = resolvedItems.some(it => it.lineTotal !== null);
            const byUser = log.isDeletedVoucher
                ? (log.deletedBy || log.lastEditedBy || log.createdBy || "Unknown")
                : (log.editCount > 0 ? (log.lastEditedBy || log.createdBy || "Unknown") : (log.createdBy || log.by || "Unknown"));
            const baseStatus = log.status || (log.editCount > 0 ? "Edited" : "Created");

            // Derive the 4 voucher date fields cleanly
            const vchrDateRaw = log.date || null;
            const createdRaw = log.createdAt
                || log.savedOnDeviceAt
                || (log.isProductLog && baseStatus === "Created" ? log.timestamp : null)
                || (!log.isProductLog && !(log.editCount > 0) && !log.isDeletedVoucher ? log.timestamp : null);
            const modifiedRaw = log.modifiedAt
                || log.lastEditedAt
                || (log.isProductLog && (baseStatus === "Updated" || baseStatus === "Imported") ? log.timestamp : null)
                || (!log.isProductLog && log.editCount > 0 ? log.timestamp : null);
            const deletedRaw = log.deletedAt
                || (baseStatus === "Deleted" ? log.timestamp : null);

            const vchrDateStr = formatDateDDMMYYYY(vchrDateRaw, "—");
            const vchrCreatedDateStr = formatDateDDMMYYYY(createdRaw, "—");
            const vchrCreatedTimeStr = formatTimeShort(createdRaw, "");
            const vchrModifiedDateStr = formatDateDDMMYYYY(modifiedRaw, "—");
            const vchrModifiedTimeStr = formatTimeShort(modifiedRaw, "");
            const vchrDeletedDateStr = formatDateDDMMYYYY(deletedRaw, "—");
            const vchrDeletedTimeStr = formatTimeShort(deletedRaw, "");

            return {
                ...log,
                resolvedItems,
                totalValue: hasAnyPrice ? totalValue : null,
                byUser,
                baseStatus,
                vchrDateRaw,
                createdRaw,
                modifiedRaw,
                deletedRaw,
                vchrDateStr,
                vchrCreatedDateStr,
                vchrCreatedTimeStr,
                vchrModifiedDateStr,
                vchrModifiedTimeStr,
                vchrDeletedDateStr,
                vchrDeletedTimeStr,
                displayDateStr: vchrDateStr,
                displayTimeStr: formatTimeShort(log.timestamp, ""),
            };
        });
    }, [logs, pendingVouchers, productMap]);

    const distinctUsers = useMemo(() => {
        const users = new Set();
        for (const log of enrichedLogs) {
            if (log.byUser) users.add(log.byUser);
            if (log.createdBy) users.add(log.createdBy);
            if (log.lastEditedBy) users.add(log.lastEditedBy);
            if (log.deletedBy) users.add(log.deletedBy);
        }
        return [...users].filter(Boolean).sort((a, b) => a.localeCompare(b));
    }, [enrichedLogs]);

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (typeFilter !== "all") count += 1;
        if (statusFilter !== "all") count += 1;
        if (byFilter !== "all") count += 1;
        if (dateFrom) count += 1;
        if (dateTo) count += 1;
        return count;
    }, [typeFilter, statusFilter, byFilter, dateFrom, dateTo]);

    const filteredLogs = useMemo(() => {
        const result = enrichedLogs.filter(log => {
            if (typeFilter !== "all" && log.type !== typeFilter) return false;
            if (statusFilter !== "all") {
                if (statusFilter === "pending") {
                    if (log.syncState !== "pending") return false;
                } else if (statusFilter === "error") {
                    if (log.syncState !== "error") return false;
                } else if (String(log.baseStatus).toLowerCase() !== statusFilter.toLowerCase()) {
                    return false;
                }
            }
            if (byFilter !== "all") {
                const matchUser =
                    log.byUser === byFilter ||
                    log.createdBy === byFilter ||
                    log.lastEditedBy === byFilter ||
                    log.deletedBy === byFilter;
                if (!matchUser) return false;
            }
            if (dateFrom || dateTo) {
                const isoDay = toISODateKey(log.date || log.timestamp);
                if (dateFrom && isoDay < dateFrom) return false;
                if (dateTo && isoDay > dateTo) return false;
            }

            if (!searchTerm.trim()) return true;

            const searchFields = [
                log.partyName,
                log.buyerName,
                log.refNo,
                log.id,
                log.originalId,
                log.clientOutboxId,
                log.createdBy,
                log.lastEditedBy,
                log.deletedBy,
                log.by,
                log.byUser,
                log.narration,
                log.productName,
                log.productId,
                log.type,
                log.baseStatus,
                log.syncState === "pending" ? "pending sync on device unsynced" : "",
                log.syncState === "error" ? "sync error failed retry" : "",
                log.date,
                log.vchrDateStr,
                log.vchrCreatedDateStr,
                log.vchrCreatedTimeStr,
                log.vchrModifiedDateStr,
                log.vchrModifiedTimeStr,
                log.vchrDeletedDateStr,
                log.vchrDeletedTimeStr,
                log.displayTimeStr,
                log.totalQty,
                log.totalValue !== null ? formatMoney(log.totalValue) : "",
                log.totalValue !== null ? String(log.totalValue) : "",
                Array.isArray(log.fields) ? log.fields : [],
                ...log.resolvedItems.flatMap(it => [
                    it.resolvedName,
                    it.resolvedSku,
                    it.productId,
                    it.barcode,
                    it.vendor,
                    it.tags,
                    it.productType,
                    it.qty,
                    it.rate !== null ? String(it.rate) : "",
                    it.rate !== null ? formatMoney(it.rate) : "",
                    it.lineTotal !== null ? String(it.lineTotal) : "",
                    it.lineTotal !== null ? formatMoney(it.lineTotal) : "",
                ]),
            ];

            return matchesSearch(searchTerm, searchFields);
        });

        result.sort((a, b) => {
            const dateA = new Date(a.timestamp || a.date || 0);
            const dateB = new Date(b.timestamp || b.date || 0);
            return sortOrder === "desc" ? dateB - dateA : dateA - dateB;
        });

        return result;
    }, [enrichedLogs, searchTerm, sortOrder, typeFilter, statusFilter, byFilter, dateFrom, dateTo]);

    if (!isOpen) return null;

    function clearAllFilters() {
        setTypeFilter("all");
        setStatusFilter("all");
        setByFilter("all");
        setDateFrom("");
        setDateTo("");
    }

    function handleExportExcel() {
        const dataForExport = filteredLogs.map(log => ({
            "Vchr Date": log.vchrDateStr,
            "Vchr Created Date": log.createdRaw ? formatDateTimeDDMMYYYY(log.createdRaw) : "—",
            "Vchr Modified Date": log.modifiedRaw ? formatDateTimeDDMMYYYY(log.modifiedRaw) : "—",
            "Vchr Deleted Date": log.deletedRaw ? formatDateTimeDDMMYYYY(log.deletedRaw) : "—",
            "Voucher Type": log.type,
            "Customer/Supplier": log.partyName,
            "Ref No.": log.refNo || "-",
            "Qty": log.totalQty,
            "Total Value": log.totalValue !== null ? Number(log.totalValue.toFixed(2)) : "",
            "Status": log.syncState === "pending"
                ? "Pending Sync (Device)"
                : log.syncState === "error"
                    ? "Sync Error"
                    : log.baseStatus,
            "Products / Details": log.type === "Product"
                ? (Array.isArray(log.fields) ? log.fields.join(", ") : "")
                : itemSummaryText(log.resolvedItems),
            "Narration": log.narration || "",
            "By Whom": log.byUser,
            "ID": log.id,
        }));

        const ws = XLSX.utils.json_to_sheet(dataForExport);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Log History");
        XLSX.writeFile(wb, "Transaction_History_Log.xlsx");
    }

    return (
        <div className="rpt-shell" role="dialog" aria-modal="true" aria-label="Transaction Log History">
            <div className="rpt-head">
                <div className="rpt-head-left">
                    <button className="rpt-icon-btn" onClick={onClose} title="Back" aria-label="Back">
                        <FaArrowLeft size={16} />
                    </button>
                    <div style={{ minWidth: 0 }}>
                        <h2 className="rpt-title" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <FaHistory /> Transaction Log History
                        </h2>
                        <p className="rpt-sub">
                            <strong>{filteredLogs.length}</strong> record(s) · vouchers and product activity
                            {pendingVouchers.length > 0 && (
                                <span style={{ marginLeft: 8, color: "#b45309", fontWeight: 700 }}>
                                    · {pendingVouchers.length} saved on device
                                </span>
                            )}
                        </p>
                    </div>
                </div>
                <div className="rpt-actions">
                    {pendingVouchers.length > 0 && (
                        <button
                            type="button"
                            className="rpt-toggle-btn log-sync-btn"
                            onClick={() => syncPendingVouchersNow && syncPendingVouchersNow()}
                            disabled={outboxSyncing}
                            title="Sync vouchers saved on this device to the cloud"
                        >
                            <FaSyncAlt size={12} className={outboxSyncing ? "log-spin" : ""} />
                            <span>{outboxSyncing ? "Syncing..." : `Sync (${pendingVouchers.length})`}</span>
                        </button>
                    )}
                    {isSearchOpen && (
                        <div className="rpt-search log-power-search">
                            <FaSearch size={13} color="#94a3b8" />
                            <input
                                type="text"
                                placeholder="Search product, rate, DD/MM/YYYY, user..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                autoFocus
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    onClick={() => setSearchTerm("")}
                                    className="rpt-icon-btn"
                                    style={{ width: 26, height: 26, borderRadius: 8, boxShadow: "none" }}
                                    title="Clear search"
                                    aria-label="Clear search"
                                >
                                    <FaTimes size={11} />
                                </button>
                            )}
                        </div>
                    )}
                    <button
                        type="button"
                        className={`rpt-icon-btn ${isSearchOpen ? "active" : ""}`}
                        onClick={() => {
                            setIsSearchOpen(prev => !prev);
                            if (isSearchOpen) setSearchTerm("");
                        }}
                        title="Toggle search"
                        aria-label="Search"
                    >
                        <FaSearch size={15} />
                    </button>
                    <button
                        type="button"
                        className={`rpt-toggle-btn ${detailed ? "active" : ""}`}
                        onClick={() => setDetailed(prev => !prev)}
                        title={detailed ? "Switch to compact view" : "View all transactions in detail"}
                        aria-pressed={detailed}
                    >
                        {detailed ? <FaListUl size={12} /> : <FaAlignLeft size={12} />}
                        <span>{detailed ? "Compact" : "Detailed"}</span>
                    </button>
                    <button
                        type="button"
                        className={`rpt-icon-btn log-filter-trigger ${showFilters || activeFilterCount > 0 ? "active" : ""}`}
                        onClick={() => setShowFilters(prev => !prev)}
                        title="Power filters"
                        aria-label="Power filters"
                    >
                        <FaFilter size={14} />
                        {activeFilterCount > 0 && <span className="log-filter-badge">{activeFilterCount}</span>}
                    </button>
                    <button
                        type="button"
                        className="rpt-icon-btn"
                        onClick={() => setSortOrder(prev => (prev === "desc" ? "asc" : "desc"))}
                        title={sortOrder === "desc" ? "Sorted: latest first" : "Sorted: oldest first"}
                        aria-label="Toggle sort order"
                    >
                        {sortOrder === "desc" ? <FaSortAmountDown size={16} /> : <FaSortAmountUp size={16} />}
                    </button>
                    <button
                        type="button"
                        className="rpt-icon-btn green"
                        onClick={handleExportExcel}
                        title="Export Excel"
                        aria-label="Export Excel"
                    >
                        <FaFileExcel size={16} />
                    </button>
                    <button type="button" className="rpt-icon-btn" onClick={onClose} title="Close" aria-label="Close">
                        <FaTimes size={16} />
                    </button>
                </div>
            </div>

            {showFilters && (
                <div className="log-filter-bar">
                    <label className="log-filter-field">
                        <span>Type</span>
                        <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
                            <option value="all">All types</option>
                            <option value="Sale">Sale</option>
                            <option value="Purchase">Purchase</option>
                            <option value="Product">Product</option>
                        </select>
                    </label>
                    <label className="log-filter-field">
                        <span>Status</span>
                        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                            <option value="all">All statuses</option>
                            <option value="Created">Created</option>
                            <option value="Edited">Edited</option>
                            <option value="Updated">Updated</option>
                            <option value="Deleted">Deleted</option>
                            <option value="Imported">Imported</option>
                            <option value="pending">Pending Sync (On Device)</option>
                            <option value="error">Sync Error</option>
                        </select>
                    </label>
                    <label className="log-filter-field">
                        <span>By Whom</span>
                        <select value={byFilter} onChange={e => setByFilter(e.target.value)}>
                            <option value="all">All users</option>
                            {distinctUsers.map(u => (
                                <option key={u} value={u}>{u}</option>
                            ))}
                        </select>
                    </label>
                    <label className="log-filter-field">
                        <span>From</span>
                        <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} />
                    </label>
                    <label className="log-filter-field">
                        <span>To</span>
                        <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} />
                    </label>
                    {activeFilterCount > 0 && (
                        <button type="button" className="log-filter-clear" onClick={clearAllFilters}>
                            <FaTimes size={11} /> Clear filters
                        </button>
                    )}
                </div>
            )}

            <div className="rpt-body">
                <div className="rpt-scroll">
                    <table style={{ width: "100%", borderCollapse: "collapse", minWidth: "1180px" }}>
                        <thead style={{ position: "sticky", top: 0, backgroundColor: "#f8f9fa", zIndex: 1 }}>
                            <tr style={{ color: "#555", fontSize: "0.82em", textTransform: "uppercase", letterSpacing: "0.5px" }}>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Vchr Date</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Created Date</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Modified Date</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Deleted Date</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Voucher Type</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee" }}>Customer / Supplier Name</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>Ref No.</th>
                                <th style={{ padding: "14px 12px", textAlign: "right", borderBottom: "2px solid #eee" }}>Qtty</th>
                                <th style={{ padding: "14px 12px", textAlign: "center", borderBottom: "2px solid #eee" }}>Status</th>
                                <th style={{ padding: "14px 12px", textAlign: "left", borderBottom: "2px solid #eee", whiteSpace: "nowrap" }}>By Whom?</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan="10" style={{ textAlign: "center", padding: "30px", color: "#888" }}>Loading history...</td>
                                </tr>
                            ) : filteredLogs.length === 0 ? (
                                <tr>
                                    <td colSpan="10" style={{ textAlign: "center", padding: "30px", color: "#888" }}>
                                        No logs found{searchTerm.trim() ? ` for “${searchTerm.trim()}”` : ""}.
                                    </td>
                                </tr>
                            ) : (
                                filteredLogs.map(log => {
                                    const statusLabel = log.baseStatus;
                                    const typeIsPurchase = log.type === "Purchase";
                                    const typeIsProduct = log.type === "Product";
                                    const isDeleted = statusLabel === "Deleted";
                                    const isWarn = !isDeleted && (statusLabel === "Updated" || statusLabel === "Edited" || log.editCount > 0);
                                    const isPending = log.syncState === "pending";
                                    const isError = log.syncState === "error";

                                    return (
                                        <Fragment key={`${log.type}-${log.id}`}>
                                            <tr
                                                className={`log-clickable-row ${isPending ? "log-row-pending" : ""} ${isError ? "log-row-error" : ""}`}
                                                onClick={() => setSelectedLog(log)}
                                                tabIndex={0}
                                                onKeyDown={e => {
                                                    if (e.key === "Enter" || e.key === " ") {
                                                        e.preventDefault();
                                                        setSelectedLog(log);
                                                    }
                                                }}
                                                title="Click to view full transaction details"
                                                style={{ borderBottom: detailed ? "none" : "1px solid #eee", fontSize: "0.88em" }}
                                            >
                                                <td style={{ padding: "12px", whiteSpace: "nowrap" }}>
                                                    <div style={{ fontWeight: "bold", color: "#0f172a" }}>{log.vchrDateStr}</div>
                                                </td>
                                                <td style={{ padding: "12px", whiteSpace: "nowrap" }}>
                                                    <div style={{ fontWeight: log.createdRaw ? 600 : 400, color: log.createdRaw ? "#1e293b" : "#94a3b8" }}>{log.vchrCreatedDateStr}</div>
                                                    {log.vchrCreatedTimeStr && <div style={{ fontSize: "0.8em", color: "#888" }}>{log.vchrCreatedTimeStr}</div>}
                                                </td>
                                                <td style={{ padding: "12px", whiteSpace: "nowrap" }}>
                                                    <div style={{ fontWeight: log.modifiedRaw ? 600 : 400, color: log.modifiedRaw ? "#b45309" : "#94a3b8" }}>{log.vchrModifiedDateStr}</div>
                                                    {log.vchrModifiedTimeStr && <div style={{ fontSize: "0.8em", color: "#888" }}>{log.vchrModifiedTimeStr}</div>}
                                                </td>
                                                <td style={{ padding: "12px", whiteSpace: "nowrap" }}>
                                                    <div style={{ fontWeight: log.deletedRaw ? 600 : 400, color: log.deletedRaw ? "#b91c1c" : "#94a3b8" }}>{log.vchrDeletedDateStr}</div>
                                                    {log.vchrDeletedTimeStr && <div style={{ fontSize: "0.8em", color: "#b91c1c" }}>{log.vchrDeletedTimeStr}</div>}
                                                </td>
                                                <td style={{ padding: "12px" }}>
                                                    <span style={{
                                                        padding: "4px 8px",
                                                        borderRadius: "4px",
                                                        backgroundColor: typeIsPurchase ? "#e3f2fd" : typeIsProduct ? (isDeleted ? "#ffebee" : "#f3e5f5") : "#e8f5e9",
                                                        color: typeIsPurchase ? "#1976d2" : typeIsProduct ? (isDeleted ? "#c62828" : "#6a1b9a") : "#2e7d32",
                                                        fontWeight: "bold",
                                                        fontSize: "0.85em",
                                                        whiteSpace: "nowrap",
                                                    }}>
                                                        {log.type}
                                                    </span>
                                                </td>
                                                <td style={{ padding: "12px", fontWeight: "500" }}>
                                                    <div>{log.partyName}</div>
                                                    {!detailed && !typeIsProduct && log.resolvedItems.length > 0 && (
                                                        <div className="log-item-hint">
                                                            {log.resolvedItems.length} item(s): {log.resolvedItems.slice(0, 2).map(it => it.resolvedName).join(", ")}
                                                            {log.resolvedItems.length > 2 ? ` +${log.resolvedItems.length - 2} more` : ""}
                                                        </div>
                                                    )}
                                                    {typeIsProduct && Array.isArray(log.fields) && log.fields.length > 0 && (
                                                        <div style={{ fontSize: "0.8em", color: "#888", fontWeight: "400" }}>
                                                            {log.fields.join(", ")}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ padding: "12px", color: "#555" }}>{log.refNo || "-"}</td>
                                                <td style={{ padding: "12px", textAlign: "right", fontWeight: "bold" }}>
                                                    <div>{log.totalQty}</div>
                                                    {!detailed && log.totalValue !== null && (
                                                        <div style={{ fontSize: "0.75em", color: "#64748b", fontWeight: 500 }}>
                                                            {formatMoney(log.totalValue)}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ padding: "12px", textAlign: "center" }}>
                                                    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                                                        <span style={{
                                                            padding: "4px 10px",
                                                            borderRadius: "20px",
                                                            backgroundColor: isDeleted ? "#ffebee" : isWarn ? "#fff3e0" : "#f0f4c3",
                                                            color: isDeleted ? "#c62828" : isWarn ? "#e65100" : "#33691e",
                                                            fontSize: "0.8em",
                                                            fontWeight: "bold",
                                                            whiteSpace: "nowrap",
                                                        }}>
                                                            {statusLabel}
                                                        </span>
                                                        {isPending && (
                                                            <span className="log-sync-pill pending">
                                                                <FaCloudUploadAlt size={10} /> On Device · Pending
                                                            </span>
                                                        )}
                                                        {isError && (
                                                            <span className="log-sync-pill error">
                                                                <FaExclamationTriangle size={10} /> Sync Error
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ padding: "12px", color: "#444", whiteSpace: "nowrap" }}>
                                                    {log.byUser}
                                                </td>
                                            </tr>

                                            {detailed && (
                                                <tr
                                                    className="ledger-detail-row log-detail-inline-row"
                                                    onClick={() => setSelectedLog(log)}
                                                >
                                                    <td colSpan="10">
                                                        {!typeIsProduct && log.resolvedItems.length > 0 && (
                                                            <div className="log-detail-items-wrap">
                                                                <table className="log-detail-mini-table">
                                                                    <thead>
                                                                        <tr>
                                                                            <th>Product</th>
                                                                            <th>SKU</th>
                                                                            <th style={{ textAlign: "right" }}>Qty</th>
                                                                            <th style={{ textAlign: "right" }}>Rate</th>
                                                                            <th style={{ textAlign: "right" }}>Amount</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody>
                                                                        {log.resolvedItems.map((it, idx) => (
                                                                            <tr key={`${log.id}-item-${idx}`}>
                                                                                <td className="log-mini-name">{it.resolvedName}</td>
                                                                                <td className="log-mini-sku">{it.resolvedSku || "—"}</td>
                                                                                <td style={{ textAlign: "right", fontWeight: 700 }}>{it.qty}</td>
                                                                                <td style={{ textAlign: "right" }}>
                                                                                    {it.rate !== null ? formatMoney(it.rate) : "—"}
                                                                                    {it.rateSource === "catalogue" && (
                                                                                        <span className="log-rate-tag" title="Current catalogue price">cat.</span>
                                                                                    )}
                                                                                </td>
                                                                                <td style={{ textAlign: "right", fontWeight: 600 }}>
                                                                                    {it.lineTotal !== null ? formatMoney(it.lineTotal) : "—"}
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        )}

                                                        <div className="log-detail-meta-strip">
                                                            <span>
                                                                <span className="ledger-detail-label">Vchr Date</span>
                                                                {log.vchrDateStr}
                                                            </span>
                                                            <span>
                                                                <span className="ledger-detail-label">Created</span>
                                                                {log.createdRaw ? formatDateTimeDDMMYYYY(log.createdRaw) : "—"}
                                                            </span>
                                                            {log.modifiedRaw && (
                                                                <span>
                                                                    <span className="ledger-detail-label">Modified</span>
                                                                    {formatDateTimeDDMMYYYY(log.modifiedRaw)}
                                                                </span>
                                                            )}
                                                            {log.deletedRaw && (
                                                                <span style={{ color: "#b91c1c" }}>
                                                                    <span className="ledger-detail-label" style={{ background: "#fee2e2", color: "#b91c1c" }}>Deleted</span>
                                                                    {formatDateTimeDDMMYYYY(log.deletedRaw)}
                                                                </span>
                                                            )}
                                                            {log.narration && (
                                                                <span>
                                                                    <span className="ledger-detail-label">Note</span>
                                                                    {log.narration}
                                                                </span>
                                                            )}
                                                            {typeIsProduct && Array.isArray(log.fields) && log.fields.length > 0 && (
                                                                <span>
                                                                    <span className="ledger-detail-label">Changed</span>
                                                                    {log.fields.join(", ")}
                                                                </span>
                                                            )}
                                                            <span>
                                                                <span className="ledger-detail-label">ID</span>
                                                                <code>{log.id}</code>
                                                            </span>
                                                            {log.editCount > 0 && (
                                                                <span>
                                                                    <span className="ledger-detail-label">Audit</span>
                                                                    Created by {log.createdBy || "Unknown"} · Edited {log.editCount}x (last by {log.lastEditedBy || "Unknown"})
                                                                </span>
                                                            )}
                                                            {log.syncError && (
                                                                <span style={{ color: "#b91c1c", fontWeight: 600 }}>
                                                                    <span className="ledger-detail-label" style={{ background: "#fee2e2", color: "#b91c1c" }}>Sync</span>
                                                                    {log.syncError}
                                                                </span>
                                                            )}
                                                            {log.totalValue !== null && (
                                                                <span className="log-detail-total">
                                                                    Total Value: <strong>{formatMoney(log.totalValue)}</strong>
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </Fragment>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {selectedLog && (
                <TransactionDetailOverlay
                    log={selectedLog}
                    onClose={() => setSelectedLog(null)}
                    onOpenVoucher={(log) => {
                        setSelectedLog(null);
                        if (onViewTransaction) onViewTransaction(log, log.type);
                    }}
                    onRetrySync={async (id) => {
                        if (syncPendingVouchersNow) {
                            await syncPendingVouchersNow({ onlyId: id });
                            setSelectedLog(null);
                        }
                    }}
                    onDiscardLocal={(id) => {
                        if (!targetScope) return;
                        removeOutboxEntry(targetScope, id);
                        if (refreshPendingOutbox) refreshPendingOutbox();
                        setSelectedLog(null);
                    }}
                    syncing={outboxSyncing}
                />
            )}
        </div>
    );
}

function TransactionDetailOverlay({ log, onClose, onOpenVoucher, onRetrySync, onDiscardLocal, syncing }) {
    const isProduct = log.type === "Product";
    const isPurchase = log.type === "Purchase";
    const isPending = log.syncState === "pending";
    const isError = log.syncState === "error";

    return (
        <div className="log-modal-backdrop" onClick={onClose}>
            <div className="log-modal-card" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Transaction Details">
                <div className="log-modal-head">
                    <div style={{ minWidth: 0 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span style={{
                                padding: "3px 10px",
                                borderRadius: "6px",
                                fontSize: "0.75rem",
                                fontWeight: 800,
                                textTransform: "uppercase",
                                backgroundColor: isPurchase ? "#e3f2fd" : isProduct ? "#f3e5f5" : "#e8f5e9",
                                color: isPurchase ? "#1976d2" : isProduct ? "#6a1b9a" : "#2e7d32",
                            }}>
                                {log.type}
                            </span>
                            <span className="log-modal-status">{log.baseStatus}</span>
                            {isPending && (
                                <span className="log-sync-pill pending">
                                    <FaCloudUploadAlt size={10} /> Saved on Device · Pending Sync
                                </span>
                            )}
                            {isError && (
                                <span className="log-sync-pill error">
                                    <FaExclamationTriangle size={10} /> Sync Error
                                </span>
                            )}
                        </div>
                        <h3 className="log-modal-title">{log.partyName}</h3>
                        <p className="log-modal-sub">
                            Voucher Date: <strong>{log.vchrDateStr}</strong>
                        </p>
                    </div>
                    <button type="button" className="rpt-icon-btn" onClick={onClose} aria-label="Close detail view" title="Close">
                        <FaTimes size={15} />
                    </button>
                </div>

                <div className="log-modal-body">
                    <div className="log-meta-grid">
                        <div className="log-meta-box">
                            <span className="log-meta-label">Vchr Date</span>
                            <span className="log-meta-value">{log.vchrDateStr}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Vchr Created Date</span>
                            <span className="log-meta-value">{log.createdRaw ? formatDateTimeDDMMYYYY(log.createdRaw) : "—"}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Vchr Modified Date</span>
                            <span className="log-meta-value" style={{ color: log.modifiedRaw ? "#b45309" : "#94a3b8" }}>
                                {log.modifiedRaw ? formatDateTimeDDMMYYYY(log.modifiedRaw) : "—"}
                            </span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Vchr Deleted Date</span>
                            <span className="log-meta-value" style={{ color: log.deletedRaw ? "#b91c1c" : "#94a3b8" }}>
                                {log.deletedRaw ? formatDateTimeDDMMYYYY(log.deletedRaw) : "—"}
                            </span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">{isPurchase ? "Reference No." : isProduct ? "Product ID" : "Buyer / Party"}</span>
                            <span className="log-meta-value">{isPurchase ? (log.refNo || "-") : isProduct ? (log.productId || "-") : log.partyName}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Total Quantity</span>
                            <span className="log-meta-value">{log.totalQty}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Created By</span>
                            <span className="log-meta-value">{log.createdBy || log.by || "Unknown"}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">{log.isDeletedVoucher ? "Deleted By" : log.editCount > 0 ? `Last Edited By (${log.editCount}x)` : "Added / Updated By"}</span>
                            <span className="log-meta-value">{log.byUser}</span>
                        </div>
                        <div className="log-meta-box">
                            <span className="log-meta-label">Record ID</span>
                            <span className="log-meta-value" style={{ fontFamily: "monospace", fontSize: "0.78rem" }}>{log.id}</span>
                        </div>
                        {log.totalValue !== null && (
                            <div className="log-meta-box">
                                <span className="log-meta-label">Total Value</span>
                                <span className="log-meta-value">{formatMoney(log.totalValue)}</span>
                            </div>
                        )}
                    </div>

                    {log.syncError && (
                        <div className="log-error-banner">
                            <FaExclamationTriangle size={13} />
                            <span>{log.syncError}</span>
                        </div>
                    )}

                    {!isProduct ? (
                        <div className="log-section">
                            <h4 className="log-section-title">Products in this Voucher ({log.resolvedItems.length})</h4>
                            {log.resolvedItems.length === 0 ? (
                                <p className="log-empty-note">No product line items recorded on this voucher.</p>
                            ) : (
                                <div className="log-detail-items-wrap">
                                    <table className="log-detail-mini-table">
                                        <thead>
                                            <tr>
                                                <th>#</th>
                                                <th>Product Name</th>
                                                <th>SKU</th>
                                                <th style={{ textAlign: "right" }}>Qty</th>
                                                <th style={{ textAlign: "right" }}>Rate</th>
                                                <th style={{ textAlign: "right" }}>Amount</th>
                                                <th style={{ textAlign: "right" }}>Stock Now</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {log.resolvedItems.map((it, idx) => (
                                                <tr key={`detail-${idx}`}>
                                                    <td style={{ color: "#94a3b8" }}>{idx + 1}</td>
                                                    <td className="log-mini-name">{it.resolvedName}</td>
                                                    <td className="log-mini-sku">{it.resolvedSku || "—"}</td>
                                                    <td style={{ textAlign: "right", fontWeight: 700 }}>{it.qty}</td>
                                                    <td style={{ textAlign: "right" }}>
                                                        {it.rate !== null ? formatMoney(it.rate) : "—"}
                                                        {it.rateSource === "catalogue" && (
                                                            <span className="log-rate-tag" title="Current catalogue price (no rate saved on voucher)">cat.</span>
                                                        )}
                                                    </td>
                                                    <td style={{ textAlign: "right", fontWeight: 600 }}>
                                                        {it.lineTotal !== null ? formatMoney(it.lineTotal) : "—"}
                                                    </td>
                                                    <td style={{ textAlign: "right", color: "#64748b" }}>
                                                        {it.currentStock !== undefined ? it.currentStock : "—"}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="log-section">
                            <h4 className="log-section-title">Product Activity Details</h4>
                            <p style={{ margin: "0 0 8px", fontSize: "0.9rem", color: "#334155" }}>
                                Action: <strong>{log.action || log.baseStatus}</strong> · Stock recorded: <strong>{log.totalQty}</strong>
                            </p>
                            {Array.isArray(log.fields) && log.fields.length > 0 && (
                                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                    {log.fields.map((f, i) => (
                                        <span key={i} className="ledger-detail-label" style={{ margin: 0 }}>{f}</span>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    {log.narration && (
                        <div className="log-section">
                            <h4 className="log-section-title">Narration / Notes</h4>
                            <div className="log-narration-box">{log.narration}</div>
                        </div>
                    )}

                    {Array.isArray(log.images) && log.images.length > 0 && (
                        <div className="log-section">
                            <h4 className="log-section-title">Attached Slip Images ({log.images.length})</h4>
                            <div className="txn-thumbs">
                                {log.images.map((img, i) => (
                                    <a
                                        key={i}
                                        href={img.driveUrl || invoiceImageSrc(img)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="txn-thumb"
                                        title={`Slip ${i + 1}`}
                                    >
                                        <img src={invoiceImageSrc(img)} alt={`Slip ${i + 1}`} />
                                    </a>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                <div className="log-modal-foot">
                    {log.isOutboxOnly && (
                        <>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => onRetrySync(log.id)}
                                disabled={syncing}
                                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                            >
                                <FaSyncAlt size={12} className={syncing ? "log-spin" : ""} />
                                {syncing ? "Syncing..." : "Sync Now"}
                            </button>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => onDiscardLocal(log.id)}
                                style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "#b91c1c" }}
                                title="Remove this queued entry from local device storage"
                            >
                                <FaTrash size={12} /> Remove Local
                            </button>
                        </>
                    )}
                    {!log.isOutboxOnly && !log.isDeletedVoucher && !isProduct && (
                        <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => onOpenVoucher(log)}
                            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
                        >
                            <FaExternalLinkAlt size={12} /> Open Voucher
                        </button>
                    )}
                    <button type="button" className="btn btn-secondary" onClick={onClose} style={{ marginLeft: "auto" }}>
                        Close
                    </button>
                </div>
            </div>
        </div>
    );
}
