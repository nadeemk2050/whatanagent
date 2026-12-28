import { useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../../context/DataContext";
import {
    FaArrowLeft, FaArrowRight, FaAngleDoubleLeft, FaAngleDoubleRight, FaEdit, FaEye,
} from "react-icons/fa";
import RowActionSheet from "../ui/RowActionSheet";
import { matchesSearch } from "../../utils/searchMatch";
import { formatDateDDMMYYYY } from "../../utils/dateFormat";

const rowQty = (inv) => (inv.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

export default function InvoicesView({ isActive, searchTerm, sortOption, onEditInvoice, onViewInvoice }) {
    const { purchaseInvoices, salesVouchers, products } = useData();

    const [currentPage, setCurrentPage] = useState(1);
    const [actionItem, setActionItem] = useState(null);
    const itemsPerPage = 15;

    // Reset to the first page when the search or sort changes. Adjusting state
    // during render avoids an extra effect pass on every keystroke.
    const filterKey = `${searchTerm}|${sortOption}`;
    const [lastFilterKey, setLastFilterKey] = useState(filterKey);
    if (filterKey !== lastFilterKey) {
        setLastFilterKey(filterKey);
        setCurrentPage(1);
    }

    const invoices = useMemo(() => {
        const all = [
            ...purchaseInvoices.map(inv => ({ ...inv, type: 'Purchase', refOrBuyer: inv.refNo })),
            ...salesVouchers.map(v => ({ ...v, type: 'Sale', refOrBuyer: v.buyerName }))
        ];

        const productName = (id) => (products || []).find(p => p.id === id)?.name || "";
        const filtered = all.filter(inv => matchesSearch(searchTerm, [
            inv.date,
            inv.type,
            inv.refOrBuyer,
            inv.narration,
            ...(inv.items || []).flatMap(item => [item.productId, productName(item.productId)]),
        ]));

        filtered.sort((a, b) => {
            if (sortOption === 'dateDesc') return new Date(b.timestamp) - new Date(a.timestamp);
            if (sortOption === 'dateAsc') return new Date(a.timestamp) - new Date(b.timestamp);
            if (sortOption === 'refOrBuyerAsc') return (a.refOrBuyer || '').localeCompare(b.refOrBuyer || '');
            if (sortOption === 'refOrBuyerDesc') return (b.refOrBuyer || '').localeCompare(a.refOrBuyer || '');
            if (sortOption === 'totalQuantityDesc') return rowQty(b) - rowQty(a);
            if (sortOption === 'totalQuantityAsc') return rowQty(a) - rowQty(b);
            return 0;
        });

        return filtered;
    }, [purchaseInvoices, salesVouchers, products, searchTerm, sortOption]);

    const totalPages = Math.ceil(invoices.length / itemsPerPage);
    const invoicesToShow = invoices.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

    if (!isActive) return null;

    return (
        <div className="section active" style={{ display: 'block', paddingTop: '10px' }}>
            <div className="table-responsive rpt-scroll">
                <table id="all-invoices-table">
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th>Type</th>
                            <th>Ref. No. / Buyer</th>
                            <th>Total Quantity</th>
                            <th>Narration</th>
                        </tr>
                    </thead>
                    <tbody>
                        {invoicesToShow.length === 0 ? (
                            <tr><td colSpan="5" style={{ textAlign: 'center', padding: '20px', color: '#888' }}>No invoices found.</td></tr>
                        ) : (
                            invoicesToShow.map(inv => (
                                <InvoiceRow
                                    key={inv.id}
                                    inv={inv}
                                    onView={() => onViewInvoice && onViewInvoice(inv)}
                                    onLongPress={setActionItem}
                                />
                            ))
                        )}
                    </tbody>
                </table>
            </div>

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
                <span className="pagination-info">Page {currentPage} of {totalPages || 1}</span>
                <button
                    className="pagination-btn"
                    disabled={currentPage === totalPages || totalPages === 0}
                    onClick={() => setCurrentPage(c => c + 1)}
                    title="Next Page"
                >
                    <FaArrowRight size={12} />
                </button>
                <button
                    className="pagination-btn"
                    disabled={currentPage === totalPages || totalPages === 0}
                    onClick={() => setCurrentPage(totalPages)}
                    title="Last Page"
                >
                    <FaAngleDoubleRight size={12} />
                </button>
            </div>

            <RowActionSheet
                open={!!actionItem}
                onClose={() => setActionItem(null)}
                title={actionItem ? `${actionItem.type} · ${actionItem.refOrBuyer || 'Unknown'}` : ""}
                subtitle={actionItem ? `${actionItem.date} · ${rowQty(actionItem)} pcs` : ""}
                actions={actionItem ? [
                    {
                        label: "View details",
                        icon: <FaEye size={15} />,
                        onClick: () => onViewInvoice && onViewInvoice(actionItem),
                    },
                    {
                        label: "Edit invoice",
                        icon: <FaEdit size={15} />,
                        onClick: () => onEditInvoice && onEditInvoice(actionItem),
                    },
                ] : []}
            />
        </div>
    );
}

/** One invoice row. Tap opens it; a long press raises the Edit / View sheet. */
function InvoiceRow({ inv, onView, onLongPress }) {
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
            onLongPress(inv);
        }, 450);
    }

    function endPress() {
        if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    }

    function activate() {
        if (fired.current) { fired.current = false; return; }
        onView();
    }

    return (
        <tr
            className={inv.type === 'Sale' ? 'sales-row' : ''}
            style={{ cursor: 'pointer' }}
            onPointerDown={startPress}
            onPointerUp={endPress}
            onPointerLeave={endPress}
            onPointerCancel={endPress}
            onContextMenu={(e) => { e.preventDefault(); onLongPress(inv); }}
            onClick={activate}
            title="Tap to view · long press for actions"
        >
            <td style={{ whiteSpace: 'nowrap' }}>{formatDateDDMMYYYY(inv.date)}</td>
            <td className={inv.type === 'Purchase' ? 'purchase-text' : 'sales-text'}>{inv.type}</td>
            <td>{inv.refOrBuyer}</td>
            <td>{rowQty(inv)}</td>
            <td>{inv.narration}</td>
        </tr>
    );
}
