import { usePermissions } from "../../context/PermissionsContext";
import WebsiteLinkButton from "../ui/WebsiteLinkButton";
import WebsiteEditButton from "../ui/WebsiteEditButton";
import { FaTimes } from "react-icons/fa";

/**
 * One saved search list. The dashboard stacks these downwards: pinning a search
 * keeps its products on screen and the next search appears underneath.
 */
export default function ProductSearchGroup({ label, products = [], onRemove, onRowClick }) {
    const { can } = usePermissions();
    const showWebsiteLink = can('inventory.websiteLink');
    const showAgentEdit = can('inventory.agentEdit');
    const totalQty = products.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);

    return (
        <section className="search-group">
            <div className="search-group-head">
                <span className="search-group-title">{label}</span>
                <span className="search-group-meta">
                    {products.length} product(s) · total qty {totalQty}
                </span>
                {onRemove && (
                    <button
                        type="button"
                        className="search-group-remove"
                        onClick={onRemove}
                        title="Remove this list"
                        aria-label="Remove this list"
                    >
                        <FaTimes size={12} />
                    </button>
                )}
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
                        {products.length === 0 ? (
                            <tr><td colSpan="2" style={{ textAlign: 'center', padding: '18px', color: '#888' }}>No products in this list.</td></tr>
                        ) : products.map(p => (
                            <tr
                                key={p.id}
                                onClick={onRowClick ? () => onRowClick(p.id) : undefined}
                                style={{ cursor: onRowClick ? 'pointer' : 'default' }}
                            >
                                <td>
                                    {showWebsiteLink && <WebsiteLinkButton product={p} />}
                                    {showAgentEdit && <WebsiteEditButton product={p} />}
                                    {p.name}
                                </td>
                                <td style={{ textAlign: 'right', fontWeight: 'bold', color: p.stock < 10 ? 'red' : 'inherit' }}>
                                    {p.stock}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </section>
    );
}
