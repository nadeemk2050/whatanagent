import { useState, useEffect } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { doc, runTransaction } from "firebase/firestore";
import { FaTrash, FaPlus, FaSave, FaCalendarAlt, FaUser, FaEdit } from "react-icons/fa";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote } from "../../connectivity/syncToWebsite";
import SearchableSelect from "../SearchableSelect";

function ordinalSuffix(i) {
    var j = i % 10,
        k = i % 100;
    if (j == 1 && k != 11) {
        return i + "st";
    }
    if (j == 2 && k != 12) {
        return i + "nd";
    }
    if (j == 3 && k != 13) {
        return i + "rd";
    }
    return i + "th";
}

export default function EditSalesModal({ isOpen, onClose, voucherToEdit, onAddNewProduct, isReadOnly = false }) {
    const { products, appId, dataScopeId, ownerId } = useData();
    const { currentUser, userProfile } = useAuth();
    const { showMessageBox } = useMessageBox();

    const [date, setDate] = useState("");
    const [buyerName, setBuyerName] = useState("");
    const [narration, setNarration] = useState("");
    const [items, setItems] = useState([]);
    const [loading, setLoading] = useState(false);
    const [unlocked, setUnlocked] = useState(false);

    const targetScope = dataScopeId || ownerId || currentUser?.uid;
    const readOnly = isReadOnly && !unlocked;

    useEffect(() => {
        if (voucherToEdit) {
            setDate(voucherToEdit.date);
            setBuyerName(voucherToEdit.buyerName || "");
            setNarration(voucherToEdit.narration || "");
            setItems(voucherToEdit.items.map(item => ({ ...item, key: Math.random() })));
        }
        setUnlocked(false);
    }, [voucherToEdit, isOpen, isReadOnly]);

    if (!isOpen || !voucherToEdit) return null;

    function requestEdit() {
        showMessageBox(
            "Confirm Edit",
            "Enter password to edit this voucher.",
            "confirm",
            () => setUnlocked(true),
            null,
            true,
            "abcd"
        );
    }

    const totalQty = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

    function handleAddItem() {
        setItems([...items, { productId: "", quantity: 1, key: Math.random() }]);
    }

    function handleRemoveItem(index) {
        setItems(items.filter((_, i) => i !== index));
    }

    function handleItemChange(index, field, value) {
        const newItems = [...items];
        newItems[index][field] = value;
        setItems(newItems);
    }

    async function handleSave() {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");

        // Validation
        if (!date || !buyerName) return showMessageBox("Input Error", "Date and Buyer Name are required.");
        if (items.some(i => !i.productId || i.quantity <= 0)) return showMessageBox("Input Error", "Invalid items.");

        setLoading(true);

        try {
            await runTransaction(db, async (transaction) => {
                const productChanges = {};

                // Reverse old items (+ to stock)
                voucherToEdit.items.forEach(item => {
                    productChanges[item.productId] = (productChanges[item.productId] || 0) + item.quantity;
                });

                // Apply new items (- from stock)
                items.forEach(item => {
                    productChanges[item.productId] = (productChanges[item.productId] || 0) - Number(item.quantity);
                });

                // Read all affected products
                for (const productId of Object.keys(productChanges)) {
                    const productRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, productId);
                    const productDoc = await transaction.get(productRef);
                    if (!productDoc.exists()) throw new Error(`Product ${productId} not found.`);

                    const currentStock = productDoc.data().stock;
                    const newStock = currentStock + productChanges[productId];

                    if (newStock < 0) throw new Error(`Insufficient stock for product ${productDoc.data().name}. Available: ${currentStock}, Required Change: ${-productChanges[productId]}`);

                    transaction.update(productRef, { stock: newStock });
                }

                const auditUserName = (userProfile?.name && userProfile.name.trim() !== "")
                    ? userProfile.name
                    : (currentUser.displayName || currentUser.email);

                // Update voucher
                const voucherRef = doc(db, `artifacts/${appId}/users/${targetScope}/salesVouchers`, voucherToEdit.id);
                const currentEditCount = (voucherToEdit.editCount || 0) + 1;
                const nowIso = new Date().toISOString();

                transaction.update(voucherRef, {
                    date,
                    buyerName,
                    narration,
                    items: items.map(item => ({
                        productId: item.productId,
                        quantity: Number(item.quantity),
                        ...(item.productName ? { productName: item.productName } : {}),
                        ...(item.sku ? { sku: item.sku } : {}),
                        ...(item.rate !== undefined && item.rate !== null && item.rate !== "" ? { rate: Number(item.rate) } : {}),
                    })),
                    createdAt: voucherToEdit.createdAt || voucherToEdit.savedOnDeviceAt || voucherToEdit.timestamp || nowIso,
                    modifiedAt: nowIso,
                    timestamp: nowIso,
                    // Audit fields
                    lastEditedBy: auditUserName,
                    editCount: currentEditCount,
                    status: currentEditCount === 1 ? 'Edited' : `${ordinalSuffix(currentEditCount)} Time Edited`
                });
            });

            const affected = [...new Set([
                ...voucherToEdit.items.map(item => item.productId),
                ...items.map(item => item.productId),
            ])];
            const sync = await pushLocalProducts({
                appId, scope: targetScope, productIds: affected, fields: ["stock"],
            });

            showMessageBox("Success", `Sales Voucher updated successfully!${syncNote(sync)}`);
            onClose();
        } catch (error) {
            showMessageBox("Error", "Failed to update voucher: " + error.message);
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="modal-overlay" onClick={onClose} style={{ alignItems: 'flex-start' }}>
            <div
                className="modal-content txn-theme-sales"
                onClick={e => e.stopPropagation()}
                style={{ width: '100%', maxWidth: '760px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', padding: '18px 20px' }}
            >
                <button className="modal-close-btn" onClick={onClose}>&times;</button>
                <div className="txn-top-bar">
                    <h2 style={{ margin: 0, fontSize: '1.25rem', whiteSpace: 'nowrap', color: '#2c3e50' }}>
                        Sales Voucher <span className="doc-badge">{readOnly ? 'VIEW' : 'EDIT'}</span>
                        {readOnly && (
                            <button
                                type="button"
                                className="doc-edit-btn"
                                onClick={requestEdit}
                                title="Edit voucher"
                            >
                                <FaEdit size={11} /> Edit
                            </button>
                        )}
                    </h2>
                    <div className="txn-top-bar-meta">
                        {readOnly ? (
                            <>
                                <span className="doc-meta-item" title="Voucher date"><FaCalendarAlt size={12} /> {date || '—'}</span>
                                <span className="doc-meta-item" title="Buyer"><FaUser size={12} /> {buyerName || '—'}</span>
                            </>
                        ) : (
                            <>
                                <input type="date" value={date} onChange={e => setDate(e.target.value)} title="Voucher date" />
                                <input type="text" value={buyerName} onChange={e => setBuyerName(e.target.value)} placeholder="Buyer name" title="Buyer name" />
                            </>
                        )}
                    </div>
                </div>

                <div className="txn-items-head">
                    <span>Items <span className="txn-items-count">({items.length})</span></span>
                    <span className="txn-total-qty">Qty: <strong>{totalQty}</strong></span>
                </div>

                <div className="txn-item-list">
                    {items.map((item, index) => {
                        const product = products.find(p => p.id === item.productId);
                        return (
                            <div key={item.key} className="txn-item-row">
                                {readOnly ? (
                                    <>
                                        <span className="doc-item-name">{product ? product.name : 'Unknown Product'}</span>
                                        <span className="doc-qty-badge">{Number(item.quantity) || 0} pcs</span>
                                    </>
                                ) : (
                                    <>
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
                                        <input
                                            type="number"
                                            min="1"
                                            value={item.quantity}
                                            onChange={e => handleItemChange(index, 'quantity', e.target.value)}
                                            title="Quantity"
                                            className="txn-qty-input"
                                        />
                                        <button type="button" onClick={() => handleRemoveItem(index)} title="Remove item" className="txn-remove-btn">
                                            <FaTrash size={14} />
                                        </button>
                                    </>
                                )}
                            </div>
                        );
                    })}
                </div>

                {!readOnly && (
                    <div style={{ marginTop: '6px' }}>
                        <button type="button" className="btn btn-secondary txn-add-item-btn" onClick={handleAddItem} title="Add item">
                            <FaPlus size={11} /> Item
                        </button>
                    </div>
                )}

                <div className="txn-bottom-bar">
                    {readOnly ? (
                        <div className="doc-narration">
                            <span className="doc-narration-label">Narration</span>
                            <span>{narration || '—'}</span>
                        </div>
                    ) : (
                        <>
                            <textarea
                                value={narration}
                                onChange={e => setNarration(e.target.value)}
                                placeholder="Narration (optional)"
                                rows={1}
                                className="txn-narration"
                            />
                            <button
                                className="btn btn-success txn-save-btn"
                                onClick={handleSave}
                                disabled={loading}
                                title={loading ? 'Saving...' : 'Save changes'}
                                aria-label="Save changes"
                            >
                                {loading ? '…' : <FaSave size={16} />}
                            </button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
