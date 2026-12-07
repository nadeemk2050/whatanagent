import { useState, useEffect, useMemo } from "react";
import { useAuth } from "../../context/AuthContext";
import { useData } from "../../context/DataContext";
import { collection, query, onSnapshot } from "firebase/firestore";
import { db } from "../../firebase";
import { FaHistory, FaSearch, FaTimes, FaSortAmountDown, FaSortAmountUp, FaFileExcel, FaArrowLeft } from "react-icons/fa";
import * as XLSX from "xlsx";

export default function LogHistoryModal({ isOpen, onClose }) {
    const { currentUser } = useAuth();
    const { appId, dataScopeId, ownerId } = useData();

    const [logs, setLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState("");
    const [sortOrder, setSortOrder] = useState('desc');
    const [isSearchOpen, setIsSearchOpen] = useState(false);

    const targetScope = dataScopeId || ownerId || currentUser?.uid;

    useEffect(() => {
        if (!isOpen || !currentUser || !targetScope) return;

        const qPurchase = query(collection(db, `artifacts/${appId}/users/${targetScope}/purchaseInvoices`));
        const qSales = query(collection(db, `artifacts/${appId}/users/${targetScope}/salesVouchers`));
        const qProductLogs = query(collection(db, `artifacts/${appId}/users/${targetScope}/productLogs`));

        let purchaseLogs = [];
        let salesLogs = [];
        let productLogs = [];

        function mergeAndSet() {
            const all = [...purchaseLogs, ...salesLogs, ...productLogs];
            all.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
            setLogs(all);
            setLoading(false);
        }

        const unsubPurchase = onSnapshot(qPurchase, (snapshot) => {
            purchaseLogs = snapshot.docs.map(doc => {
                const data = doc.data();
                return {
                    id: doc.id,
                    ...data,
                    type: 'Purchase',
                    partyName: data.refNo || "N/A",
                    totalQty: (data.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history purchase listener error:", err);
            setLoading(false);
        });

        const unsubSales = onSnapshot(qSales, (snapshot) => {
            salesLogs = snapshot.docs.map(doc => {
                const data = doc.data();
                return {
                    id: doc.id,
                    ...data,
                    type: 'Sale',
                    partyName: data.buyerName || "N/A",
                    refNo: "-",
                    totalQty: (data.items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0)
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history sales listener error:", err);
            setLoading(false);
        });

        // Catalogue activity (created / changed / deleted / imported) is appended to
        // productLogs by the product screens, so it appears inline with the vouchers.
        const unsubProductLogs = onSnapshot(qProductLogs, (snapshot) => {
            productLogs = snapshot.docs.map(docSnap => {
                const data = docSnap.data();
                const action = String(data.action || "").toLowerCase();
                const status = action === 'created' ? 'Created'
                    : action === 'deleted' ? 'Deleted'
                        : action === 'imported' ? 'Imported'
                            : 'Updated';
                const at = data.timestamp || new Date().toISOString();
                return {
                    id: docSnap.id,
                    ...data,
                    type: 'Product',
                    partyName: data.productName || data.productId || "Unknown product",
                    refNo: data.productId || "-",
                    totalQty: Number(data.stock) || 0,
                    status,
                    createdBy: data.by || "Unknown",
                    date: at,
                    timestamp: at,
                    isProductLog: true,
                };
            });
            mergeAndSet();
        }, (err) => {
            console.error("Log history product log listener error:", err);
        });

        return () => {
            unsubPurchase();
            unsubSales();
            unsubProductLogs();
        };
    }, [isOpen, currentUser, appId, targetScope]);

    const filteredLogs = useMemo(() => {
        const lower = searchTerm.toLowerCase();
        const result = logs.filter(log =>
            (log.partyName && log.partyName.toLowerCase().includes(lower)) ||
            (log.refNo && log.refNo.toLowerCase().includes(lower)) ||
            (log.id && log.id.toLowerCase().includes(lower)) ||
            (log.createdBy && log.createdBy.toLowerCase().includes(lower)) ||
            (log.lastEditedBy && log.lastEditedBy.toLowerCase().includes(lower))
        );

        // Apply Sorting
        result.sort((a, b) => {
            const dateA = new Date(a.timestamp);
            const dateB = new Date(b.timestamp);
            return sortOrder === 'desc' ? dateB - dateA : dateA - dateB;
        });

        return result;
    }, [logs, searchTerm, sortOrder]);

    if (!isOpen) return null;

    function handleExportExcel() {
        const dataForExport = filteredLogs.map(log => ({
            Date: new Date(log.date).toLocaleDateString(),
            Time: new Date(log.timestamp).toLocaleTimeString(),
            "Voucher Type": log.type,
            "Customer/Supplier": log.partyName,
            "Ref No.": log.refNo || "-",
            "Qty": log.totalQty,
            "Status": log.status || (log.editCount > 0 ? "Edited" : "Created"),
            "Details": log.type === 'Product' && Array.isArray(log.fields) ? log.fields.join(', ') : "",
            "By Whom": log.editCount > 0 ? (log.lastEditedBy || "Unknown") : (log.createdBy || "Unknown")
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
                        <h2 className="rpt-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <FaHistory /> Transaction Log History
                        </h2>
                        <p className="rpt-sub">
                            <strong>{filteredLogs.length}</strong> record(s) · vouchers and product activity
                        </p>
                    </div>
                </div>
                <div className="rpt-actions">
                    {isSearchOpen && (
                        <div className="rpt-search">
                            <FaSearch size={13} color="#94a3b8" />
                            <input
                                type="text"
                                placeholder="Search logs..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                autoFocus
                            />
                            <button
                                type="button"
                                onClick={() => { setSearchTerm(""); setIsSearchOpen(false); }}
                                className="rpt-icon-btn"
                                style={{ width: 28, height: 28, borderRadius: 8, boxShadow: 'none' }}
                                title="Clear search"
                                aria-label="Clear search"
                            >
                                <FaTimes size={12} />
                            </button>
                        </div>
                    )}
                    <button
                        type="button"
                        className={`rpt-icon-btn ${isSearchOpen ? 'active' : ''}`}
                        onClick={() => {
                            setIsSearchOpen(!isSearchOpen);
                            if (isSearchOpen) setSearchTerm("");
                        }}
                        title="Search"
                        aria-label="Search"
                    >
                        <FaSearch size={16} />
                    </button>
                    <button
                        type="button"
                        className="rpt-icon-btn"
                        onClick={() => setSortOrder(prev => prev === 'desc' ? 'asc' : 'desc')}
                        title={sortOrder === 'desc' ? "Sorted: latest first" : "Sorted: oldest first"}
                        aria-label="Toggle sort order"
                    >
                        {sortOrder === 'desc' ? <FaSortAmountDown size={16} /> : <FaSortAmountUp size={16} />}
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

            <div className="rpt-body">
                <div className="rpt-scroll">
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '900px' }}>
                        <thead style={{ position: 'sticky', top: 0, backgroundColor: '#f8f9fa', zIndex: 1 }}>
                            <tr style={{ color: '#555', fontSize: '0.85em', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                <th style={{ padding: '15px', textAlign: 'left', borderBottom: '2px solid #eee' }}>Date / Time</th>
                                <th style={{ padding: '15px', textAlign: 'left', borderBottom: '2px solid #eee' }}>Voucher Type</th>
                                <th style={{ padding: '15px', textAlign: 'left', borderBottom: '2px solid #eee' }}>Customer / Supplier Name</th>
                                <th style={{ padding: '15px', textAlign: 'left', borderBottom: '2px solid #eee' }}>Ref No.</th>
                                <th style={{ padding: '15px', textAlign: 'right', borderBottom: '2px solid #eee' }}>Qtty</th>
                                <th style={{ padding: '15px', textAlign: 'center', borderBottom: '2px solid #eee' }}>Status</th>
                                <th style={{ padding: '15px', textAlign: 'left', borderBottom: '2px solid #eee' }}>By Whom?</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan="7" style={{ textAlign: 'center', padding: '30px', color: '#888' }}>Loading history...</td>
                                </tr>
                            ) : filteredLogs.length === 0 ? (
                                <tr>
                                    <td colSpan="7" style={{ textAlign: 'center', padding: '30px', color: '#888' }}>No logs found.</td>
                                </tr>
                            ) : (
                                filteredLogs.map(log => {
                                    const statusLabel = log.status || (log.editCount > 0 ? "Edited" : "Created");
                                    const typeIsPurchase = log.type === 'Purchase';
                                    const typeIsProduct = log.type === 'Product';
                                    const isDeleted = statusLabel === 'Deleted';
                                    const isWarn = !isDeleted && (statusLabel === 'Updated' || statusLabel === 'Edited' || log.editCount > 0);
                                    return (
                                    <tr key={log.id} style={{ borderBottom: '1px solid #eee', fontSize: '0.9em' }}>
                                        <td style={{ padding: '12px 15px' }}>
                                            <div style={{ fontWeight: 'bold' }}>{new Date(log.date).toLocaleDateString()}</div>
                                            <div style={{ fontSize: '0.85em', color: '#888' }}>{new Date(log.timestamp).toLocaleTimeString()}</div>
                                        </td>
                                        <td style={{ padding: '12px 15px' }}>
                                            <span style={{
                                                padding: '4px 8px',
                                                borderRadius: '4px',
                                                backgroundColor: typeIsPurchase ? '#e3f2fd' : typeIsProduct ? (isDeleted ? '#ffebee' : '#f3e5f5') : '#e8f5e9',
                                                color: typeIsPurchase ? '#1976d2' : typeIsProduct ? (isDeleted ? '#c62828' : '#6a1b9a') : '#2e7d32',
                                                fontWeight: 'bold',
                                                fontSize: '0.85em'
                                            }}>
                                                {log.type}
                                            </span>
                                        </td>
                                        <td style={{ padding: '12px 15px', fontWeight: '500' }}>
                                            {log.partyName}
                                            {typeIsProduct && Array.isArray(log.fields) && log.fields.length > 0 && (
                                                <div style={{ fontSize: '0.8em', color: '#888', fontWeight: '400' }}>
                                                    {log.fields.join(', ')}
                                                </div>
                                            )}
                                        </td>
                                        <td style={{ padding: '12px 15px', color: '#555' }}>{log.refNo || "-"}</td>
                                        <td style={{ padding: '12px 15px', textAlign: 'right', fontWeight: 'bold' }}>{log.totalQty}</td>
                                        <td style={{ padding: '12px 15px', textAlign: 'center' }}>
                                            <span style={{
                                                padding: '4px 10px',
                                                borderRadius: '20px',
                                                backgroundColor: isDeleted ? '#ffebee' : isWarn ? '#fff3e0' : '#f0f4c3',
                                                color: isDeleted ? '#c62828' : isWarn ? '#e65100' : '#33691e',
                                                fontSize: '0.8em',
                                                fontWeight: 'bold',
                                                whiteSpace: 'nowrap'
                                            }}>
                                                {statusLabel}
                                            </span>
                                        </td>
                                        <td style={{ padding: '12px 15px', color: '#444' }}>
                                            {(log.editCount > 0 ? (log.lastEditedBy || "Unknown") : (log.createdBy || "Unknown"))}
                                        </td>
                                    </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
