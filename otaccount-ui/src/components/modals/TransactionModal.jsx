import { useState, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { usePermissions } from "../../context/PermissionsContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { collection, doc, runTransaction } from "firebase/firestore";
import { FaTrash, FaPlus, FaSave } from "react-icons/fa";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote } from "../../connectivity/syncToWebsite";
import SearchableSelect from "../SearchableSelect";

export default function TransactionModal({ isOpen, onClose, type, onAddNewProduct }) {
    const { products, appId, dataScopeId, ownerId } = useData();
    const { currentUser, userProfile } = useAuth();
    const { showMessageBox } = useMessageBox();
    const { can } = usePermissions();

    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [refOrBuyer, setRefOrBuyer] = useState("");
    const [narration, setNarration] = useState("");
    const [items, setItems] = useState([{ productId: "", quantity: 1, sellPrice: "", key: Date.now() }]);
    const [loading, setLoading] = useState(false);

    if (!isOpen) return null;

    const targetScope = dataScopeId || ownerId || currentUser?.uid;
    const isPurchase = type === 'purchase';
    const showSellPrice = isPurchase && can('products.sellPrice');
    const title = isPurchase ? "Purchase Invoice" : "Sales Voucher";
    const refLabel = isPurchase ? "Reference No.:" : "Buyer Name:";
    const collectionName = isPurchase ? "purchaseInvoices" : "salesVouchers";

    function handleAddItem() {
        setItems([...items, { productId: "", quantity: 1, sellPrice: "", key: Date.now() + Math.random() }]);
    }

    function handleRemoveItem(index) {
        const newItems = items.filter((_, i) => i !== index);
        setItems(newItems);
    }

    function handleItemChange(index, field, value) {
        const newItems = [...items];
        newItems[index][field] = value;
        // Picking a product fills its sell price from the stored (website) price.
        if (field === 'productId' && showSellPrice) {
            const product = products.find(p => p.id === value);
            newItems[index].sellPrice = product && product.price !== undefined && product.price !== null
                ? String(product.price)
                : "";
        }
        setItems(newItems);
    }

    const totalQuantity = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

    async function handleSubmit(e) {
        e.preventDefault();
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");

        if (!refOrBuyer.trim()) return showMessageBox("Input Error", `Please enter ${isPurchase ? "Reference No." : "Buyer Name"}.`);
        if (items.some(item => !item.productId || item.quantity <= 0)) {
            return showMessageBox("Input Error", "Please ensure all items have a valid product and quantity > 0.");
        }
        if (showSellPrice && items.some(item => item.sellPrice !== "" && item.sellPrice !== undefined && item.sellPrice !== null
            && (!Number.isFinite(Number(item.sellPrice)) || Number(item.sellPrice) < 0))) {
            return showMessageBox("Input Error", "Sell price must be zero or more, or left empty.");
        }

        if (!isPurchase) {
            // Check stock availability
            const insufficient = [];
            items.forEach(item => {
                const product = products.find(p => p.id === item.productId);
                if (!product || product.stock < item.quantity) {
                    insufficient.push(`${product?.name || 'Unknown'} (Stock: ${product?.stock}, Req: ${item.quantity})`);
                }
            });
            if (insufficient.length > 0) {
                return showMessageBox("Insufficient Stock", "Not enough stock for:\n" + insufficient.join("\n"));
            }
        }

        setLoading(true);

        try {
            await runTransaction(db, async (transaction) => {
                // 1. Perform ALL Reads first
                const productReads = [];
                for (const item of items) {
                    const productRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, item.productId);
                    productReads.push({ ref: productRef, item });
                }

                const productDocs = await Promise.all(productReads.map(p => transaction.get(p.ref)));

                // 2. Perform ALL Writes
                productDocs.forEach((docSnap, index) => {
                    if (!docSnap.exists()) {
                        throw new Error(`Product ${productReads[index].item.productId} not found.`);
                    }

                    const currentStock = docSnap.data().stock || 0;
                    const item = productReads[index].item;
                    const newStock = isPurchase
                        ? currentStock + Number(item.quantity)
                        : currentStock - Number(item.quantity);

                    if (newStock < 0) {
                        throw new Error(`Stock would become negative for product ${item.productId}`);
                    }

                    const rawPrice = showSellPrice ? item.sellPrice : "";
                    const sellPrice = rawPrice === "" || rawPrice === undefined || rawPrice === null ? null : Number(rawPrice);
                    transaction.update(productReads[index].ref, {
                        stock: newStock,
                        ...(sellPrice !== null && Number.isFinite(sellPrice) ? { price: sellPrice } : {}),
                    });
                });

                // User name for audit log
                const auditUserName = (userProfile?.name && userProfile.name.trim() !== "")
                    ? userProfile.name
                    : (currentUser.displayName || currentUser.email);

                // Create invoice
                const invoiceData = {
                    date,
                    [isPurchase ? 'refNo' : 'buyerName']: refOrBuyer,
                    narration,
                    items: items.map(({ productId, quantity, sellPrice }) => ({
                        productId,
                        quantity: Number(quantity),
                        ...(showSellPrice && sellPrice !== "" && sellPrice !== undefined && sellPrice !== null
                            ? { sellPrice: Number(sellPrice) } : {}),
                    })),
                    timestamp: new Date().toISOString(),
                    // Audit fields
                    createdBy: auditUserName,
                    lastEditedBy: auditUserName,
                    editCount: 0,
                    status: 'Created'
                };

                const newInvoiceRef = doc(collection(db, `artifacts/${appId}/users/${targetScope}/${collectionName}`));
                transaction.set(newInvoiceRef, invoiceData);
            });

            const sync = await pushLocalProducts({
                appId,
                scope: targetScope,
                productIds: items.map(item => item.productId),
                fields: ["stock"],
            });

            showMessageBox("Success", `${title} saved successfully!${syncNote(sync)}`);
            onClose();
            // Reset form
            setDate(new Date().toISOString().split('T')[0]);
            setRefOrBuyer("");
            setNarration("");
            setItems([{ productId: "", quantity: 1, sellPrice: "", key: Date.now() }]);
        } catch (error) {
            showMessageBox("Error", "Failed to save transaction: " + error.message);
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div
                className={`modal-content ${isPurchase ? 'txn-theme-purchase' : 'txn-theme-sales'}`}
                onClick={e => e.stopPropagation()}
                style={{ width: '100%', maxWidth: '620px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '18px 20px' }}
            >
                <button className="modal-close-btn" onClick={onClose}>&times;</button>
                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
                    <div className="txn-top-bar">
                        <h2 style={{ margin: 0, fontSize: '1.25rem', whiteSpace: 'nowrap', color: '#2c3e50' }}>
                            {isPurchase ? 'Purchase' : 'Sales'}
                        </h2>
                        <div className="txn-top-bar-meta">
                            <input type="date" value={date} onChange={e => setDate(e.target.value)} title="Date" required />
                            <input
                                type="text"
                                value={refOrBuyer}
                                onChange={e => setRefOrBuyer(e.target.value)}
                                placeholder={isPurchase ? 'Ref No.' : 'Buyer name'}
                                title={refLabel}
                                required
                            />
                        </div>
                    </div>

                    <div className="txn-items-head">
                        <span>Items <span className="txn-items-count">({items.length})</span></span>
                        <span className="txn-total-qty">Qty: <strong>{totalQuantity}</strong></span>
                    </div>

                    <div className="txn-item-list">
                        {items.map((item, index) => {
                            const product = products.find(p => p.id === item.productId);
                            return (
                                <div key={item.key} className="txn-item-row">
                                    <div className="txn-item-product">
                                        <SearchableSelect
                                            compact
                                            options={products}
                                            value={item.productId}
                                            onChange={(val) => handleItemChange(index, 'productId', val)}
                                            placeholder="Select Product"
                                            storageKey="recent_product_selection"
                                            onAddNew={onAddNewProduct}
                                            addNewLabel="Add Product (Ctrl+C)"
                                        />
                                    </div>
                                    {product && (
                                        <span className="txn-item-stock" title="Available stock" style={{ color: product.stock > 0 ? '#10b981' : '#ef4444' }}>
                                            {product.stock} in stock
                                        </span>
                                    )}
                                    <input
                                        type="number"
                                        min="1"
                                        value={item.quantity}
                                        onChange={e => handleItemChange(index, 'quantity', e.target.value)}
                                        title="Quantity"
                                        required
                                        className="txn-qty-input"
                                    />
                                    {showSellPrice && (
                                        <input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={item.sellPrice ?? ""}
                                            onChange={e => handleItemChange(index, 'sellPrice', e.target.value)}
                                            title="Sell price for this product"
                                            placeholder="Sell"
                                            className="txn-qty-input txn-sell-input"
                                        />
                                    )}
                                    <button type="button" onClick={() => handleRemoveItem(index)} title="Remove item" className="txn-remove-btn">
                                        <FaTrash size={14} />
                                    </button>
                                </div>
                            );
                        })}
                    </div>

                    <div style={{ marginTop: '6px' }}>
                        <button type="button" className="btn btn-secondary txn-add-item-btn" onClick={handleAddItem} title="Add item">
                            <FaPlus size={11} /> Item
                        </button>
                    </div>

                    <div className="txn-bottom-bar">
                        <textarea
                            value={narration}
                            onChange={e => setNarration(e.target.value)}
                            placeholder="Narration (optional)"
                            rows={1}
                            className="txn-narration"
                        />
                        <button
                            type="submit"
                            className="btn btn-success txn-save-btn"
                            disabled={loading}
                            title={loading ? 'Saving...' : 'Save'}
                            aria-label={loading ? 'Saving' : 'Save'}
                        >
                            {loading ? '…' : <FaSave size={16} />}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
