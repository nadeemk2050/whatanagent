import { Fragment, useState, useMemo, useEffect } from "react";
import { useData } from "../../context/DataContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import SearchableSelect from "../SearchableSelect";
import { FaArrowLeft, FaFilePdf, FaFileExcel, FaTimes, FaListUl, FaAlignLeft } from "react-icons/fa";
import { formatDateDDMMYYYY } from "../../utils/dateFormat";

export default function ProductLedgerModal({ isOpen, onClose, initialProductId, onViewTransaction }) {
    const { products, purchaseInvoices, salesVouchers } = useData();
    const { showMessageBox } = useMessageBox();

    const [selectedProductId, setSelectedProductId] = useState(initialProductId || "");
    // Compact (cond) shows one line per movement; detailed (detl) adds the narration
    // under each line. Compact is the default so the table stays narrow on phones.
    const [detailed, setDetailed] = useState(false);

    useEffect(() => {
        if (isOpen && initialProductId) {
            setSelectedProductId(initialProductId);
        }
    }, [isOpen, initialProductId]);
    // Removed unused searchTerm state

    const ledgerEntries = useMemo(() => {
        if (!isOpen || !selectedProductId) return [];

        const entries = [];
        purchaseInvoices.forEach(inv => {
            inv.items.forEach(item => {
                if (item.productId === selectedProductId) {
                    entries.push({
                        date: inv.date,
                        type: 'Purchase',
                        quantity: Number(item.quantity),
                        refNo: inv.refNo,
                        party: 'Purchase',
                        narration: inv.narration,
                        timestamp: inv.timestamp,
                        balanceChange: Number(item.quantity),
                        originalRef: inv
                    });
                }
            });
        });

        salesVouchers.forEach(v => {
            v.items.forEach(item => {
                if (item.productId === selectedProductId) {
                    entries.push({
                        date: v.date,
                        type: 'Sale',
                        quantity: Number(item.quantity),
                        refNo: 'N/A',
                        party: v.buyerName,
                        narration: v.narration,
                        timestamp: v.timestamp,
                        balanceChange: -Number(item.quantity),
                        originalRef: v
                    });
                }
            });
        });

        return entries.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    }, [selectedProductId, purchaseInvoices, salesVouchers, isOpen]);

    const summaryStats = useMemo(() => {
        let totalPurchased = 0;
        let totalSold = 0;
        let purchaseCount = 0;
        let saleCount = 0;

        ledgerEntries.forEach(entry => {
            if (entry.type === 'Purchase') {
                totalPurchased += entry.quantity;
                purchaseCount++;
            } else if (entry.type === 'Sale') {
                totalSold += entry.quantity;
                saleCount++;
            }
        });

        return { totalPurchased, totalSold, purchaseCount, saleCount };
    }, [ledgerEntries]);

    if (!isOpen) return null;

    const product = products.find(p => p.id === selectedProductId);

    let runningBalance = 0;

    function handleDownloadPDF() {
        if (!product || ledgerEntries.length === 0) return showMessageBox("No Data", "No ledger data to download.");

        const doc = new jsPDF('landscape');
        doc.setFontSize(18);
        doc.text(`Product Ledger: ${product.name}`, 14, 22);
        doc.setFontSize(10);
        doc.text(`Current Stock: ${product.stock}`, 14, 30);
        doc.text(`Total Purchased: ${summaryStats.totalPurchased} (in ${summaryStats.purchaseCount} records)`, 14, 35);
        doc.text(`Total Sold: ${summaryStats.totalSold} (in ${summaryStats.saleCount} records)`, 14, 40);

        let bal = 0;
        const body = ledgerEntries.map(entry => {
            bal += entry.balanceChange;
            const purQty = entry.type === 'Purchase' ? entry.quantity : '';
            const saleQty = entry.type === 'Sale' ? entry.quantity : '';
            return [formatDateDDMMYYYY(entry.date), entry.refNo, purQty, saleQty, bal, entry.party, entry.narration];
        });

        autoTable(doc, {
            startY: 45,
            head: [["Date", "Ref", "Pur Qty", "Sold Qty", "Balance", "Party", "Narration"]],
            body: body,
        });
        doc.save(`ledger_${product.name}.pdf`);
    }

    function handleDownloadExcel() {
        if (!product || ledgerEntries.length === 0) return showMessageBox("No Data", "No ledger data to download.");

        let bal = 0;
        const data = [
            [`Product Ledger: ${product.name}`],
            [`Current Stock: ${product.stock}`],
            [`Total Purchased: ${summaryStats.totalPurchased}`, `Records: ${summaryStats.purchaseCount}`],
            [`Total Sold: ${summaryStats.totalSold}`, `Records: ${summaryStats.saleCount}`],
            [],
            ["Date", "Ref", "Pur Qty", "Sold Qty", "Balance", "Party", "Narration"],
            ...ledgerEntries.map(entry => {
                bal += entry.balanceChange;
                const purQty = entry.type === 'Purchase' ? entry.quantity : '';
                const saleQty = entry.type === 'Sale' ? entry.quantity : '';
                return [formatDateDDMMYYYY(entry.date), entry.refNo, purQty, saleQty, bal, entry.party, entry.narration];
            })
        ];

        const ws = XLSX.utils.aoa_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Ledger");
        XLSX.writeFile(wb, `ledger_${product.name}.xlsx`);
    }

    return (
        <div className="rpt-shell" role="dialog" aria-modal="true" aria-label="Product Ledger">
            <div className="rpt-head">
                <div className="rpt-head-left">
                    <button className="rpt-icon-btn" onClick={onClose} title="Back" aria-label="Back">
                        <FaArrowLeft size={16} />
                    </button>
                    <div style={{ minWidth: 0 }}>
                        <h2 className="rpt-title">Product Ledger</h2>
                        <p className="rpt-sub">
                            {product
                                ? <><strong>{product.name}</strong> · balance {product.stock}</>
                                : "Pick a product to see every movement"}
                        </p>
                    </div>
                </div>
                <div className="rpt-actions">
                    <button
                        type="button"
                        className={`rpt-toggle-btn ${detailed ? 'active' : ''}`}
                        onClick={() => setDetailed(v => !v)}
                        title={detailed ? "Switch to compact view" : "Switch to detailed view (shows narration)"}
                        aria-pressed={detailed}
                    >
                        {detailed ? <FaListUl size={13} /> : <FaAlignLeft size={13} />}
                        {detailed ? "Cond" : "Detl"}
                    </button>
                    <button className="rpt-icon-btn red" onClick={handleDownloadPDF}
                        disabled={!selectedProductId || ledgerEntries.length === 0}
                        title="Download PDF" aria-label="Download PDF">
                        <FaFilePdf size={17} />
                    </button>
                    <button className="rpt-icon-btn green" onClick={handleDownloadExcel}
                        disabled={!selectedProductId || ledgerEntries.length === 0}
                        title="Download Excel" aria-label="Download Excel">
                        <FaFileExcel size={17} />
                    </button>
                    <button className="rpt-icon-btn" onClick={onClose} title="Close" aria-label="Close">
                        <FaTimes size={16} />
                    </button>
                </div>
            </div>

            <div className="rpt-body">
                <div className="rpt-body-pad">
                    <div className="form-group">
                    <label>Select Product:</label>
                    <SearchableSelect
                        options={products}
                        value={selectedProductId}
                        onChange={(id) => setSelectedProductId(id)}
                        placeholder="Search product..."
                        storageKey="product-ledger-recent"
                    />
                </div>

                {product && (
                    <div style={{ marginBottom: '15px', padding: '15px', backgroundColor: '#e9f0f7', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontWeight: 'bold', fontSize: '1.2em' }}>Current Balance: <span style={{ color: '#28a745' }}>{product.stock}</span></span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9em', color: '#555', borderTop: '1px solid #ccc', paddingTop: '10px' }}>
                            <div>
                                <strong>Total Purchased:</strong> {summaryStats.totalPurchased} <span style={{ color: '#888' }}>({summaryStats.purchaseCount} records)</span>
                            </div>
                            <div>
                                <strong>Total Sold:</strong> {summaryStats.totalSold} <span style={{ color: '#888' }}>({summaryStats.saleCount} records)</span>
                            </div>
                        </div>
                    </div>
                )}

                </div>

                <div className="rpt-scroll">
                    <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '680px' }}>
                        <thead style={{ position: 'sticky', top: 0, backgroundColor: '#007bff', color: 'white', zIndex: 10 }}>
                            <tr>
                                <th style={{ padding: '10px' }}>Date</th>
                                <th style={{ padding: '10px' }}>Ref</th>
                                <th style={{ padding: '10px', textAlign: 'right' }}>Pur Qty</th>
                                <th style={{ padding: '10px', textAlign: 'right' }}>Sold Qty</th>
                                <th style={{ padding: '10px', textAlign: 'right' }}>Balance</th>
                                <th style={{ padding: '10px' }}>Party</th>
                            </tr>
                        </thead>
                        <tbody>
                            {ledgerEntries.length === 0 ? (
                                <tr><td colSpan="6" style={{ textAlign: 'center', padding: '20px' }}>No transactions found.</td></tr>
                            ) : (
                                ledgerEntries.map((entry, idx) => {
                                    runningBalance += entry.balanceChange;
                                    const balance = runningBalance;
                                    return (
                                        <Fragment key={idx}>
                                            <tr
                                                onClick={() => onViewTransaction && onViewTransaction(entry.originalRef, entry.type)}
                                                style={{ borderBottom: detailed ? 'none' : '1px solid #eee', cursor: 'pointer' }}
                                                title="Click to view details"
                                            >
                                                <td style={{ padding: '10px' }}>{formatDateDDMMYYYY(entry.date)}</td>
                                                <td style={{ padding: '10px' }}>{entry.refNo}</td>
                                                <td style={{ padding: '10px', textAlign: 'right', fontWeight: 'bold', color: '#b45309' }}>{entry.type === 'Purchase' ? entry.quantity : '-'}</td>
                                                <td style={{ padding: '10px', textAlign: 'right', fontWeight: 'bold', color: '#047857' }}>{entry.type === 'Sale' ? entry.quantity : '-'}</td>
                                                <td style={{ padding: '10px', textAlign: 'right', fontWeight: 'bold' }}>{balance}</td>
                                                <td style={{ padding: '10px' }}>{entry.party}</td>
                                            </tr>
                                            {detailed && (
                                                <tr className="ledger-detail-row">
                                                    <td colSpan="6">
                                                        <span className="ledger-detail-label">{entry.type}</span>
                                                        {entry.narration ? entry.narration : <em style={{ color: '#94a3b8' }}>No narration</em>}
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
        </div>
    );
}
