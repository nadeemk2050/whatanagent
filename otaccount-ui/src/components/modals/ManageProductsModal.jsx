import { useState, useMemo, useEffect, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { doc, setDoc, addDoc, collection, updateDoc, deleteDoc, getDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote, createWebsiteProduct, deleteWebsiteProduct, createNote, deleteNote } from "../../connectivity/syncToWebsite";
import { optimizeProductFields } from "../../connectivity/productOptimize";
import { normaliseProductName } from "../../utils/productName";
import { FaBoxOpen, FaPlus, FaSearch, FaTimes, FaEdit, FaTrash, FaArrowLeft, FaHashtag, FaCube, FaCloudUploadAlt } from "react-icons/fa";

export default function ManageProductsModal({ isOpen, onClose, isOverlay = false, autoCloseOnAdd = false }) {
    const { products, appId, dataScopeId, ownerId, purchaseInvoices, salesVouchers } = useData();
    const { currentUser } = useAuth();
    const { showMessageBox } = useMessageBox();

    const [newProductName, setNewProductName] = useState("");
    const [newProductId, setNewProductId] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [editingProduct, setEditingProduct] = useState(null);
    const [editName, setEditName] = useState("");
    const [editPrice, setEditPrice] = useState("");
    const [linkingId, setLinkingId] = useState(null);
    // `optimizing` drives the blocking progress panel shown while a new product's
    // fields are written and published. It is null whenever no add is running.
    const [optimizing, setOptimizing] = useState(null);
    const progressRef = useRef(null);

    // The progress bar animates towards 100% over roughly a minute, but it is only
    // completed by the real work resolving - never by the timer alone.
    const OPTIMIZE_TARGET_SECONDS = 60;
    const MIN_VISIBLE_MS = 1500;

    useEffect(() => () => {
        if (progressRef.current) clearInterval(progressRef.current);
    }, []);

    function startOptimizeProgress(name) {
        const startedAt = Date.now();
        setOptimizing({ pct: 4, step: "Preparing the product…", name });
        if (progressRef.current) clearInterval(progressRef.current);
        progressRef.current = setInterval(() => {
            const elapsed = (Date.now() - startedAt) / 1000;
            const pct = Math.min(92, 4 + (88 * elapsed) / OPTIMIZE_TARGET_SECONDS);
            setOptimizing((cur) => (cur ? { ...cur, pct } : cur));
        }, 400);
        return startedAt;
    }

    function setOptimizeStep(step) {
        setOptimizing((cur) => (cur ? { ...cur, step } : cur));
    }

    function finishOptimizeProgress() {
        if (progressRef.current) { clearInterval(progressRef.current); progressRef.current = null; }
        setOptimizing((cur) => (cur ? { ...cur, pct: 100, step: "Done — the product is on the website." } : cur));
    }

    const targetScope = dataScopeId || ownerId || currentUser?.uid;

    const filteredProducts = useMemo(() => {
        if (!isOpen) return [];
        const term = searchTerm.toLowerCase();
        return products.filter(p =>
            p.name.toLowerCase().includes(term) ||
            (p.id && p.id.toLowerCase().includes(term))
        ).sort((a, b) => a.name.localeCompare(b.name));
    }, [products, searchTerm, isOpen]);

    const totalStock = useMemo(() => {
        let stock = 0;
        for (const p of products) {
            stock += Number(p.stock) || 0;
        }
        return stock;
    }, [products]);

    if (!isOpen) return null;

    // Blocking panel shown while a product's fields are optimised and published.
    // It sits above both the compact dialog and the full-page sheet.
    const progressOverlay = optimizing ? (
        <div className="mp-optimize-overlay" role="dialog" aria-modal="true" aria-live="polite">
            <div className="mp-optimize-card">
                <div className="mp-optimize-spinner"><FaCloudUploadAlt size={26} /></div>
                <h3>Product is being optimized and added to the website</h3>
                <p className="mp-optimize-name">{optimizing.name}</p>
                <div
                    className="mp-progress"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(optimizing.pct)}
                    aria-label="Wait until product is optimized and added to the website"
                >
                    <div className="mp-progress-fill" style={{ width: `${Math.max(2, Math.round(optimizing.pct))}%` }} />
                </div>
                <div className="mp-progress-meta">
                    <span>{optimizing.step}</span>
                    <strong>{Math.round(optimizing.pct)}%</strong>
                </div>
                <p className="mp-optimize-hint">
                    Please wait until the product is optimized and added to the website. This can take up to a minute.
                </p>
            </div>
        </div>
    ) : null;

    async function handleAddProduct(e) {
        e.preventDefault();
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        if (optimizing) return; // an add is already running

        const name = normaliseProductName(newProductName.trim());
        if (!name) return showMessageBox("Input Error", "Product name cannot be empty.");

        if (products.some(p => p.name.toLowerCase() === name.toLowerCase())) {
            return showMessageBox("Duplicate Product", "A product with this name already exists.");
        }

        const productsPath = `artifacts/${appId}/users/${targetScope}/products`;
        let productId = newProductId.trim();
        if (productId) {
            const existing = await getDoc(doc(db, productsPath, productId));
            if (existing.exists()) {
                return showMessageBox("Duplicate ID", "Product with this ID already exists.");
            }
        }

        const startedAt = startOptimizeProgress(name);
        try {
            // 1. Fill in every shopper-facing field from the name the operator typed.
            setOptimizeStep("Cleaning the name, writing the description and tags…");
            const fields = await optimizeProductFields({ name });

            // 2. Save the finished record in OTACCOUNT.
            setOptimizeStep("Saving the optimised product in OTACCOUNT…");
            const record = {
                name: normaliseProductName(fields.name || name, fields.vendor || ""),
                stock: 0,
                description: fields.description || "",
                descriptionHtml: fields.descriptionHtml || "",
                tags: Array.isArray(fields.tags) ? fields.tags : [],
                sku: fields.sku || "",
                barcode: fields.barcode || "",
                productType: fields.productType || "",
                vendor: fields.vendor || "",
                seoTitle: fields.seoTitle || "",
                seoDescription: fields.seoDescription || "",
                handle: fields.handle || "",
                optimizedAt: new Date().toISOString(),
            };
            let finalId = productId;
            if (finalId) {
                await setDoc(doc(db, productsPath, finalId), record);
            } else {
                const created = await addDoc(collection(db, productsPath), record);
                finalId = created.id;
            }

            // 3. Publish the same finished record on the live website.
            setOptimizeStep("Adding the optimised product to the website…");
            const link = await createWebsiteProduct({
                appId,
                scope: targetScope,
                productId: finalId,
                name: record.name,
                sku: record.sku,
                barcode: record.barcode,
                descriptionHtml: record.descriptionHtml,
                vendor: record.vendor,
                productType: record.productType,
                tags: record.tags,
            });

            setNewProductName("");
            setNewProductId("");
            finishOptimizeProgress();
            // Let the bar visibly reach 100% and never flash past on a fast reply.
            await new Promise((resolve) => setTimeout(resolve, Math.max(600, MIN_VISIBLE_MS - (Date.now() - startedAt))));
            setOptimizing(null);

            showMessageBox("Success", `Product optimized and added successfully!${createNote(link)}`);
            if (autoCloseOnAdd) onClose();
        } catch (error) {
            if (progressRef.current) { clearInterval(progressRef.current); progressRef.current = null; }
            setOptimizing(null);
            showMessageBox("Error", "Failed to add product: " + error.message);
        }
    }

    function handleEditProduct(product) {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        setEditingProduct(product);
        setEditName(product.name || "");
        setEditPrice(product.price === undefined || product.price === null ? "" : String(product.price));
    }

    // A product that predates website sync (or whose sync was skipped) has no link yet.
    // This creates it once and then pushes its current quantity, on the operator's click.
    async function handleCreateOnWebsite(product) {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        setLinkingId(product.id);
        try {
            const link = await createWebsiteProduct({
                appId,
                scope: targetScope,
                productId: product.id,
                name: product.name,
                price: product.price ?? "",
                sku: product.sku || "",
                barcode: product.barcode || "",
            });
            if (!link.linked) {
                showMessageBox("Not Created", `"${product.name}" was not created on the website (${link.reason}).`);
                return;
            }
            const sync = await pushLocalProducts({
                appId,
                scope: targetScope,
                productIds: [product.id],
                fields: ["stock"],
            });
            showMessageBox("Created on Website", `"${product.name}" is now on the website.${syncNote(sync)}${link.note ? ` Note: ${link.note}.` : ""}`);
        } finally {
            setLinkingId(null);
        }
    }

    async function saveProductEdit() {
        if (!editingProduct) return;
        const name = normaliseProductName(editName.trim(), editingProduct.vendor || "");
        if (!name) return showMessageBox("Input Error", "Product name cannot be empty.");
        if (products.some(p => p.id !== editingProduct.id && p.name.toLowerCase() === name.toLowerCase())) {
            return showMessageBox("Duplicate Product", "A product with this name already exists.");
        }
        const rawPrice = editPrice.trim();
        const price = rawPrice === "" ? undefined : Number(rawPrice);
        if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
            return showMessageBox("Input Error", "Enter a valid non-negative price.");
        }
        try {
            const docRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, editingProduct.id);
            const patch = { name };
            if (price !== undefined) patch.price = price;
            await updateDoc(docRef, patch);
            const sync = await pushLocalProducts({
                appId,
                scope: targetScope,
                productIds: [editingProduct.id],
                fields: price !== undefined ? ["name", "price"] : ["name"],
            });
            setEditingProduct(null);
            showMessageBox("Success", `Product updated!${syncNote(sync)}`);
        } catch (error) {
            showMessageBox("Error", error.message);
        }
    }

    function handleDeleteProduct(product) {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        const productId = product.id;

        // Check for associated transactions
        const hasTransactions = purchaseInvoices.some(inv => inv.items.some(item => item.productId === productId)) ||
            salesVouchers.some(v => v.items.some(item => item.productId === productId));

        if (hasTransactions) {
            return showMessageBox("Deletion Blocked", "This product has associated transactions. Please remove them first.");
        }

        showMessageBox("Confirm Deletion", "Are you sure you want to delete this product?", 'confirm', async () => {
            // Remove the website copy first: if the store refuses, keep the local product so
            // the operator can retry instead of leaving an item orphaned on the site.
            const website = await deleteWebsiteProduct(product);
            if (website.status === "failed") {
                return showMessageBox(
                    "Delete Cancelled",
                    `The product was not deleted because the website could not remove it (${website.error}). Please try again.`,
                );
            }
            try {
                const docRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, productId);
                await deleteDoc(docRef);
                showMessageBox("Success", `Product deleted.${deleteNote(website)}`);
            } catch (err) {
                showMessageBox("Error", err.message);
            }
        }, null, true);
    }

    /* ── Compact "add product" dialog used when opened from a purchase/sales voucher ── */
    if (isOverlay) {
        return (
            <>
            <div className="modal-overlay" onClick={onClose} style={{ zIndex: 100001 }}>
                <div
                    className="modal-content mp-overlay-card"
                    onClick={e => e.stopPropagation()}
                    style={{ maxWidth: "460px", width: "100%", padding: "24px" }}
                >
                    <button className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
                    <div className="mp-card-head" style={{ marginBottom: "18px" }}>
                        <span className="mp-card-icon"><FaPlus /></span>
                        <div>
                            <h3>Add New Product</h3>
                            <p>Enter a name — the rest is optimized and published automatically.</p>
                        </div>
                    </div>
                    <form onSubmit={handleAddProduct}>
                        <label className="mp-field">
                            <span>Product ID <em>(optional)</em></span>
                            <input
                                type="text"
                                id="productIdInput"
                                placeholder="Auto-generated if left blank"
                                value={newProductId}
                                onChange={(e) => setNewProductId(e.target.value)}
                            />
                        </label>
                        <label className="mp-field">
                            <span>Product Name</span>
                            <input
                                type="text"
                                id="productNameInput"
                                placeholder="Enter product name"
                                required
                                value={newProductName}
                                onChange={(e) => setNewProductName(e.target.value)}
                            />
                        </label>
                        <button type="submit" className="mp-add-btn" style={{ width: "100%", marginTop: "4px" }}>
                            <FaPlus /> Add Product
                        </button>
                    </form>
                </div>
            </div>
            {progressOverlay}
            </>
        );
    }

    return (
        <>
        <div className="mp-fullpage" onClick={onClose}>
            <div className="mp-container" onClick={e => e.stopPropagation()}>
                {/* ── Full-bleed header ── */}
                <header className="mp-header">
                    <div className="mp-header-left">
                        <button
                            type="button"
                            className="mp-icon-btn"
                            onClick={onClose}
                            title="Back / Close"
                            aria-label="Back"
                        >
                            <FaArrowLeft size={16} />
                        </button>
                        <div className="mp-heading">
                            <div className="mp-heading-top">
                                <h2>
                                    <FaBoxOpen className="mp-heading-icon" /> Manage Products
                                </h2>
                                <span className="mp-badge">{products.length} total</span>
                            </div>
                            <p>Add products and edit or remove existing catalogue items.</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        className="mp-icon-btn mp-close"
                        onClick={onClose}
                        title="Close"
                        aria-label="Close"
                    >
                        <FaTimes size={16} />
                    </button>
                </header>

                {/* ── Body ── */}
                <div className="mp-body">
                    {/* Add form + stats */}
                    <aside className="mp-side">
                        <form className="mp-add-card" onSubmit={handleAddProduct}>
                            <div className="mp-card-head">
                                <span className="mp-card-icon"><FaPlus /></span>
                                <div>
                                    <h3>Add New Product</h3>
                                    <p>Enter a name — the rest is optimized and published automatically.</p>
                                </div>
                            </div>

                            <label className="mp-field">
                                <span><FaHashtag size={11} /> Product ID <em>(optional)</em></span>
                                <input
                                    type="text"
                                    id="productIdInput"
                                    placeholder="Auto-generated if left blank"
                                    value={newProductId}
                                    onChange={(e) => setNewProductId(e.target.value)}
                                />
                            </label>

                            <label className="mp-field">
                                <span>Product Name</span>
                                <input
                                    type="text"
                                    id="productNameInput"
                                    placeholder="Enter product name"
                                    required
                                    value={newProductName}
                                    onChange={(e) => setNewProductName(e.target.value)}
                                />
                            </label>

                            <button type="submit" className="mp-add-btn">
                                <FaPlus /> Add Product
                            </button>
                        </form>

                        <div className="mp-stats">
                            <div className="mp-stat">
                                <span className="mp-stat-icon"><FaBoxOpen /></span>
                                <div>
                                    <strong>{products.length.toLocaleString()}</strong>
                                    <span>Products</span>
                                </div>
                            </div>
                            <div className="mp-stat">
                                <span className="mp-stat-icon mp-stat-green"><FaCube /></span>
                                <div>
                                    <strong>{totalStock.toLocaleString()}</strong>
                                    <span>Total stock (pcs)</span>
                                </div>
                            </div>
                        </div>
                    </aside>

                    {/* Product list */}
                    <main className="mp-main">
                        <div className="mp-toolbar">
                            <div className="mp-search">
                                <FaSearch className="mp-search-icon" size={14} />
                                <input
                                    type="text"
                                    placeholder="Search products by name or ID..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                />
                                {searchTerm && (
                                    <button
                                        type="button"
                                        className="mp-search-clear"
                                        onClick={() => setSearchTerm("")}
                                        title="Clear search"
                                        aria-label="Clear search"
                                    >
                                        <FaTimes size={11} />
                                    </button>
                                )}
                            </div>
                            <span className="mp-shown">{filteredProducts.length.toLocaleString()} shown</span>
                        </div>

                        <div className="mp-list">
                            {filteredProducts.length === 0 ? (
                                <div className="mp-empty">
                                    <FaBoxOpen size={38} />
                                    <div className="mp-empty-title">
                                        {products.length === 0 ? "No products yet" : "No products match your search"}
                                    </div>
                                    <p>
                                        {products.length === 0
                                            ? "Use the form on the left to add your first product."
                                            : "Try a different name or product ID."}
                                    </p>
                                </div>
                            ) : (
                                filteredProducts.map(product => {
                                    return (
                                        <div className="mp-row" key={product.id}>
                                            <div className="mp-row-main">
                                                <div className="mp-row-title" title={product.name}>{product.name}</div>
                                                <div className="mp-row-meta">
                                                    <span className="mp-chip mp-chip-id">ID {product.id}</span>
                                                    <span className="mp-chip">Stock {Number(product.stock) || 0}</span>
                                                    {product.websiteProductId && (
                                                        <span className="mp-chip mp-chip-live">On website</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="mp-row-actions">
                                                {!product.websiteProductId && (
                                                    <button
                                                        type="button"
                                                        className="mp-action mp-action-link"
                                                        onClick={() => handleCreateOnWebsite(product)}
                                                        disabled={linkingId === product.id}
                                                        title="Create this product on the website"
                                                        aria-label={`Create ${product.name} on website`}
                                                    >
                                                        <FaCloudUploadAlt size={14} />
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className="mp-action mp-action-edit"
                                                    onClick={() => handleEditProduct(product)}
                                                    title="Edit product"
                                                    aria-label={`Edit ${product.name}`}
                                                >
                                                    <FaEdit size={13} />
                                                </button>
                                                <button
                                                    type="button"
                                                    className="mp-action mp-action-delete"
                                                    onClick={() => handleDeleteProduct(product)}
                                                    title="Delete product"
                                                    aria-label={`Delete ${product.name}`}
                                                >
                                                    <FaTrash size={12} />
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </main>
                </div>
            </div>

            {/* Edit dialog */}
            {editingProduct && (
                <div className="mp-edit-overlay" onClick={(e) => e.stopPropagation()}>
                    <div className="mp-edit-card" onClick={(e) => e.stopPropagation()}>
                        <div className="mp-edit-head">
                            <div className="mp-card-head">
                                <span className="mp-card-icon"><FaEdit /></span>
                                <div>
                                    <h3>Edit Product</h3>
                                    <p>Name and price are also written to the linked website product.</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="mp-icon-btn mp-close"
                                onClick={() => setEditingProduct(null)}
                                aria-label="Close"
                                title="Close"
                            >
                                <FaTimes size={14} />
                            </button>
                        </div>

                        <label className="mp-field">
                            <span>Name</span>
                            <input className="mp-input" value={editName} onChange={(e) => setEditName(e.target.value)} />
                        </label>

                        <label className="mp-field">
                            <span>Price (AED)</span>
                            <input
                                className="mp-input"
                                type="number"
                                min="0"
                                step="0.01"
                                value={editPrice}
                                onChange={(e) => setEditPrice(e.target.value)}
                                placeholder="Leave empty to keep current"
                            />
                        </label>

                        <div className="mp-edit-actions">
                            <button type="button" className="mp-btn-muted" onClick={() => setEditingProduct(null)}>
                                Cancel
                            </button>
                            <button type="button" className="mp-btn-primary" onClick={saveProductEdit}>
                                Save Changes
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
        {progressOverlay}
        </>
    );
}
