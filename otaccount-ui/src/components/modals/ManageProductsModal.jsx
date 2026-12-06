import { useState, useMemo } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { doc, setDoc, addDoc, collection, updateDoc, deleteDoc, getDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote, createWebsiteProduct, deleteWebsiteProduct, createNote, deleteNote } from "../../connectivity/syncToWebsite";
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

    async function handleAddProduct(e) {
        e.preventDefault();
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");

        const name = newProductName.trim();
        if (!name) return showMessageBox("Input Error", "Product name cannot be empty.");

        if (products.some(p => p.name.toLowerCase() === name.toLowerCase())) {
            return showMessageBox("Duplicate Product", "A product with this name already exists.");
        }

        try {
            let productId;
            if (newProductId) {
                productId = newProductId.trim();
                const docRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, productId);
                const docSnap = await getDoc(docRef);
                if (docSnap.exists()) {
                    return showMessageBox("Duplicate ID", "Product with this ID already exists.");
                }
                await setDoc(docRef, { name, stock: 0 });
            } else {
                const created = await addDoc(collection(db, `artifacts/${appId}/users/${targetScope}/products`), { name, stock: 0 });
                productId = created.id;
            }
            setNewProductName("");
            setNewProductId("");

            // Mirror the new product on the website with zero opening stock. This never
            // throws: if the site is not connected or the user is not the owner, the
            // product still stays in OTACCOUNT and the message explains why.
            const link = await createWebsiteProduct({
                appId,
                scope: targetScope,
                productId,
                name,
            });

            showMessageBox("Success", `Product added successfully!${createNote(link)}`);

            if (autoCloseOnAdd) {
                onClose();
            }
        } catch (error) {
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
        const name = editName.trim();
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
                            <p>Create a catalogue item with zero opening stock.</p>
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
        );
    }

    return (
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
                                    <p>Create a catalogue item with zero opening stock.</p>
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
                                    const price = Number(product.price);
                                    return (
                                        <div className="mp-row" key={product.id}>
                                            <div className="mp-row-main">
                                                <div className="mp-row-title" title={product.name}>{product.name}</div>
                                                <div className="mp-row-meta">
                                                    <span className="mp-chip mp-chip-id">ID {product.id}</span>
                                                    <span className="mp-chip">Stock {Number(product.stock) || 0}</span>
                                                    {Number.isFinite(price) && (
                                                        <span className="mp-chip mp-chip-price">
                                                            AED {price.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    )}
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
    );
}
