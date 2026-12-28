import { useState, useMemo, useEffect, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { FaEdit, FaTrash, FaSearch, FaArrowLeft, FaArrowRight, FaAngleDoubleLeft, FaAngleDoubleRight, FaCalendarAlt, FaListAlt, FaTimes, FaShareAlt } from "react-icons/fa";
import { doc, runTransaction } from "firebase/firestore";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote } from "../../connectivity/syncToWebsite";
import RowActionSheet from "../ui/RowActionSheet";
import ShareInvoiceModal from "./ShareInvoiceModal";
import DateFilterModal from "./DateFilterModal";
import { matchesSearch } from "../../utils/searchMatch";
import { formatDateDDMMYYYY, formatTimeShort } from "../../utils/dateFormat";

const createdAtOf = (v) => v.createdAt || v.savedOnDeviceAt || v.timestamp || null;

export default function SalesRegisterModal({ isOpen, onClose, onEditVoucher, onViewVoucher }) {
    const { salesVouchers, products, appId, dataScopeId, ownerId } = useData();
    const { currentUser } = useAuth();
    const { showMessageBox } = useMessageBox();
    const [searchTerm, setSearchTerm] = useState("");
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [isDetailedView, setIsDetailedView] = useState(false);
    const [sortConfig, setSortConfig] = useState({ key: 'date', direction: 'desc' });
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 15;

    const [dateFilter, setDateFilter] = useState({ type: 'all', value: null });
    const [activeDateModal, setActiveDateModal] = useState(null);
    const [showDateMenu, setShowDateMenu] = useState(false);
    // Long-press target: the voucher whose action sheet is open.
    const [actionItem, setActionItem] = useState(null);
    const [shareItem, setShareItem] = useState(null);

    const targetScope = dataScopeId || ownerId || currentUser?.uid;

    // Reset to the first page when the filter or sort changes. Adjusting state
    // during render avoids an extra effect pass on every keystroke.
    const filterKey = `${searchTerm}|${JSON.stringify(sortConfig)}|${JSON.stringify(dateFilter)}`;
    const [lastFilterKey, setLastFilterKey] = useState(filterKey);
    if (filterKey !== lastFilterKey) {
        setLastFilterKey(filterKey);
        setCurrentPage(1);
    }

    useEffect(() => {
        function handleKeyDown(e) {
            if (e.key === 'F2') {
                if (e.altKey) {
                    setActiveDateModal('range');
                } else {
                    setActiveDateModal('single');
                }
                e.preventDefault();
            }
        }
        if (isOpen) {
            window.addEventListener('keydown', handleKeyDown);
            document.body.style.overflow = 'hidden';
        }
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);

    const handleSort = (key) => {
        setSortConfig(prev => ({
            key,
            direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc'
        }));
    };

    const filteredVouchers = useMemo(() => {
        if (!isOpen) return [];
        const productName = (id) => products.find(p => p.id === id)?.name || "";
        let filtered = salesVouchers.filter(v => matchesSearch(searchTerm, [
            v.date,
            v.buyerName,
            v.narration,
            ...(v.items || []).flatMap(item => [item.productId, productName(item.productId)]),
        ]));

        const today = new Date().toISOString().split('T')[0];
        if (dateFilter.type === 'today') {
            filtered = filtered.filter(v => v.date && v.date.startsWith(today));
        } else if (dateFilter.type === 'single') {
            filtered = filtered.filter(v => v.date && v.date.startsWith(dateFilter.value));
        } else if (dateFilter.type === 'range') {
            const start = dateFilter.value.start;
            const end = dateFilter.value.end;
            filtered = filtered.filter(v => {
                const d = v.date ? v.date.split('T')[0] : "";
                return d >= start && d <= end;
            });
        }

        filtered.sort((a, b) => {
            let valA = a[sortConfig.key];
            let valB = b[sortConfig.key];

            if (sortConfig.key === 'date') {
                valA = new Date(a.date || a.timestamp).getTime() || 0;
                valB = new Date(b.date || b.timestamp).getTime() || 0;
            } else if (sortConfig.key === 'createdAt') {
                valA = new Date(createdAtOf(a) || 0).getTime() || 0;
                valB = new Date(createdAtOf(b) || 0).getTime() || 0;
            } else if (sortConfig.key === 'buyerName') {
                valA = (valA || "").toLowerCase();
                valB = (valB || "").toLowerCase();
            }

            if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
            if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });

        return filtered;
    }, [salesVouchers, products, searchTerm, isOpen, sortConfig, dateFilter]);

    const totalQuantity = useMemo(() => {
        return filteredVouchers.reduce((total, v) => {
            const items = v.items || [];
            const voucherQty = items.reduce((sum, i) => sum + (Number(i.quantity) || 0), 0);
            return total + voucherQty;
        }, 0);
    }, [filteredVouchers]);

    if (!isOpen) return null;

    function requestEdit(v) {
        showMessageBox(
            "Confirm Edit",
            "Enter password to edit this voucher.",
            'confirm',
            () => { onClose(); onEditVoucher(v); },
            null,
            true,
            "abcd"
        );
    }

    async function handleDelete(voucher) {
        if (!currentUser) return;

        showMessageBox(
            "Confirm Delete",
            "Are you sure you want to delete this sales voucher? This will INCREASE the stock (reversal).",
            'confirm',
            async () => {
                try {
                    await runTransaction(db, async (transaction) => {
                        const voucherRef = doc(db, `artifacts/${appId}/users/${targetScope}/salesVouchers`, voucher.id);

                        // 1. Prepare Reads
                        const productReads = [];
                        for (const item of voucher.items) {
                            if (!item.productId) continue;
                            const productRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, item.productId);
                            productReads.push({ ref: productRef, item });
                        }

                        // 2. Perform Reads
                        const productDocs = await Promise.all(productReads.map(p => transaction.get(p.ref)));

                        // 3. Perform Writes (Stock Updates: Sales Delete = Increase Stock)
                        productDocs.forEach((docSnap, index) => {
                            if (docSnap.exists()) {
                                const item = productReads[index].item;
                                const newStock = (docSnap.data().stock || 0) + (Number(item.quantity) || 0);
                                transaction.update(productReads[index].ref, { stock: newStock });
                            }
                        });

                        // 4. Delete the voucher
                        transaction.delete(voucherRef);
                    });
                    const sync = await pushLocalProducts({
                        appId,
                        scope: targetScope,
                        productIds: voucher.items.map(item => item.productId),
                        fields: ["stock"],
                    });
                    showMessageBox("Success", `Voucher deleted and stock updated.${syncNote(sync)}`);
                } catch (err) {
                    console.error(err);
                    showMessageBox("Error", "Failed to delete: " + err.message);
                }
            },
            null,
            true,
            "abcd"
        );
    }

    return (
        <div className="rpt-shell" role="dialog" aria-modal="true" aria-label="Sales Register">
            <div className="rpt-head">
                <div className="rpt-head-left">
                    <button className="rpt-icon-btn" onClick={onClose} title="Back" aria-label="Back">
                        <FaArrowLeft size={16} />
                    </button>
                    <div style={{ minWidth: 0 }}>
                        <h2 className="rpt-title">Sales Register</h2>
                        <p className="rpt-sub">
                            Total qty <strong>{totalQuantity}</strong>
                            {dateFilter.type !== 'all' && (
                                <> · {dateFilter.type === 'today' ? 'Today' : (dateFilter.type === 'single' ? dateFilter.value : `${dateFilter.value?.start} to ${dateFilter.value?.end}`)}</>
                            )}
                        </p>
                    </div>
                </div>

                <div className="rpt-actions">
                    <div style={{ position: 'relative' }}>
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setShowDateMenu(!showDateMenu); }}
                                className={`rpt-icon-btn ${dateFilter.type !== 'all' || showDateMenu ? 'active' : ''}`}
                                title="Date filter"
                                aria-label="Date filter"
                            >
                                <FaCalendarAlt size={16} />
                            </button>
                            {showDateMenu && (
                                <div style={{
                                    position: 'absolute', top: '100%', right: 0, marginTop: '6px',
                                    backgroundColor: 'white', border: '1px solid #e2e8f0', borderRadius: '10px',
                                    boxShadow: '0 12px 30px rgba(15,23,42,0.16)', zIndex: 1000, width: '210px',
                                    textAlign: 'left', fontSize: '0.9rem', color: '#333', overflow: 'hidden'
                                }}>
                                    <div
                                        onClick={(e) => { e.stopPropagation(); setDateFilter({ type: 'today', value: null }); setShowDateMenu(false); }}
                                        style={{ padding: '10px 15px', cursor: 'pointer', borderBottom: '1px solid #eee' }}
                                    >
                                        Today
                                    </div>
                                    <div
                                        onClick={(e) => { e.stopPropagation(); setActiveDateModal('single'); setShowDateMenu(false); }}
                                        style={{ padding: '10px 15px', cursor: 'pointer', borderBottom: '1px solid #eee' }}
                                    >
                                        Change Date (F2)
                                    </div>
                                    <div
                                        onClick={(e) => { e.stopPropagation(); setActiveDateModal('range'); setShowDateMenu(false); }}
                                        style={{ padding: '10px 15px', cursor: 'pointer' }}
                                    >
                                        Change Period (Alt+F2)
                                    </div>
                                    <div
                                        onClick={(e) => { e.stopPropagation(); setDateFilter({ type: 'all', value: null }); setShowDateMenu(false); }}
                                        style={{ padding: '10px 15px', cursor: 'pointer', borderTop: '1px solid #eee', color: '#007bff' }}
                                    >
                                        Show All
                                    </div>
                                </div>
                            )}
                        </div>

                    {isSearchOpen ? (
                        <div className="rpt-search">
                            <FaSearch size={13} color="#94a3b8" />
                            <input
                                autoFocus
                                type="text"
                                placeholder="Search sales..."
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                                onBlur={() => !searchTerm && setIsSearchOpen(false)}
                            />
                            <button
                                type="button"
                                onClick={() => { setSearchTerm(''); setIsSearchOpen(false); }}
                                className="rpt-icon-btn"
                                style={{ width: 28, height: 28, borderRadius: 8, boxShadow: 'none' }}
                                title="Clear search"
                                aria-label="Clear search"
                            >
                                <FaTimes size={12} />
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            className="rpt-icon-btn"
                            onClick={() => setIsSearchOpen(true)}
                            title="Search"
                            aria-label="Search"
                        >
                            <FaSearch size={16} />
                        </button>
                    )}

                    <button
                        type="button"
                        className={`rpt-icon-btn ${isDetailedView ? 'active' : ''}`}
                        onClick={() => setIsDetailedView(prev => !prev)}
                        title="Toggle detailed view (F2)"
                        aria-label="Toggle detailed view"
                    >
                        <FaListAlt size={16} />
                    </button>

                    <button type="button" className="rpt-icon-btn" onClick={onClose} title="Close" aria-label="Close">
                        <FaTimes size={16} />
                    </button>
                </div>
            </div>

            <div className="rpt-body">
                <div className="rpt-scroll">
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '680px' }}>
                        <thead style={{ position: 'sticky', top: 0, backgroundColor: '#f8f9fa', zIndex: 10 }}>
                            <tr>
                                <th
                                    className={`log-sort-th ${sortConfig.key === 'date' ? 'active' : ''}`}
                                    style={{ padding: '10px', textAlign: 'left', borderBottom: '2px solid #ddd', whiteSpace: 'nowrap' }}
                                    onClick={() => handleSort('date')}
                                >
                                    Vchr Date {sortConfig.key === 'date' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : '⇅'}
                                </th>
                                <th
                                    className={`log-sort-th ${sortConfig.key === 'createdAt' ? 'active' : ''}`}
                                    style={{ padding: '10px', textAlign: 'left', borderBottom: '2px solid #ddd', whiteSpace: 'nowrap' }}
                                    onClick={() => handleSort('createdAt')}
                                >
                                    Created Date {sortConfig.key === 'createdAt' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : '⇅'}
                                </th>
                                <th
                                    className={`log-sort-th ${sortConfig.key === 'buyerName' ? 'active' : ''}`}
                                    style={{ padding: '10px', textAlign: 'left', borderBottom: '2px solid #ddd' }}
                                    onClick={() => handleSort('buyerName')}
                                >
                                    Buyer Name {sortConfig.key === 'buyerName' ? (sortConfig.direction === 'asc' ? '▲' : '▼') : '⇅'}
                                </th>
                                <th style={{ padding: '10px', textAlign: 'right', borderBottom: '2px solid #ddd' }}>Total Qty</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredVouchers.length > 0 ? (
                                filteredVouchers
                                    .slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
                                    .map(v => (
                                        <ViewRow
                                            key={v.id}
                                            v={v}
                                            isDetailedView={isDetailedView}
                                            products={products}
                                            onViewVoucher={onViewVoucher}
                                            onLongPress={setActionItem}
                                        />
                                    ))
                            ) : (
                                <tr>
                                    <td colSpan="4" style={{ textAlign: 'center', padding: '20px', color: '#888' }}>
                                        No sales vouchers found.
                                    </td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

                {filteredVouchers.length > 0 && (
                    <div className="pagination-controls">
                        <button
                            className="pagination-btn"
                            disabled={currentPage === 1}
                            onClick={() => setCurrentPage(1)}
                            title="First Page"
                        >
                            <FaAngleDoubleLeft size={12} />
                        </button>
                        <button
                            className="pagination-btn"
                            disabled={currentPage === 1}
                            onClick={() => setCurrentPage(c => c - 1)}
                            title="Previous Page"
                        >
                            <FaArrowLeft size={12} />
                        </button>
                        <span className="pagination-info">Page {currentPage} of {Math.ceil(filteredVouchers.length / itemsPerPage)}</span>
                        <button
                            className="pagination-btn"
                            disabled={currentPage === Math.ceil(filteredVouchers.length / itemsPerPage)}
                            onClick={() => setCurrentPage(c => c + 1)}
                            title="Next Page"
                        >
                            <FaArrowRight size={12} />
                        </button>
                        <button
                            className="pagination-btn"
                            disabled={currentPage === Math.ceil(filteredVouchers.length / itemsPerPage)}
                            onClick={() => setCurrentPage(Math.ceil(filteredVouchers.length / itemsPerPage))}
                            title="Last Page"
                        >
                            <FaAngleDoubleRight size={12} />
                        </button>
                    </div>
                )}
                <DateFilterModal
                    isOpen={!!activeDateModal}
                    onClose={() => setActiveDateModal(null)}
                    mode={activeDateModal}
                    onApply={(filter) => {
                        setDateFilter({ type: filter.type, value: filter.type === 'single' ? filter.date : { start: filter.start, end: filter.end } });
                        setActiveDateModal(null);
                    }}
                />

                <RowActionSheet
                    open={!!actionItem}
                    onClose={() => setActionItem(null)}
                    title={actionItem ? `Sale ${actionItem.buyerName || actionItem.id}` : ""}
                    subtitle={actionItem ? `${actionItem.date} · ${(actionItem.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)} pcs` : ""}
                    actions={actionItem ? [
                        { label: "Share voucher", icon: <FaShareAlt size={15} />, onClick: () => setShareItem(actionItem) },
                        { label: "Edit voucher", icon: <FaEdit size={15} />, onClick: () => requestEdit(actionItem) },
                        { label: "Delete voucher", icon: <FaTrash size={15} />, danger: true, onClick: () => handleDelete(actionItem) },
                    ] : []}
                />

                <ShareInvoiceModal
                    open={!!shareItem}
                    onClose={() => setShareItem(null)}
                    invoice={shareItem}
                    kind="sales"
                    products={products}
                />
        </div>
    );
}

function ViewRow({ v, isDetailedView, products, onViewVoucher, onLongPress }) {
    const timer = useRef(null);
    const fired = useRef(false);

    useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

    function startPress(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        fired.current = false;
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => {
            fired.current = true;
            if (navigator.vibrate) navigator.vibrate(15);
            onLongPress(v);
        }, 450);
    }

    function endPress() {
        if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    }

    function activate() {
        if (fired.current) { fired.current = false; return; }
        onViewVoucher(v);
    }

    return (
        <>
            <tr
                style={{ borderBottom: isDetailedView ? 'none' : '1px solid #eee', cursor: 'pointer', backgroundColor: isDetailedView ? '#fdfdfd' : 'transparent' }}
                onPointerDown={startPress}
                onPointerUp={endPress}
                onPointerLeave={endPress}
                onPointerCancel={endPress}
                onContextMenu={(e) => { e.preventDefault(); onLongPress(v); }}
                onClick={activate}
                title="Tap to view · long press for edit / delete"
            >
                <td style={{ padding: '12px 15px', fontWeight: isDetailedView ? 'bold' : 'normal', whiteSpace: 'nowrap' }}>{formatDateDDMMYYYY(v.date)}</td>
                <td style={{ padding: '12px 15px', whiteSpace: 'nowrap' }}>
                    <div>{formatDateDDMMYYYY(createdAtOf(v))}</div>
                    {formatTimeShort(createdAtOf(v)) && (
                        <div style={{ fontSize: '0.78em', color: '#64748b' }}>{formatTimeShort(createdAtOf(v))}</div>
                    )}
                </td>
                <td style={{ padding: '12px 15px', fontWeight: isDetailedView ? 'bold' : 'normal' }}>{v.buyerName}</td>
                <td style={{ padding: '12px 15px', textAlign: 'right', fontWeight: isDetailedView ? 'bold' : 'normal' }}>
                    {v.items ? v.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0) : 0}
                </td>
            </tr>
            {isDetailedView && v.items && v.items.length > 0 && (
                <tr style={{ borderBottom: '1px solid #f1f3f5', backgroundColor: '#f9f9f9' }} onClick={activate}>
                    <td colSpan="4" style={{ padding: '0 20px 20px 20px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            {v.items.map((item, idx) => {
                                const product = products.find(p => p.id === item.productId);
                                return (
                                    <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', fontSize: '0.9em', color: '#555', borderBottom: '1px dashed #ddd', paddingBottom: '3px' }}>
                                        <span style={{ fontStyle: 'italic', minWidth: 0, overflowWrap: 'anywhere', wordBreak: 'break-word' }}>{product ? product.name : "Unknown Product"}</span>
                                        <span style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{item.quantity} pcs</span>
                                    </div>
                                );
                            })}
                        </div>
                    </td>
                </tr>
            )}
        </>
    );
}
