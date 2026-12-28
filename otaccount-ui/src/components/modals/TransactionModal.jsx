import { useState, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { doc, updateDoc } from "firebase/firestore";
import { FaTrash, FaPlus, FaSave, FaCamera, FaUpload } from "react-icons/fa";
import { db } from "../../firebase";
import { syncNote } from "../../connectivity/syncToWebsite";
import { enqueueVoucher, flushVoucherOutbox } from "../../connectivity/voucherOutbox";
import { MAX_INVOICE_IMAGES, prepareInvoiceImage, uploadInvoiceImages } from "../../connectivity/invoiceImages";
import SearchableSelect from "../SearchableSelect";

export default function TransactionModal({ isOpen, onClose, type, onAddNewProduct }) {
    const { products, appId, dataScopeId, ownerId, refreshPendingOutbox } = useData();
    const { currentUser, userProfile } = useAuth();
    const { showMessageBox } = useMessageBox();

    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [refOrBuyer, setRefOrBuyer] = useState("");
    const [narration, setNarration] = useState("");
    const [items, setItems] = useState([{ productId: "", quantity: 1, key: Date.now() }]);
    const [images, setImages] = useState([]);
    const [preparingImages, setPreparingImages] = useState(false);
    const [loading, setLoading] = useState(false);
    const imageInputRef = useRef(null);
    const cameraInputRef = useRef(null);

    if (!isOpen) return null;

    const targetScope = dataScopeId || ownerId || currentUser?.uid;
    const isPurchase = type === 'purchase';
    const title = isPurchase ? "Purchase Invoice" : "Sales Voucher";
    const refLabel = isPurchase ? "Reference No.:" : "Buyer Name:";
    const collectionName = isPurchase ? "purchaseInvoices" : "salesVouchers";

    function handleAddItem() {
        setItems([...items, { productId: "", quantity: 1, key: Date.now() + Math.random() }]);
    }

    function handleRemoveItem(index) {
        const newItems = items.filter((_, i) => i !== index);
        setItems(newItems);
    }

    async function handleImagesPicked(event) {
        const input = event.target;
        // Snapshot the files before clearing the input. Clearing it empties a live
        // FileList on WebKit/Blink, which silently dropped every pick.
        const files = Array.from(input.files || []);
        input.value = "";
        if (!files.length) return;

        const room = MAX_INVOICE_IMAGES - images.length;
        if (room <= 0) {
            showMessageBox("Image limit reached", `You can attach up to ${MAX_INVOICE_IMAGES} images per voucher.`);
            return;
        }
        const batch = files.slice(0, room);

        setPreparingImages(true);
        const prepared = [];
        const failed = [];
        try {
            for (const file of batch) {
                try {
                    prepared.push(await prepareInvoiceImage(file));
                } catch (error) {
                    failed.push(`${file.name || "image"}: ${error.message}`);
                }
            }
            if (prepared.length) {
                setImages((list) => [...list, ...prepared].slice(0, MAX_INVOICE_IMAGES));
            }
        } finally {
            setPreparingImages(false);
        }

        const skipped = files.length - batch.length;
        if (failed.length || skipped > 0) {
            const notes = failed.slice();
            if (skipped > 0) notes.push(`${skipped} more file(s) ignored - ${MAX_INVOICE_IMAGES} images per voucher.`);
            showMessageBox(prepared.length ? "Some images were skipped" : "Image not attached", notes.join(" "));
        }
    }

    function removeImage(index) {
        setImages((list) => list.filter((_, i) => i !== index));
    }

    function handleItemChange(index, field, value) {
        const newItems = [...items];
        newItems[index][field] = value;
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
        const nowIso = new Date().toISOString();

        // User name for audit log
        const auditUserName = (userProfile?.name && userProfile.name.trim() !== "")
            ? userProfile.name
            : (currentUser.displayName || currentUser.email);

        // Snapshot product details directly inside each line item so Log History
        // always remembers the exact product name, SKU and price even if later deleted/edited.
        const itemSnapshots = items.map(({ productId, quantity }) => {
            const p = products.find(prod => prod.id === productId);
            const qty = Number(quantity);
            const unitPrice = p && p.price !== undefined && p.price !== null && p.price !== ""
                ? Number(p.price)
                : null;
            return {
                productId,
                productName: p?.name || "",
                sku: p?.sku || "",
                quantity: qty,
                ...(Number.isFinite(unitPrice) ? { rate: unitPrice } : {}),
            };
        });

        const invoiceData = {
            date,
            [isPurchase ? 'refNo' : 'buyerName']: refOrBuyer.trim(),
            narration,
            items: itemSnapshots,
            timestamp: nowIso,
            createdAt: nowIso,
            savedOnDeviceAt: nowIso,
            // Audit fields
            createdBy: auditUserName,
            lastEditedBy: auditUserName,
            editCount: 0,
            status: 'Created'
        };

        // Step 1: ALWAYS save to device localStorage outbox FIRST before any network call.
        // If electricity or internet drops mid-save, the voucher is NOT wasted.
        let outboxEntry = null;
        try {
            outboxEntry = enqueueVoucher({
                appId,
                scope: targetScope,
                type: isPurchase ? 'purchase' : 'sales',
                collectionName,
                voucherData: invoiceData,
            });
            if (refreshPendingOutbox) refreshPendingOutbox();
        } catch (storageError) {
            setLoading(false);
            return showMessageBox("Device Save Error", storageError.message);
        }

        // Step 2: Stream this voucher to the cloud immediately.
        try {
            const flushRes = await flushVoucherOutbox(targetScope, { onlyId: outboxEntry.id });
            if (refreshPendingOutbox) refreshPendingOutbox();
            const outcome = flushRes.results?.[0];

            // Slip photos are filed under the reference number only once the cloud voucher exists.
            let imageNote = "";
            if (outcome?.ok && images.length) {
                try {
                    const uploaded = await uploadInvoiceImages({
                        kind: isPurchase ? 'purchase' : 'sales',
                        ref: refOrBuyer,
                        prepared: images,
                    });
                    await updateDoc(
                        doc(db, `artifacts/${appId}/users/${targetScope}/${collectionName}`, outboxEntry.id),
                        { images: uploaded },
                    );
                    imageNote = ` ${uploaded.length} slip image(s) attached.`;
                } catch (error) {
                    imageNote = ` Slip images could not be saved (${error.message}).`;
                }
            }

            if (outcome?.ok) {
                showMessageBox(
                    "Saved & Synced",
                    `${title} saved on device and synced to cloud!${syncNote(outcome.websiteSync)}${imageNote}`,
                );
            } else {
                const reason = outcome?.offline
                    ? "No connection right now."
                    : (outcome?.error ? `Cloud sync pending: ${outcome.error}` : "Cloud sync pending.");
                const imgWarn = images.length ? " (Slip images need an online connection to upload.)" : "";
                showMessageBox(
                    "Saved Safely on Device",
                    `${title} is saved on this device and will auto-sync to the cloud when connection returns. Your voucher will NOT be lost.\n${reason}${imgWarn}`,
                );
            }

            onClose();
            // Reset form
            setDate(new Date().toISOString().split('T')[0]);
            setRefOrBuyer("");
            setNarration("");
            setItems([{ productId: "", quantity: 1, key: Date.now() }]);
            setImages([]);
        } catch (error) {
            showMessageBox(
                "Saved Safely on Device",
                `${title} is safely queued on this device and will retry syncing automatically.\n(${error.message})`,
            );
            onClose();
            setDate(new Date().toISOString().split('T')[0]);
            setRefOrBuyer("");
            setNarration("");
            setItems([{ productId: "", quantity: 1, key: Date.now() }]);
            setImages([]);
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

                    {/* Slip photos — camera shot or gallery/device upload, up to 15, compressed to under 100 KB each */}
                    <div className="txn-images">
                        <div className="txn-images-head">
                            <span>
                                Slip images <small>({images.length}/{MAX_INVOICE_IMAGES})</small>
                                {preparingImages && <small className="txn-images-busy"> Optimising…</small>}
                            </span>
                            <div className="txn-images-actions">
                                <button
                                    type="button"
                                    className="btn btn-secondary txn-add-item-btn"
                                    onClick={() => cameraInputRef.current?.click()}
                                    disabled={preparingImages || images.length >= MAX_INVOICE_IMAGES}
                                    title="Take a photo of the slip with the camera"
                                >
                                    <FaCamera size={11} /> Camera
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-secondary txn-add-item-btn"
                                    onClick={() => imageInputRef.current?.click()}
                                    disabled={preparingImages || images.length >= MAX_INVOICE_IMAGES}
                                    title="Upload photos from this device"
                                >
                                    <FaUpload size={11} /> Upload
                                </button>
                            </div>
                            <input
                                ref={cameraInputRef}
                                type="file"
                                accept="image/*"
                                capture="environment"
                                style={{ display: 'none' }}
                                onChange={handleImagesPicked}
                            />
                            <input
                                ref={imageInputRef}
                                type="file"
                                accept="image/*"
                                multiple
                                style={{ display: 'none' }}
                                onChange={handleImagesPicked}
                            />
                        </div>
                        {images.length > 0 && (
                            <div className="txn-thumbs">
                                {images.map((img, index) => (
                                    <div className="txn-thumb" key={`${img.name}-${index}`}>
                                        <img src={img.preview} alt={`Slip ${index + 1}`} />
                                        <button type="button" onClick={() => removeImage(index)} title="Remove image" aria-label="Remove image">
                                            <FaTrash size={9} />
                                        </button>
                                        <span>{(img.size / 1024).toFixed(0)} KB</span>
                                    </div>
                                ))}
                            </div>
                        )}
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
