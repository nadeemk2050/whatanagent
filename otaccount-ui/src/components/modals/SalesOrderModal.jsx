import { useState, useMemo, useEffect, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { collection, addDoc, doc, updateDoc } from "firebase/firestore";
import { db } from "../../firebase";
import SearchableSelect from "../SearchableSelect";
import StatusDetailModal from "./StatusDetailModal";
import { MAX_INVOICE_IMAGES, prepareInvoiceImage, uploadInvoiceImages, invoiceImageSrc } from "../../connectivity/invoiceImages";
import {
    FaFileInvoice, FaArrowLeft, FaDownload, FaSave, FaTimes, FaUser, FaMapMarkerAlt,
    FaPhone, FaCalendarAlt, FaCalendarCheck, FaTruck, FaStore, FaBoxOpen, FaPlus,
    FaTrash, FaMoneyBillWave, FaBarcode, FaClipboardCheck, FaCheck, FaPen,
    FaHourglassHalf, FaHashtag, FaInfoCircle, FaCamera, FaUpload,
} from "react-icons/fa";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

function NewCustomerModal({ initialName, onClose, onSave }) {
    const [form, setForm] = useState(() => ({
        name: initialName || "",
        address: "",
        phone: "",
        email: "",
    }));

    function handleSubmit(e) {
        e.preventDefault();
        const name = form.name.trim();
        if (!name) return;
        onSave({
            name,
            address: form.address.trim(),
            phone: form.phone.trim(),
            email: form.email.trim(),
        });
    }

    return (
        <div className="modal-overlay order-customer-overlay" onClick={onClose}>
            <form className="modal-content order-customer-modal" onClick={e => e.stopPropagation()} onSubmit={handleSubmit}>
                <div className="order-customer-head">
                    <div>
                        <h3>New customer</h3>
                        <p>Saved with this wish-list order · never changes stock</p>
                    </div>
                    <button type="button" className="order-icon-btn order-close" onClick={onClose} title="Close" aria-label="Close">
                        <FaTimes size={14} />
                    </button>
                </div>
                <div className="order-customer-fields">
                    <label className="order-field order-field-wide">
                        <span className="order-label"><FaUser size={9} /> Customer name</span>
                        <input
                            type="text"
                            value={form.name}
                            onChange={e => setForm({ ...form, name: e.target.value })}
                            placeholder="Customer full name"
                            autoFocus
                            required
                        />
                    </label>
                    <label className="order-field order-field-wide">
                        <span className="order-label"><FaMapMarkerAlt size={9} /> Address</span>
                        <input
                            type="text"
                            value={form.address}
                            onChange={e => setForm({ ...form, address: e.target.value })}
                            placeholder="Delivery address"
                        />
                    </label>
                    <label className="order-field">
                        <span className="order-label"><FaPhone size={9} /> Phone</span>
                        <input
                            type="tel"
                            value={form.phone}
                            onChange={e => setForm({ ...form, phone: e.target.value })}
                            placeholder="Contact number"
                        />
                    </label>
                    <label className="order-field">
                        <span className="order-label"><FaPhone size={9} /> Email</span>
                        <input
                            type="email"
                            value={form.email}
                            onChange={e => setForm({ ...form, email: e.target.value })}
                            placeholder="Email address"
                        />
                    </label>
                </div>
                <div className="order-customer-actions">
                    <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
                    <button type="submit" className="btn btn-success" disabled={!form.name.trim()}>
                        <FaCheck size={11} /> Use this customer
                    </button>
                </div>
            </form>
        </div>
    );
}

export default function SalesOrderModal({ isOpen, onClose, order }) {
    const { products, salesVouchers, salesOrders, appId, ownerId } = useData();
    const { currentUser } = useAuth();
    const { showMessageBox } = useMessageBox();

    const [customer, setCustomer] = useState({ name: "", address: "", phone: "", email: "" });
    const [dates, setDates] = useState({ placed: new Date().toISOString().split('T')[0], needed: "" });
    const [deliveryMode, setDeliveryMode] = useState("Pickup");

    // Items state
    const [items, setItems] = useState([{ productId: "", description: "", quantity: 1, unitPrice: 0, amount: 0, key: Date.now() }]);

    const [payment, setPayment] = useState({ method: "", shippingDate: "", tracking: "", arrivalDate: "" });
    const [notes, setNotes] = useState("");
    const [completedStatuses, setCompletedStatuses] = useState([]);
    const [loading, setLoading] = useState(false);
    const [statusDetails, setStatusDetails] = useState({});
    const [activeStatusModal, setActiveStatusModal] = useState(null);
    const [showReview, setShowReview] = useState(false);
    const [isUndoMode, setIsUndoMode] = useState(false);
    const [showCustomerForm, setShowCustomerForm] = useState(false);
    const [newCustomerName, setNewCustomerName] = useState("");

    // Attachments: originals on Drive (sales on demand orders folder), thumbnails
    // on the VPS. Saved images come back from the order document; new ones wait
    // in memory until Save, exactly like the purchase/sales voucher forms.
    const [savedImages, setSavedImages] = useState([]);
    const [newImages, setNewImages] = useState([]);
    const [preparingImages, setPreparingImages] = useState(false);
    const imageInputRef = useRef(null);
    const cameraInputRef = useRef(null);
    const totalImageCount = savedImages.length + newImages.length;

    // Known customers come from saved preorders first (they carry address and
    // phone), then from purchase/sales vouchers. A customer added once is
    // therefore reusable on every later order.
    const knownCustomers = useMemo(() => {
        const map = new Map();
        salesOrders.forEach(o => {
            const d = o.customerDetails || {};
            const name = d.name || o.customerId;
            if (!name) return;
            const existing = map.get(name) || {};
            map.set(name, {
                ...existing,
                ...d,
                name,
                address: d.address || existing.address || "",
                phone: d.phone || existing.phone || "",
                email: d.email || existing.email || "",
            });
        });
        salesVouchers.forEach(v => {
            const name = v.buyerName;
            if (name && !map.has(name)) map.set(name, { name });
        });
        return map;
    }, [salesOrders, salesVouchers]);

    const customerOptions = useMemo(() => {
        const names = new Set(knownCustomers.keys());
        if (customer.name) names.add(customer.name);
        return Array.from(names).map(name => ({ id: name, name }));
    }, [knownCustomers, customer.name]);

    useEffect(() => {
        if (order) {
            setCustomer(order.customerDetails || { name: "", address: "", phone: "", email: "" });
            setDates(order.dates || { placed: new Date().toISOString().split('T')[0], needed: "" });
            setDeliveryMode(order.deliveryMode || "Pickup");
            // Ensure items have keys
            setItems((order.items || []).map(i => ({ ...i, key: i.key || (Date.now() + Math.random()) })));
            setPayment(order.payment || { method: "", shippingDate: "", tracking: "", arrivalDate: "" });
            setNotes(order.notes || "");

            // Handle completed statuses (legacy migration)
            if (order.completedStatuses) {
                setCompletedStatuses(order.completedStatuses);
            } else if (order.statusPercent !== undefined) {
                const legacySteps = [
                    { val: 0, label: 'Packed' },
                    { val: 33, label: 'Shipped' },
                    { val: 66, label: 'Delivered' },
                    { val: 100, label: 'Cash Recvd' }
                ];
                setCompletedStatuses(legacySteps.filter(s => order.statusPercent >= s.val).map(s => s.label));
            } else {
                setCompletedStatuses([]);
            }

            setStatusDetails(order.statusDetails || {});
            setSavedImages(Array.isArray(order.images) ? order.images : []);
            setNewImages([]);
        } else {
            // Reset for new order
            setCustomer({ name: "", address: "", phone: "", email: "" });
            setDates({ placed: new Date().toISOString().split('T')[0], needed: "" });
            setDeliveryMode("Pickup");
            setPayment({ method: "", shippingDate: "", tracking: "", arrivalDate: "" });
            setNotes("");
            setCompletedStatuses([]);
            setStatusDetails({});
            setSavedImages([]);
            setNewImages([]);
        }
        setShowCustomerForm(false);
    }, [order, isOpen]);



    if (!isOpen) return null;

    function handleAddItem() {
        setItems([...items, { productId: "", description: "", quantity: 1, unitPrice: 0, amount: 0, key: Date.now() + Math.random() }]);
    }

    // ... (rest of functions)


    function handleRemoveItem(index) {
        const newItems = items.filter((_, i) => i !== index);
        setItems(newItems);
    }

    function handleCustomerSelect(name) {
        const known = knownCustomers.get(name);
        if (known) {
            setCustomer({
                name,
                address: known.address || "",
                phone: known.phone || "",
                email: known.email || "",
            });
        } else {
            setCustomer({ ...customer, name });
        }
    }

    function handleAddNewCustomer(term) {
        setNewCustomerName(String(term || "").trim());
        setShowCustomerForm(true);
    }

    function handleSaveNewCustomer(details) {
        setCustomer(details);
        setShowCustomerForm(false);
    }

    async function handleImagesPicked(event) {
        const input = event.target;
        // Snapshot the files before clearing the input. Clearing it empties a live
        // FileList on WebKit/Blink, which silently dropped every pick.
        const files = Array.from(input.files || []);
        input.value = "";
        if (!files.length) return;

        const room = MAX_INVOICE_IMAGES - totalImageCount;
        if (room <= 0) {
            showMessageBox("Image limit reached", `You can attach up to ${MAX_INVOICE_IMAGES} images per order.`);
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
                setNewImages((list) => [...list, ...prepared].slice(0, MAX_INVOICE_IMAGES - savedImages.length));
            }
        } finally {
            setPreparingImages(false);
        }

        const skipped = files.length - batch.length;
        if (failed.length || skipped > 0) {
            const notes = failed.slice();
            if (skipped > 0) notes.push(`${skipped} more file(s) ignored - ${MAX_INVOICE_IMAGES} images per order.`);
            showMessageBox(prepared.length ? "Some images were skipped" : "Image not attached", notes.join(" "));
        }
    }

    function removeSavedImage(index) {
        setSavedImages((list) => list.filter((_, i) => i !== index));
    }

    function removeNewImage(index) {
        setNewImages((list) => list.filter((_, i) => i !== index));
    }

    function handleItemChange(index, field, value) {
        const newItems = [...items];

        // Prevent delivered from exceeding quantity
        if (field === 'delivered') {
            const qty = Number(newItems[index].quantity) || 0;
            if (Number(value) > qty) {
                value = qty;
            }
        }

        newItems[index][field] = value;

        // Auto-populate description/price if product selected
        if (field === 'productId') {
            const product = products.find(p => p.id === value);
            if (product) {
                newItems[index].description = product.name;
                // Assuming product has a price? If not, user enters it. DataContext products usually have price?
                // Let's check DataContext/Products. usually just stock/name. I'll leave price 0 or editable.
                // If product has price, use it.
                if (product.price) newItems[index].unitPrice = product.price;
            }
        }

        // Recalculate amount
        if (field === 'quantity' || field === 'unitPrice' || field === 'productId') {
            newItems[index].amount = (Number(newItems[index].quantity) || 0) * (Number(newItems[index].unitPrice) || 0);

            // Also re-validate delivered if quantity changes
            if (Number(newItems[index].delivered || 0) > Number(newItems[index].quantity || 0)) {
                newItems[index].delivered = Number(newItems[index].quantity || 0); // Cap it
            }
        }

        setItems(newItems);
    }

    function handleStatusClick(step) {
        const isChecked = completedStatuses.includes(step.label);

        if (isChecked) {
            // Uncheck flow: Ask for cause
            setIsUndoMode(true);
            setActiveStatusModal(step.label);
        } else {
            // Check flow: Independent check
            setIsUndoMode(false);
            if (step.label === 'Cash Recvd') {
                setCompletedStatuses(prev => [...prev, 'Cash Recvd']);
                return;
            }
            setActiveStatusModal(step.label);
        }
    }

    function handleStatusSave(data) {
        if (isUndoMode) {
            // UNDO logic: Just remove this specific status
            setCompletedStatuses(prev => prev.filter(s => s !== activeStatusModal));

            // Save undo cause and clear the original status data
            setStatusDetails(prev => {
                const next = { ...prev };
                delete next[activeStatusModal];
                next[`${activeStatusModal}_Undo`] = data;
                return next;
            });
        } else {
            // NORMAL logic: Just add this specific status
            setCompletedStatuses(prev => [...new Set([...prev, activeStatusModal])]);
            setStatusDetails(prev => ({
                ...prev,
                [activeStatusModal]: data
            }));
        }

        setActiveStatusModal(null);
    }

    const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);

    async function handleSubmit(e) {
        e.preventDefault();
        if (!currentUser) return showMessageBox("Error", "Please log in.");
        if (!ownerId) return showMessageBox("Error", "Missing account data. Please refresh.");

        if (!customer.name) return showMessageBox("Input Error", "Customer Name is required.");
        if (items.length === 0) return showMessageBox("Input Error", "Please add at least one item.");

        setLoading(true);
        let savedOrderId = null;
        try {
            const orderData = {
                customerId: customer.name, // Using name as ID for simplicity if free text
                customerDetails: customer,
                dates,
                deliveryMode,
                items: items.map(i => ({
                    productId: i.productId,
                    description: i.description,
                    quantity: Number(i.quantity),
                    unitPrice: Number(i.unitPrice),
                    amount: Number(i.amount),
                    delivered: Number(i.delivered || 0)
                })),
                totalAmount,
                payment,
                notes,
                completedStatuses,
                statusDetails,
                date: order?.date || new Date().toISOString(),
                status: 'Open',
                isCompleted: order?.isCompleted || false
            };

            if (order && order.id) {
                // UPDATE existing order
                const orderRef = doc(db, `artifacts/${appId}/users/${ownerId}/salesOrders`, order.id);
                await updateDoc(orderRef, orderData);
            } else {
                // CREATE new order
                const created = await addDoc(collection(db, `artifacts/${appId}/users/${ownerId}/salesOrders`), orderData);
                savedOrderId = created.id;
            }
            if (order && order.id) savedOrderId = order.id;

            // Photos are filed under the order's short number: original on Drive's
            // "sales on demand orders" folder, thumbnail on the VPS. A failure here
            // never loses the order itself.
            let imageNote = "";
            const removedSavedImage = savedImages.length !== (Array.isArray(order?.images) ? order.images.length : 0);
            if (savedOrderId && (newImages.length || removedSavedImage)) {
                try {
                    const uploaded = newImages.length
                        ? await uploadInvoiceImages({
                            kind: 'sales-on-demand',
                            ref: `SO-${savedOrderId.substr(0, 6).toUpperCase()}`,
                            prepared: newImages,
                        })
                        : [];
                    await updateDoc(
                        doc(db, `artifacts/${appId}/users/${ownerId}/salesOrders`, savedOrderId),
                        { images: [...savedImages, ...uploaded] },
                    );
                    if (uploaded.length) imageNote = ` ${uploaded.length} image(s) attached.`;
                } catch (error) {
                    imageNote = ` Images could not be saved (${error.message}).`;
                }
            }

            showMessageBox("Success", `Sales Order ${order && order.id ? 'updated' : 'saved'} successfully!${imageNote}`);
            onClose();
        } catch (error) {
            console.error(error);
            showMessageBox("Error", "Failed to save order: " + error.message);
        } finally {
            setLoading(false);
        }
    }

    return (
        <div className="modal-overlay order-overlay" onClick={onClose}>
            <div className="modal-content order-modal" onClick={e => e.stopPropagation()}>
                <div className="order-top-bar">
                    <div className="order-heading">
                        {showReview && (
                            <button type="button" className="order-icon-btn" onClick={() => setShowReview(false)} title="Back to form" aria-label="Back to form">
                                <FaArrowLeft size={14} />
                            </button>
                        )}
                        <div className="order-heading-text">
                            <h2 className="order-title">
                                {showReview ? 'Royal Invoice Review' : 'Royal Order Form'}
                                {!showReview && <span className="doc-badge">SALES ORDER</span>}
                            </h2>
                            <p className="order-sub">
                                {showReview ? 'Preview before saving or downloading' : 'Preorder · customer wish list · does not change stock'}
                            </p>
                        </div>
                    </div>
                    <div className="order-top-actions">
                        {!showReview && (
                            <button type="button" className="order-icon-btn" onClick={() => setShowReview(true)} title="Invoice review & PDF" aria-label="Invoice review and PDF">
                                <FaFileInvoice size={15} />
                            </button>
                        )}
                        <button type="button" className="order-icon-btn order-close" onClick={onClose} title="Close" aria-label="Close">
                            <FaTimes size={15} />
                        </button>
                    </div>
                </div>

                <div className="order-body">
                    {showReview ? (
                        <InvoiceReview
                            customer={customer}
                            dates={dates}
                            items={items}
                            totalAmount={totalAmount}
                            payment={payment}
                            notes={notes}
                            onDownloadOnly={() => generatePDF(false)}
                            onSaveAndDownload={() => generatePDF(true)}
                        />
                    ) : (
                        <>
                        <form id="sales-order-form" onSubmit={handleSubmit} className="order-form">
                            <section className="order-card">
                                <div className="order-card-head"><FaUser size={12} /> Customer</div>
                                <div className="order-grid">
                                    <label className="order-field order-field-wide">
                                        <span className="order-label"><FaUser size={9} /> Customer name</span>
                                        <SearchableSelect
                                            options={customerOptions}
                                            value={customer.name}
                                            onChange={handleCustomerSelect}
                                            onAddNew={handleAddNewCustomer}
                                            placeholder="Select or search customer"
                                            addNewLabel="Add New Customer"
                                        />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaMapMarkerAlt size={9} /> Address</span>
                                        <input type="text" value={customer.address} onChange={e => setCustomer({ ...customer, address: e.target.value })} placeholder="Delivery address" />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaPhone size={9} /> Phone / email</span>
                                        <input type="text" value={customer.phone} onChange={e => setCustomer({ ...customer, phone: e.target.value })} placeholder="Contact number or email" />
                                    </label>
                                </div>
                            </section>

                            <section className="order-card">
                                <div className="order-card-head"><FaCalendarAlt size={12} /> Schedule</div>
                                <div className="order-grid">
                                    <label className="order-field">
                                        <span className="order-label"><FaCalendarAlt size={9} /> Date placed</span>
                                        <input type="date" value={dates.placed} onChange={e => setDates({ ...dates, placed: e.target.value })} />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaCalendarCheck size={9} /> Date needed</span>
                                        <input type="date" value={dates.needed} onChange={e => setDates({ ...dates, needed: e.target.value })} />
                                    </label>
                                </div>
                                <div className="order-delivery">
                                    <span className="order-label"><FaTruck size={9} /> Fulfilment</span>
                                    <div className="order-segment" role="group" aria-label="Pickup or delivery">
                                        <button type="button" className={deliveryMode === 'Pickup' ? 'on' : ''} aria-pressed={deliveryMode === 'Pickup'} onClick={() => setDeliveryMode('Pickup')}>
                                            <FaStore size={10} /> Pickup
                                        </button>
                                        <button type="button" className={deliveryMode === 'Delivery' ? 'on' : ''} aria-pressed={deliveryMode === 'Delivery'} onClick={() => setDeliveryMode('Delivery')}>
                                            <FaTruck size={10} /> Delivery
                                        </button>
                                    </div>
                                </div>
                            </section>

                            <section className="order-card order-items-card">
                                <div className="order-items-head">
                                    <div className="order-card-head"><FaBoxOpen size={12} /> Itemized products <span className="order-count">({items.length})</span></div>
                                    <span className="order-total-chip">Total {totalAmount.toFixed(2)}</span>
                                </div>
                                <div className="order-item-list">
                                    {items.map((item, idx) => {
                                        const delivered = Number(item.delivered) || 0;
                                        const quantity = Number(item.quantity) || 0;
                                        const remaining = quantity - delivered;
                                        return (
                                            <div className="order-item" key={item.key}>
                                                <div className="order-item-top">
                                                    <span className="order-item-no">{idx + 1}</span>
                                                    <div className="order-item-product">
                                                        <SearchableSelect
                                                            options={products}
                                                            value={item.productId}
                                                            onChange={(val) => handleItemChange(idx, 'productId', val)}
                                                            placeholder="Select item"
                                                        />
                                                    </div>
                                                    <button type="button" className="txn-remove-btn" onClick={() => handleRemoveItem(idx)} title="Remove item" aria-label="Remove item">
                                                        <FaTrash size={12} />
                                                    </button>
                                                </div>
                                                <div className="order-item-grid">
                                                    <label className="order-mini">
                                                        <span><FaHashtag size={8} /> Qty</span>
                                                        <input type="number" min="1" inputMode="numeric" value={item.quantity} onChange={e => handleItemChange(idx, 'quantity', e.target.value)} />
                                                    </label>
                                                    <label className="order-mini">
                                                        <span><FaTruck size={8} /> Delivered</span>
                                                        <input type="number" min="0" max={item.quantity} inputMode="numeric" value={item.delivered || 0} onChange={e => handleItemChange(idx, 'delivered', e.target.value)} style={{ borderColor: remaining === 0 ? '#28a745' : undefined }} />
                                                    </label>
                                                    <div className="order-mini order-remaining">
                                                        <span><FaHourglassHalf size={8} /> Remaining</span>
                                                        <strong style={{ color: remaining > 0 ? '#dc3545' : '#28a745' }}>{remaining}</strong>
                                                    </div>
                                                    <label className="order-mini">
                                                        <span><FaMoneyBillWave size={8} /> Unit price</span>
                                                        <input type="number" min="0" inputMode="decimal" value={item.unitPrice} onChange={e => handleItemChange(idx, 'unitPrice', e.target.value)} />
                                                    </label>
                                                    <div className="order-mini order-amount">
                                                        <span>Amount</span>
                                                        <strong>{Number(item.amount).toFixed(2)}</strong>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                <button type="button" className="btn btn-secondary txn-add-item-btn order-add-item" onClick={handleAddItem}>
                                    <FaPlus size={10} /> Add item
                                </button>
                            </section>

                            <section className="order-card">
                                <div className="order-card-head"><FaMoneyBillWave size={12} /> Payment & shipping</div>
                                <div className="order-grid">
                                    <label className="order-field">
                                        <span className="order-label"><FaMoneyBillWave size={9} /> Payment method</span>
                                        <input type="text" value={payment.method} onChange={e => setPayment({ ...payment, method: e.target.value })} placeholder="Cash, card, transfer…" />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaCalendarAlt size={9} /> Shipping date</span>
                                        <input type="date" value={payment.shippingDate} onChange={e => setPayment({ ...payment, shippingDate: e.target.value })} />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaBarcode size={9} /> Tracking</span>
                                        <input type="text" value={payment.tracking} onChange={e => setPayment({ ...payment, tracking: e.target.value })} placeholder="Courier tracking no." />
                                    </label>
                                    <label className="order-field">
                                        <span className="order-label"><FaCalendarCheck size={9} /> Arrival date</span>
                                        <input type="date" value={payment.arrivalDate} onChange={e => setPayment({ ...payment, arrivalDate: e.target.value })} />
                                    </label>
                                </div>
                            </section>

                            <section className="order-card">
                                <div className="order-card-head"><FaClipboardCheck size={12} /> Order status</div>
                                <div className="order-status-grid">
                                    {[
                                        { val: 0, label: 'Packed' },
                                        { val: 33, label: 'Shipped' },
                                        { val: 66, label: 'Delivered' },
                                        { val: 100, label: 'Cash Recvd' }
                                    ].map(step => {
                                        const on = completedStatuses.includes(step.label);
                                        return (
                                            <button
                                                key={step.label}
                                                type="button"
                                                className={`order-status ${on ? 'on' : ''}`}
                                                aria-pressed={on}
                                                onClick={() => handleStatusClick(step)}
                                            >
                                                <span className="order-status-dot">{on ? <FaCheck size={8} /> : null}</span>
                                                {step.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </section>

                            <section className="order-card">
                                <label className="order-field order-field-wide">
                                    <span className="order-label"><FaPen size={9} /> Notes</span>
                                    <textarea value={notes} onChange={e => setNotes(e.target.value)} rows="3" placeholder="Customer wish, reminder or delivery note…" />
                                </label>
                                <div className="order-note"><FaInfoCircle size={10} /> This is a preorder record; it does not deduct or change main stock.</div>
                            </section>

                            <section className="order-card">
                                <div className="order-images-head">
                                    <div className="order-card-head">
                                        <FaCamera size={12} /> Attachments <span className="order-count">({totalImageCount}/{MAX_INVOICE_IMAGES})</span>
                                    </div>
                                    <div className="order-images-actions">
                                        <button
                                            type="button"
                                            className="btn btn-secondary txn-add-item-btn"
                                            onClick={() => cameraInputRef.current?.click()}
                                            disabled={preparingImages || totalImageCount >= MAX_INVOICE_IMAGES}
                                            title="Take a photo with the camera"
                                        >
                                            <FaCamera size={11} /> Camera
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-secondary txn-add-item-btn"
                                            onClick={() => imageInputRef.current?.click()}
                                            disabled={preparingImages || totalImageCount >= MAX_INVOICE_IMAGES}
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
                                {preparingImages && (
                                    <div className="order-images-busy"><FaHourglassHalf size={10} /> Optimising images…</div>
                                )}
                                {totalImageCount > 0 && (
                                    <div className="order-thumbs">
                                        {savedImages.map((img, index) => (
                                            <div className="order-thumb" key={`saved-${img.id || index}`}>
                                                <img src={invoiceImageSrc(img)} alt={`Attachment ${index + 1}`} />
                                                <button type="button" onClick={() => removeSavedImage(index)} title="Remove image" aria-label="Remove image">
                                                    <FaTrash size={9} />
                                                </button>
                                            </div>
                                        ))}
                                        {newImages.map((img, index) => (
                                            <div className="order-thumb" key={`new-${img.name}-${index}`}>
                                                <img src={img.preview} alt={`Attachment ${savedImages.length + index + 1}`} />
                                                <button type="button" onClick={() => removeNewImage(index)} title="Remove image" aria-label="Remove image">
                                                    <FaTrash size={9} />
                                                </button>
                                                <span>{(img.size / 1024).toFixed(0)} KB</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                <div className="order-note"><FaInfoCircle size={10} /> Keep customer references, screenshots or payment slips with this wish-list record. Stored on Drive and the VPS only - never in stock.</div>
                            </section>
                        </form>
                        {showCustomerForm && (
                            <NewCustomerModal
                                initialName={newCustomerName}
                                onClose={() => setShowCustomerForm(false)}
                                onSave={handleSaveNewCustomer}
                            />
                        )}
                        <StatusDetailModal
                            isOpen={!!activeStatusModal}
                            onClose={() => setActiveStatusModal(null)}
                            title={activeStatusModal}
                            data={isUndoMode ? statusDetails[`${activeStatusModal}_Undo`] : statusDetails[activeStatusModal]}
                            onSave={handleStatusSave}
                            isUndo={isUndoMode}
                        />
                        </>
                    )}
                </div>

                {!showReview && (
                    <div className="order-footer">
                        <div className="order-footer-total">
                            <span>Order total</span>
                            <strong>{totalAmount.toFixed(2)}</strong>
                        </div>
                        <button type="submit" form="sales-order-form" className="btn btn-success order-save" disabled={loading}>
                            <FaSave size={14} /> {loading ? 'Saving…' : 'Save order'}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );

    async function generatePDF(shouldSave) {
        if (shouldSave) {
            await handleSubmit({ preventDefault: () => { } });
            downloadPDF();
        } else {
            downloadPDF();
        }
    }

    function downloadPDF() {
        const doc = new jsPDF();

        // Add Luxury Leather Border (Simulated with Deep Red/Brown)
        doc.setFillColor(60, 20, 20); // Deep Leather Red
        doc.rect(0, 0, 210, 297, "F");

        // Inner Parchment Paper
        doc.setFillColor(252, 250, 242);
        doc.rect(10, 10, 190, 277, "F");

        // Gold Inner Border
        doc.setDrawColor(212, 175, 55); // Gold
        doc.setLineWidth(1);
        doc.rect(12, 12, 186, 273);

        // Header
        doc.setTextColor(139, 94, 60);
        doc.setFont("serif", "bolditalic");
        doc.setFontSize(32);
        doc.text("Sales Order Invoice", 105, 35, { align: "center" });

        doc.setFont("serif", "normal");
        doc.setFontSize(16);
        doc.setTextColor(60, 60, 60);
        doc.text("BRANDLOVERSOFFICIAL", 105, 45, { align: "center" });

        // Details Section
        doc.setFontSize(11);
        doc.setFont("serif", "bold");
        doc.setTextColor(139, 94, 60);

        const detailsX1 = 20;
        const detailsX2 = 120;
        let detailsY = 70;

        doc.text("Invoice No.:", detailsX1, detailsY);
        doc.setFont("serif", "normal");
        doc.rect(detailsX1 + 25, detailsY - 5, 50, 7);
        doc.text(order?.id ? order.id.substr(0, 8).toUpperCase() : "DRAFT", detailsX1 + 27, detailsY);

        doc.setFont("serif", "bold");
        doc.text("Date:", detailsX2, detailsY);
        doc.setFont("serif", "normal");
        doc.rect(detailsX2 + 25, detailsY - 5, 45, 7);
        doc.text(dates.placed, detailsX2 + 27, detailsY);

        detailsY += 12;
        doc.setFont("serif", "bold");
        doc.text("Customer Name:", detailsX1, detailsY);
        doc.setFont("serif", "normal");
        doc.rect(detailsX1 + 35, detailsY - 5, 135, 7);
        doc.text(customer.name || "N/A", detailsX1 + 37, detailsY);

        detailsY += 12;
        doc.setFont("serif", "bold");
        doc.text("Contact:", detailsX1, detailsY);
        doc.setFont("serif", "normal");
        doc.rect(detailsX1 + 25, detailsY - 5, 145, 7);
        doc.text(`${customer.phone || ""} ${customer.email || ""}`.trim() || "N/A", detailsX1 + 27, detailsY);

        // Itemized Table
        autoTable(doc, {
            startY: detailsY + 15,
            head: [["Item Description", "Qty", "Unit Price", "Total"]],
            body: items.map((item) => [
                item.description || "N/A",
                item.quantity,
                Number(item.unitPrice).toFixed(2),
                Number(item.amount).toFixed(2)
            ]),
            theme: 'grid',
            headStyles: {
                fillColor: [139, 94, 60],
                textColor: [255, 255, 255],
                font: "serif",
                fontStyle: "bold",
                halign: "center"
            },
            bodyStyles: {
                font: "serif",
                textColor: [60, 60, 60]
            }
        });

        // Totals Section
        const finalY = doc.lastAutoTable.finalY + 15;
        const totalX = 140;

        doc.setFont("serif", "bold");
        doc.text("GRAND TOTAL:", totalX, finalY);
        doc.setFontSize(14);
        doc.text(totalAmount.toFixed(2), 190, finalY, { align: 'right' });

        // Signature
        doc.setFont("serif", "italic");
        doc.setFontSize(16);
        doc.setTextColor(40, 40, 40);
        doc.text("Signature", 150, 260);
        doc.setLineWidth(0.5);
        doc.line(130, 265, 190, 265);

        // Quote
        doc.setFontSize(11);
        doc.setTextColor(150, 150, 150);
        doc.text('"For the one who makes the mirror smile"', 14, 280);

        doc.save(`RoyalInvoice_${customer.name || "Draft"}.pdf`);
    }

    function InvoiceReview({ customer, dates, items, totalAmount, payment, notes, onDownloadOnly, onSaveAndDownload }) {
        return (
            <div className="royal-review" style={{ background: '#121212', borderRadius: '15px', padding: '40px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', perspective: '1000px', width: '100%' }}>
                <div className="royal-card" style={{
                    width: '100%',
                    maxWidth: '850px',
                    background: 'linear-gradient(145deg, #580a0a 0%, #2a0202 100%)', // Deep Leather Red
                    padding: '20px',
                    borderRadius: '12px',
                    boxShadow: '0 50px 100px -20px rgba(0, 0, 0, 0.7), inset 0 0 20px rgba(0,0,0,0.5)',
                    position: 'relative',
                    border: '1px solid #6a1414',
                    transform: 'rotateX(5deg)'
                }}>
                    {/* 3D Binder Corners - Gold Metallic Look */}
                    <div style={{ position: 'absolute', top: '-5px', left: '-5px', width: '70px', height: '70px', background: 'radial-gradient(circle at top left, #ffd700 0%, #b8860b 50%, #8b5e3c 100%)', clipPath: 'polygon(0 0, 100% 0, 0 100%)', borderRadius: '12px 0 0 0', zIndex: 10 }}></div>
                    <div style={{ position: 'absolute', top: '-5px', right: '-5px', width: '70px', height: '70px', background: 'radial-gradient(circle at top right, #ffd700 0%, #b8860b 50%, #8b5e3c 100%)', clipPath: 'polygon(0 0, 100% 0, 100% 100%)', borderRadius: '0 12px 0 0', zIndex: 10 }}></div>
                    <div style={{ position: 'absolute', bottom: '-5px', left: '-5px', width: '70px', height: '70px', background: 'radial-gradient(circle at bottom left, #ffd700 0%, #b8860b 50%, #8b5e3c 100%)', clipPath: 'polygon(0 100%, 0 0, 100% 100%)', borderRadius: '0 0 0 12px', zIndex: 10 }}></div>
                    <div style={{ position: 'absolute', bottom: '-5px', right: '-5px', width: '70px', height: '70px', background: 'radial-gradient(circle at bottom right, #ffd700 0%, #b8860b 50%, #8b5e3c 100%)', clipPath: 'polygon(100% 100%, 0 100%, 100% 0%)', borderRadius: '0 0 12px 0', zIndex: 10 }}></div>

                    {/* Inner Paper Section */}
                    <div className="royal-paper" style={{
                        background: '#fdfbf2',
                        borderRadius: '4px',
                        padding: '60px',
                        minHeight: '800px',
                        boxShadow: 'inset 0 0 30px rgba(139, 94, 60, 0.1)',
                        position: 'relative',
                        border: '3px solid #d4af37'
                    }}>
                        <div style={{ textAlign: 'center', marginBottom: '60px' }}>
                            <h1 className="royal-title" style={{
                                color: '#8b5e3c',
                                margin: 0,
                                fontSize: '4.5em',
                                fontFamily: '"Playfair Display", serif',
                                fontWeight: '700',
                                background: 'linear-gradient(to bottom, #cfac48 20%, #8b5e3c 80%)',
                                WebkitBackgroundClip: 'text',
                                WebkitTextFillColor: 'transparent',
                                fontStyle: 'italic'
                            }}>Sales Order Invoice</h1>
                            <h2 style={{ color: '#555', margin: '20px 0', fontSize: '1.2em', letterSpacing: '8px', textTransform: 'uppercase' }}>BrandloversOfficial</h2>
                            <div style={{ height: '2px', background: 'linear-gradient(to right, transparent, #d4af37, transparent)', width: '300px', margin: '20px auto' }}></div>
                        </div>

                        <div className="royal-meta" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0', marginBottom: '60px', border: '1px solid #d4af37', background: '#fff' }}>
                            <div style={{ padding: '20px', borderRight: '1px solid #d4af37' }}>
                                <h4 style={{ margin: '0 0 15px 0', fontSize: '0.8em', textTransform: 'uppercase', color: '#d4af37' }}>Customer Information</h4>
                                <div style={{ fontSize: '1.1em', fontWeight: '500', marginBottom: '8px' }}>{customer.name}</div>
                                <div style={{ fontSize: '0.9em', color: '#666' }}>{customer.address}</div>
                            </div>
                            <div style={{ padding: '20px', borderRight: '1px solid #d4af37' }}>
                                <h4 style={{ margin: '0 0 15px 0', fontSize: '0.8em', textTransform: 'uppercase', color: '#d4af37' }}>Order Details</h4>
                                <div style={{ marginBottom: '8px' }}><strong>Date:</strong> {dates.placed}</div>
                                <div><strong>Needed:</strong> {dates.needed || 'TBD'}</div>
                            </div>
                            <div style={{ padding: '20px' }}>
                                <h4 style={{ margin: '0 0 15px 0', fontSize: '0.8em', textTransform: 'uppercase', color: '#d4af37' }}>Payment Terms</h4>
                                <div>{payment.method || 'Not Specified'}</div>
                            </div>
                        </div>

                        <div className="royal-table-wrap">
                        <table className="royal-table" style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '60px' }}>
                            <thead>
                                <tr style={{ background: 'linear-gradient(to right, #e0c068, #d4af37)', color: '#4a3321' }}>
                                    <th style={{ padding: '20px', textAlign: 'left', border: '1px solid #d4af37' }}>Description</th>
                                    <th style={{ padding: '20px', textAlign: 'center', border: '1px solid #d4af37', width: '80px' }}>Qty</th>
                                    <th style={{ padding: '20px', textAlign: 'right', border: '1px solid #d4af37', width: '120px' }}>Price</th>
                                    <th style={{ padding: '20px', textAlign: 'right', border: '1px solid #d4af37', width: '120px' }}>Total</th>
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((item, idx) => (
                                    <tr key={idx} style={{ background: idx % 2 === 0 ? 'rgba(212, 175, 55, 0.05)' : 'white' }}>
                                        <td style={{ padding: '15px 20px', border: '1px solid #eee' }}>{item.description}</td>
                                        <td style={{ padding: '15px 20px', textAlign: 'center', border: '1px solid #eee' }}>{item.quantity}</td>
                                        <td style={{ padding: '15px 20px', textAlign: 'right', border: '1px solid #eee' }}>{Number(item.unitPrice).toFixed(2)}</td>
                                        <td style={{ padding: '15px 20px', textAlign: 'right', border: '1px solid #eee', fontWeight: 'bold' }}>{Number(item.amount).toFixed(2)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '-36px', marginBottom: '30px' }}>
                            <div style={{ minWidth: '240px', borderTop: '2px solid #d4af37', paddingTop: '10px', display: 'flex', justifyContent: 'space-between', gap: '18px', color: '#4a3321', fontWeight: 700 }}>
                                <span>Grand total</span>
                                <span>{Number(totalAmount || 0).toFixed(2)}</span>
                            </div>
                        </div>

                        {notes ? (
                            <div style={{ marginBottom: '20px', fontSize: '0.95em', color: '#555', whiteSpace: 'pre-wrap' }}>
                                <strong>Notes:</strong> {notes}
                            </div>
                        ) : null}

                        {(savedImages.length > 0 || newImages.length > 0) && (
                            <div className="royal-attachments">
                                <h4>Attachments</h4>
                                <div className="royal-attachments-row">
                                    {savedImages.map((img, index) => (
                                        <img key={`saved-${img.id || index}`} src={invoiceImageSrc(img)} alt={`Attachment ${index + 1}`} />
                                    ))}
                                    {newImages.map((img, index) => (
                                        <img key={`new-${img.name}-${index}`} src={img.preview} alt={`Attachment ${savedImages.length + index + 1}`} />
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: '60px' }}>
                            <div style={{ color: '#888', fontStyle: 'italic', fontSize: '1.2em', maxWidth: '350px' }}>
                                "For the one who makes the mirror smile"
                            </div>
                            <div style={{ textAlign: 'right' }}>
                                <div style={{ fontSize: '1.8em', color: '#222', fontStyle: 'italic', borderBottom: '2px solid #222', padding: '0 40px' }}>Signature</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="royal-actions">
                    <button onClick={onDownloadOnly} className="btn btn-secondary" style={{ padding: '15px 30px', borderRadius: '50px' }}><FaDownload /> Only Download</button>
                    <button onClick={onSaveAndDownload} className="btn btn-primary" style={{ padding: '15px 30px', borderRadius: '50px', background: 'linear-gradient(to right, #d4af37, #8b5e3c)', border: 'none' }}><FaSave /> Save & Download</button>
                </div>
            </div>
        );
    }
}
