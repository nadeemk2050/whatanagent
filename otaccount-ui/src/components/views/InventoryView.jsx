import { useState } from "react";
import { useData } from "../../context/DataContext";
import { usePermissions } from "../../context/PermissionsContext";
import {
    FaArrowDown, FaArrowUp, FaAngleDoubleDown, FaChevronRight,
} from 'react-icons/fa';
import WebsiteLinkButton from "../ui/WebsiteLinkButton";
import WebsiteEditButton from "../ui/WebsiteEditButton";

export default function InventoryView({ isActive, data, totalStock, onRowClick }) {
    const { loading } = useData();
    const { can } = usePermissions();
    const showWebsiteLink = can('inventory.websiteLink');
    const showAgentEdit = can('inventory.agentEdit');

    // Pages are stacked downwards instead of replacing each other: loading page 3
    // appends its rows under pages 1 and 2, so the operator can scroll through the
    // catalogue without losing place. Jumping straight to any page (including the
    // last) inserts only that page, and the page above can be opened from there.
    const [loadedPages, setLoadedPages] = useState([1]);
    const [jumpTo, setJumpTo] = useState("");

    // Reset to the first page when the search/filter result set changes. Adjusting
    // state during render (rather than in an effect) avoids a stale first paint.
    const [lastData, setLastData] = useState(data);
    if (data !== lastData) {
        setLastData(data);
        setLoadedPages([1]);
        setJumpTo("");
    }

    if (!isActive) return null;

    if (loading) return <div>Loading Inventory...</div>;

    // Page sizes: 12 items on the first page, 17 on every page after it.
    const pageSize = (page) => (page === 1 ? 12 : 17);
    const pageStart = (page) => (page === 1 ? 0 : 12 + (page - 2) * 17);
    const pageRows = (page) => data.slice(pageStart(page), pageStart(page) + pageSize(page));
    const totalPages = data.length > 12 ? 1 + Math.ceil((data.length - 12) / 17) : 1;

    const pages = [...loadedPages].sort((a, b) => a - b);
    const highestLoaded = pages[pages.length - 1] || 1;
    const nextPage = highestLoaded < totalPages ? highestLoaded + 1 : null;

    // The page above the highest one that has not been opened yet. After jumping to
    // the last page this is "last - 1", so the older pages can be filled in one at
    // a time without having to go back to page 2 first.
    let previousMissing = null;
    for (let page = highestLoaded - 1; page >= 1; page -= 1) {
        if (!loadedPages.includes(page)) { previousMissing = page; break; }
    }

    function loadPage(page) {
        if (!Number.isInteger(page) || page < 1 || page > totalPages) return;
        if (loadedPages.includes(page)) {
            document.getElementById(`inv-page-${page}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }
        setLoadedPages(prev => [...prev, page].sort((a, b) => a - b));
        window.setTimeout(() => {
            document.getElementById(`inv-page-${page}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
    }

    function handleJump(e) {
        e.preventDefault();
        const page = parseInt(jumpTo, 10);
        if (!Number.isFinite(page)) return;
        loadPage(Math.min(Math.max(page, 1), totalPages));
        setJumpTo("");
    }

    return (
        <div className="section active">
            <div id="total-stock-balance">
                <span>Total Stock : {totalStock}</span>
            </div>

            <div className="table-responsive">
                <table id="inventory-overview-table">
                    <thead>
                        <tr>
                            <th>Product Name</th>
                            <th style={{ textAlign: 'right' }}>Current Stock</th>
                        </tr>
                    </thead>
                    <tbody>
                        {data.length === 0 ? (
                            <tr><td colSpan="2" style={{ textAlign: 'center', padding: '20px', color: '#888' }}>No products found.</td></tr>
                        ) : (
                            pages.flatMap(page => {
                                const rows = pageRows(page);
                                if (rows.length === 0) return [];
                                return [
                                    <tr key={`page-head-${page}`} id={`inv-page-${page}`} className="inv-page-divider">
                                        <td colSpan="2">
                                            Page {page} <span className="inv-page-count">· {rows.length} items</span>
                                        </td>
                                    </tr>,
                                    ...rows.map(p => (
                                        <tr key={p.id} onClick={onRowClick ? () => onRowClick(p.id) : undefined} style={{ cursor: onRowClick ? 'pointer' : 'default' }}>
                                            <td>
                                                {showWebsiteLink && <WebsiteLinkButton product={p} />}
                                                {showAgentEdit && <WebsiteEditButton product={p} />}
                                                {p.websiteMissing && (
                                                    <span title="This product no longer exists on the website"
                                                        style={{ marginRight: 6, fontSize: '0.72rem', color: '#b26a00' }}>⚠️</span>
                                                )}
                                                {p.name}
                                            </td>
                                            <td style={{ textAlign: 'right', fontWeight: 'bold', color: p.stock < 10 ? 'red' : 'inherit' }}>{p.stock}</td>
                                        </tr>
                                    )),
                                ];
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {data.length > 0 && totalPages > 1 && (
                <div className="inv-pager">
                    <button
                        type="button"
                        className="inv-pager-btn"
                        disabled={previousMissing === null}
                        onClick={() => previousMissing && loadPage(previousMissing)}
                        title={previousMissing ? `Open page ${previousMissing} above` : "Every page above is already open"}
                    >
                        <FaArrowUp size={12} />
                        {previousMissing ? `Open page ${previousMissing}` : "All pages above open"}
                    </button>

                    <button
                        type="button"
                        className="inv-pager-btn primary"
                        disabled={nextPage === null}
                        onClick={() => nextPage && loadPage(nextPage)}
                        title={nextPage ? `Add page ${nextPage} below` : "Last page is already open"}
                    >
                        <FaArrowDown size={12} />
                        {nextPage ? `Show more (page ${nextPage})` : "Last page shown"}
                    </button>

                    <button
                        type="button"
                        className="inv-pager-btn"
                        disabled={loadedPages.includes(totalPages)}
                        onClick={() => loadPage(totalPages)}
                        title={`Open the last page (${totalPages})`}
                    >
                        <FaAngleDoubleDown size={13} />
                        Last page
                    </button>

                    <form className="inv-pager-jump" onSubmit={handleJump}>
                        <span>Go to</span>
                        <input
                            type="number"
                            min="1"
                            max={totalPages}
                            inputMode="numeric"
                            value={jumpTo}
                            onChange={e => setJumpTo(e.target.value)}
                            placeholder={String(Math.min(highestLoaded + 1, totalPages))}
                            aria-label={`Page number, 1 to ${totalPages}`}
                        />
                        <span className="inv-pager-of">of {totalPages}</span>
                        <button type="submit" className="inv-pager-go" title="Open this page" aria-label="Open this page">
                            <FaChevronRight size={11} />
                        </button>
                    </form>
                </div>
            )}
        </div>
    );
}
