import { useState, useMemo, useEffect, useRef } from "react";
import { useData } from "../../context/DataContext";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { doc, addDoc, collection, updateDoc, deleteDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { pushLocalProducts, syncNote, createWebsiteProduct, deleteWebsiteProduct, createNote, deleteNote, syncWebsiteProductImages } from "../../connectivity/syncToWebsite";
import { logProductActivity } from "../../connectivity/productLog";
import { optimizeProductFields } from "../../connectivity/productOptimize";
import { MAX_PRODUCT_IMAGES, prepareProductImages, productImagesOf, preparedImagePayload } from "../../connectivity/productImages";
import { findProductNameMatches } from "../../connectivity/productDuplicates";
import { findDuplicatePairs } from "../../connectivity/inventorySync";
import { matchesSearch } from "../../utils/searchMatch";
import { FaBoxOpen, FaPlus, FaSearch, FaTimes, FaEdit, FaTrash, FaArrowLeft, FaCube, FaCloudUploadAlt, FaImage, FaCopy, FaBan, FaCheckSquare } from "react-icons/fa";

/** Optional multi-image picker shared by the add forms and the edit dialog. */
function ProductImagesField({ images, onPick, onRemove, disabled = false, busy = false }) {
    return (
        <div className="mp-images">
            <div className="mp-images-head">
                <span>Product Images <em>optional</em></span>
                <label className={`mp-image-add${disabled ? " is-disabled" : ""}`}>
                    <FaImage size={12} /> {busy ? "Preparing…" : (images.length ? "Add more" : "Add images")}
                    <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={onPick}
                        disabled={disabled || busy}
                        style={{ display: "none" }}
                    />
                </label>
            </div>
            {images.length > 0 && (
                <div className="mp-image-grid">
                    {images.map((image, index) => (
                        <div className="mp-image-tile" key={image.key || `${image.filename || "image"}-${index}`}>
                            <img src={image.preview} alt={image.name || "Product image"} />
                            <button
                                type="button"
                                className="mp-image-remove"
                                onClick={() => onRemove(index)}
                                title="Remove image"
                                aria-label="Remove image"
                            >
                                <FaTimes size={10} />
                            </button>
                        </div>
                    ))}
                </div>
            )}
            <p className="mp-image-hint">
                {images.length > 0
                    ? `${images.length} image${images.length === 1 ? "" : "s"} will be uploaded to the website instantly.`
                    : "Not required — add one or more photos now, or later by editing the product."}
            </p>
        </div>
    );
}

function similarNameMessage(name, matches, action = "add") {
    const listed = matches.slice(0, 3).map((match) => `"${match.product.name}"`).join(", ");
    const more = matches.length > 3 ? ` and ${matches.length - 3} more` : "";
    const verb = action === "edit" ? "save" : "add";
    return `A product with a similar name already exists: ${listed}${more}. Do you still want to ${verb} "${name}"?`;
}

export default function ManageProductsModal({ isOpen, onClose, isOverlay = false, autoCloseOnAdd = false }) {
    const { products, appId, dataScopeId, ownerId, purchaseInvoices, salesVouchers } = useData();
    const { currentUser, userProfile } = useAuth();
    const { showMessageBox } = useMessageBox();

    const [newProductName, setNewProductName] = useState("");
    const [searchTerm, setSearchTerm] = useState("");
    const [showNotOnWebsite, setShowNotOnWebsite] = useState(false);
    const [showDuplicates, setShowDuplicates] = useState(false);
    const [showZeroStock, setShowZeroStock] = useState(false);
    const [editingProduct, setEditingProduct] = useState(null);
    const [editName, setEditName] = useState("");
    const [editPrice, setEditPrice] = useState("");
    const [linkingId, setLinkingId] = useState(null);
    // Optional product images: picked at create time and editable afterwards.
    const [newImages, setNewImages] = useState([]);
    const [editImages, setEditImages] = useState([]);
    const [editRemovedImages, setEditRemovedImages] = useState([]);
    const [editNewImages, setEditNewImages] = useState([]);
    const [imageBusy, setImageBusy] = useState(false);
    // Bulk edit mode: dynamic checkboxes + multi-product update dialog.
    const [bulkMode, setBulkMode] = useState(false);
    const [bulkSelectedIds, setBulkSelectedIds] = useState(() => new Set());
    const [bulkModalOpen, setBulkModalOpen] = useState(false);
    const [bulkName, setBulkName] = useState("");
    const [bulkFind, setBulkFind] = useState("");
    const [bulkReplace, setBulkReplace] = useState("");
    const [bulkStatus, setBulkStatus] = useState("");
    const [bulkPrice, setBulkPrice] = useState("");
    const [bulkImages, setBulkImages] = useState([]);
    const [bulkProgress, setBulkProgress] = useState(null);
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

    async function pickImages(files, existingCount, onPrepared) {
        const picked = Array.from(files || []);
        if (!picked.length) return;
        if (existingCount + picked.length > MAX_PRODUCT_IMAGES) {
            return showMessageBox("Too Many Images", `You can add up to ${MAX_PRODUCT_IMAGES} images per product.`);
        }
        setImageBusy(true);
        try {
            const prepared = await prepareProductImages(picked, existingCount);
            onPrepared(prepared);
        } catch (error) {
            showMessageBox("Image Error", error.message || "The image could not be prepared.");
        } finally {
            setImageBusy(false);
        }
    }

    function handleNewImagePick(event) {
        const files = event.target.files;
        event.target.value = "";
        pickImages(files, newImages.length, (prepared) => setNewImages((cur) => [...cur, ...prepared]));
    }

    function removeNewImage(index) {
        setNewImages((cur) => cur.filter((_, i) => i !== index));
    }

    function handleEditImagePick(event) {
        const files = event.target.files;
        event.target.value = "";
        pickImages(files, editImages.length + editNewImages.length,
            (prepared) => setEditNewImages((cur) => [...cur, ...prepared]));
    }

    function removeEditImage(index) {
        if (index < editImages.length) {
            const target = editImages[index];
            if (!target) return;
            setEditImages((cur) => cur.filter((_, i) => i !== index));
            setEditRemovedImages((list) => [...list, target]);
            return;
        }
        const newIndex = index - editImages.length;
        setEditNewImages((cur) => cur.filter((_, i) => i !== newIndex));
    }

    function finishOptimizeProgress() {
        if (progressRef.current) { clearInterval(progressRef.current); progressRef.current = null; }
        setOptimizing((cur) => (cur ? { ...cur, pct: 100, step: "Done — the product is on the website." } : cur));
    }

    const targetScope = dataScopeId || ownerId || currentUser?.uid;
    const actorName = (userProfile?.name && userProfile.name.trim() !== "")
        ? userProfile.name
        : (currentUser?.displayName || currentUser?.email || "Unknown");

    const duplicateMatches = useMemo(() => {
        const map = new Map();
        if (!isOpen) return map;
        const add = (id, name) => {
            if (!id || !name) return;
            const list = map.get(id) || [];
            if (!list.includes(name)) list.push(name);
            map.set(id, list);
        };
        for (const pair of findDuplicatePairs(products || [])) {
            if (!pair.itemA || !pair.itemB) continue;
            add(pair.itemA.id, pair.itemB.name);
            add(pair.itemB.id, pair.itemA.name);
        }
        return map;
    }, [products, isOpen]);

    const notOnWebsiteCount = useMemo(
        () => (products || []).filter(p => !p.websiteProductId).length,
        [products]
    );

    const zeroStockCount = useMemo(
        () => (products || []).filter(p => (Number(p.stock) || 0) <= 0).length,
        [products]
    );

    const filteredProducts = useMemo(() => {
        if (!isOpen) return [];
        return products.filter(p => {
            if (showNotOnWebsite && p.websiteProductId) return false;
            if (showDuplicates && !duplicateMatches.has(p.id)) return false;
            if (showZeroStock && (Number(p.stock) || 0) > 0) return false;
            return matchesSearch(searchTerm, [
                p.name,
                p.id,
                p.sku,
                p.barcode,
                p.tags,
                p.vendor,
                p.productType,
            ]);
        }).sort((a, b) => a.name.localeCompare(b.name));
    }, [products, searchTerm, isOpen, showNotOnWebsite, showDuplicates, showZeroStock, duplicateMatches]);

    const totalStock = useMemo(() => {
        let stock = 0;
        for (const p of products) {
            stock += Number(p.stock) || 0;
        }
        return stock;
    }, [products]);

    const bulkSelectedProducts = useMemo(() => {
        if (!bulkSelectedIds.size) return [];
        return (products || []).filter((p) => bulkSelectedIds.has(p.id));
    }, [products, bulkSelectedIds]);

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

        const name = newProductName.trim();
        if (!name) return showMessageBox("Input Error", "Product name cannot be empty.");

        const matches = findProductNameMatches(name, products);
        const exact = matches.find((match) => match.kind === "exact");
        if (exact) {
            return showMessageBox("Duplicate Product", `A product named "${exact.product.name}" already exists.`);
        }
        if (matches.length) {
            return showMessageBox(
                "Similar Product Found",
                similarNameMessage(name, matches, "add"),
                "confirm",
                () => { runAddProduct(name); },
            );
        }
        return runAddProduct(name);
    }

    async function runAddProduct(name) {
        const productsPath = `artifacts/${appId}/users/${targetScope}/products`;

        const startedAt = startOptimizeProgress(name);
        try {
            // 1. Fill in every shopper-facing field from the name the operator typed.
            setOptimizeStep("Cleaning the name, writing the description and tags…");
            const fields = await optimizeProductFields({ name });

            // 2. Save the finished record in OTACCOUNT.
            setOptimizeStep("Saving the optimised product in OTACCOUNT…");
            const record = {
                name,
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
                ...(newImages.length ? {
                    image: newImages[0].preview,
                    images: newImages.map((image) => image.preview),
                } : {}),
                optimizedAt: new Date().toISOString(),
            };
            const finalId = (await addDoc(collection(db, productsPath), record)).id;
            await logProductActivity({
                appId, scope: targetScope, action: "created",
                productId: finalId, productName: record.name, stock: 0, by: actorName,
            });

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
                stock: record.stock,
                images: newImages.map((image) => preparedImagePayload(image, record.name)).filter(Boolean),
            });

            setNewProductName("");
            setNewImages([]);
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

    // Editing or deleting a catalogue item is guarded by a shared password so a
    // shared login cannot silently rewrite or remove products. This is a UI gate
    // only — Firestore rules remain the real authority over writes.
    const PRODUCT_ACTION_PASSWORD = "abcd";

    function confirmProductPassword(action) {
        const entered = window.prompt(`Enter the password to ${action} this product:`);
        if (entered === null) return false;
        if (entered.trim() === PRODUCT_ACTION_PASSWORD) return true;
        showMessageBox("Wrong Password", "The password you entered is incorrect.");
        return false;
    }

    function handleEditProduct(product) {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        if (!confirmProductPassword("edit")) return;
        setEditingProduct(product);
        setEditName(product.name || "");
        setEditPrice(product.price === undefined || product.price === null ? "" : String(product.price));
        setEditImages(productImagesOf(product));
        setEditRemovedImages([]);
        setEditNewImages([]);
    }

    function closeEditDialog() {
        setEditingProduct(null);
        setEditImages([]);
        setEditRemovedImages([]);
        setEditNewImages([]);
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
                descriptionHtml: product.descriptionHtml || "",
                vendor: product.vendor || "",
                productType: product.productType || "",
                tags: Array.isArray(product.tags) ? product.tags : (product.tags || ""),
                stock: product.stock,
                images: productImagesOf(product),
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
        const rawPrice = editPrice.trim();
        const price = rawPrice === "" ? undefined : Number(rawPrice);
        if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
            return showMessageBox("Input Error", "Enter a valid non-negative price.");
        }
        const matches = findProductNameMatches(name, products, { excludeId: editingProduct.id });
        const exact = matches.find((match) => match.kind === "exact");
        if (exact) {
            return showMessageBox("Duplicate Product", `A product named "${exact.product.name}" already exists.`);
        }
        if (matches.length) {
            return showMessageBox(
                "Similar Product Found",
                similarNameMessage(name, matches, "edit"),
                "confirm",
                () => { applyProductEdit(name, price); },
            );
        }
        return applyProductEdit(name, price);
    }

    async function applyProductEdit(name, price) {
        setImageBusy(true);
        try {
            const newPayloads = editNewImages
                .map((image) => preparedImagePayload(image, name))
                .filter(Boolean);
            const hasImageChanges = newPayloads.length > 0 || editRemovedImages.length > 0;
            let websiteImages = null;
            let imageNote = "";
            if (editingProduct.websiteProductId && hasImageChanges) {
                const outcome = await syncWebsiteProductImages(editingProduct, {
                    add: newPayloads,
                    remove: editRemovedImages,
                });
                if (outcome.skipped) {
                    imageNote = outcome.reason ? ` Images not updated on the website: ${outcome.reason}.` : "";
                } else {
                    if (outcome.failed.length) {
                        imageNote = ` ${outcome.failed.length} image(s) could not be updated on the website (${outcome.failed[0].error}).`;
                    }
                    if (outcome.read) websiteImages = outcome.images;
                }
            }

            // Keep the matching list locally: the website's own list when it answered,
            // otherwise the kept local images plus the previews of the new ones.
            const finalImages = websiteImages
                ? websiteImages.map((image) => image.src).filter(Boolean)
                : [
                    ...editImages.map((image) => image.src),
                    ...editNewImages.map((image) => image.preview),
                ];

            const docRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, editingProduct.id);
            const patch = { name, image: finalImages[0] || "", images: finalImages };
            if (price !== undefined) patch.price = price;
            await updateDoc(docRef, patch);
            await logProductActivity({
                appId, scope: targetScope, action: "updated",
                productId: editingProduct.id, productName: name, stock: editingProduct.stock,
                fields: [
                    ...(price !== undefined ? ["name", "price"] : ["name"]),
                    ...(hasImageChanges ? ["images"] : []),
                ], by: actorName,
            });
            const sync = await pushLocalProducts({
                appId,
                scope: targetScope,
                productIds: [editingProduct.id],
                fields: price !== undefined ? ["name", "price"] : ["name"],
            });
            closeEditDialog();
            showMessageBox("Success", `Product updated!${syncNote(sync)}${imageNote}`);
        } catch (error) {
            showMessageBox("Error", error.message);
        } finally {
            setImageBusy(false);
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
                await logProductActivity({
                    appId, scope: targetScope, action: "deleted",
                    productId, productName: product.name, stock: product.stock, by: actorName,
                });
                showMessageBox("Success", `Product deleted.${deleteNote(website)}`);
            } catch (err) {
                showMessageBox("Error", err.message);
            }
        }, null, true, "abcd");
    }

    function toggleBulkMode() {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        setBulkMode((prev) => {
            if (prev) {
                setBulkSelectedIds(new Set());
                setBulkModalOpen(false);
                setBulkImages([]);
            }
            return !prev;
        });
    }

    function toggleBulkSelect(productId) {
        setBulkSelectedIds((prev) => {
            const next = new Set(prev);
            if (next.has(productId)) next.delete(productId);
            else next.add(productId);
            return next;
        });
    }

    function selectAllFilteredBulk() {
        setBulkSelectedIds((prev) => {
            const next = new Set(prev);
            for (const p of filteredProducts) next.add(p.id);
            return next;
        });
    }

    function clearBulkSelection() {
        setBulkSelectedIds(new Set());
    }

    function openBulkEditModal() {
        if (!currentUser) return showMessageBox("Authentication Required", "Please log in.");
        if (bulkSelectedProducts.length === 0) {
            return showMessageBox("No Products Selected", "Select one or more products using the checkboxes first.");
        }
        const single = bulkSelectedProducts.length === 1 ? bulkSelectedProducts[0] : null;
        setBulkName(single ? (single.name || "") : "");
        setBulkFind("");
        setBulkReplace("");
        setBulkStatus(single ? (single.status || "") : "");
        setBulkPrice(single && single.price !== undefined && single.price !== null ? String(single.price) : "");
        setBulkImages([]);
        setBulkProgress(null);
        setBulkModalOpen(true);
    }

    function closeBulkEditModal() {
        if (bulkProgress) return;
        setBulkModalOpen(false);
        setBulkImages([]);
    }

    function handleBulkImagePick(event) {
        const files = event.target.files;
        event.target.value = "";
        pickImages(files, bulkImages.length, (prepared) => setBulkImages((cur) => [...cur, ...prepared]));
    }

    function removeBulkImage(index) {
        setBulkImages((cur) => cur.filter((_, i) => i !== index));
    }

    async function applyBulkEdit() {
        if (!bulkSelectedProducts.length) return;
        const isSingle = bulkSelectedProducts.length === 1;
        const trimmedName = bulkName.trim();
        const findText = bulkFind;
        const replaceText = bulkReplace;
        const rawPrice = bulkPrice.trim();
        const parsedPrice = rawPrice === "" ? undefined : Number(rawPrice);
        if (parsedPrice !== undefined && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
            return showMessageBox("Input Error", "Enter a valid non-negative price.");
        }
        const nextStatus = bulkStatus === "active" || bulkStatus === "draft" || bulkStatus === "archived" ? bulkStatus : undefined;
        const hasNameChange = isSingle
            ? (trimmedName !== "" && trimmedName !== (bulkSelectedProducts[0].name || ""))
            : (findText.length > 0);
        const hasImages = bulkImages.length > 0;
        if (!hasNameChange && nextStatus === undefined && parsedPrice === undefined && !hasImages) {
            return showMessageBox("Nothing to Update", "Change at least one field (name, status, price, or add images) before applying.");
        }
        if (isSingle && !trimmedName) {
            return showMessageBox("Input Error", "Product name cannot be empty.");
        }

        const total = bulkSelectedProducts.length;
        let updated = 0;
        let failed = 0;
        const errors = [];
        setImageBusy(true);
        setBulkProgress({ current: 0, total, label: "Starting bulk update…" });

        try {
            for (let i = 0; i < total; i++) {
                const product = bulkSelectedProducts[i];
                setBulkProgress({ current: i + 1, total, label: `Updating ${product.name}…` });
                try {
                    const patch = {};
                    const syncFields = [];
                    let finalName = product.name || "";

                    if (isSingle && hasNameChange) {
                        finalName = trimmedName;
                        patch.name = finalName;
                        syncFields.push("name");
                    } else if (!isSingle && findText.length > 0 && finalName.includes(findText)) {
                        const replaced = finalName.split(findText).join(replaceText).trim();
                        if (replaced && replaced !== finalName) {
                            finalName = replaced;
                            patch.name = finalName;
                            syncFields.push("name");
                        }
                    }

                    if (nextStatus !== undefined) {
                        patch.status = nextStatus;
                        syncFields.push("status");
                    }
                    if (parsedPrice !== undefined) {
                        patch.price = parsedPrice;
                        syncFields.push("price");
                    }

                    if (hasImages) {
                        const existing = productImagesOf(product);
                        const room = Math.max(0, MAX_PRODUCT_IMAGES - existing.length);
                        const toAdd = bulkImages.slice(0, room);
                        if (toAdd.length > 0) {
                            const payloads = toAdd.map((img) => preparedImagePayload(img, finalName)).filter(Boolean);
                            let websiteImages = null;
                            if (product.websiteProductId && payloads.length > 0) {
                                const outcome = await syncWebsiteProductImages(product, { add: payloads, remove: [] });
                                if (!outcome.skipped && outcome.read) {
                                    websiteImages = outcome.images;
                                }
                            }
                            const finalImages = websiteImages
                                ? websiteImages.map((img) => img.src).filter(Boolean)
                                : [
                                    ...existing.map((img) => img.src),
                                    ...toAdd.map((img) => img.preview),
                                ];
                            patch.image = finalImages[0] || "";
                            patch.images = finalImages;
                        }
                    }

                    if (Object.keys(patch).length > 0) {
                        const docRef = doc(db, `artifacts/${appId}/users/${targetScope}/products`, product.id);
                        await updateDoc(docRef, patch);
                        const logFields = [...syncFields, ...(patch.images ? ["images"] : [])];
                        await logProductActivity({
                            appId,
                            scope: targetScope,
                            action: "updated",
                            productId: product.id,
                            productName: finalName,
                            stock: product.stock,
                            fields: logFields,
                            by: actorName,
                        });
                        if (syncFields.length > 0) {
                            await pushLocalProducts({
                                appId,
                                scope: targetScope,
                                productIds: [product.id],
                                fields: syncFields,
                            });
                        }
                    }
                    updated++;
                } catch (err) {
                    failed++;
                    errors.push(`${product.name}: ${err.message}`);
                }
            }

            setBulkProgress(null);
            setBulkModalOpen(false);
            setBulkImages([]);
            setBulkSelectedIds(new Set());
            const summary = `Updated ${updated} of ${total} product${total === 1 ? "" : "s"}.${failed ? ` ${failed} failed (${errors[0]}).` : ""}`;
            showMessageBox(failed ? "Bulk Edit Finished with Errors" : "Bulk Edit Complete", summary);
        } finally {
            setBulkProgress(null);
            setImageBusy(false);
        }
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
                        <ProductImagesField
                            images={newImages}
                            onPick={handleNewImagePick}
                            onRemove={removeNewImage}
                            disabled={!!optimizing}
                            busy={imageBusy}
                        />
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

                            <ProductImagesField
                                images={newImages}
                                onPick={handleNewImagePick}
                                onRemove={removeNewImage}
                                disabled={!!optimizing}
                                busy={imageBusy}
                            />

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

                        <div className="mp-filter-row" role="group" aria-label="Product filters">
                            <button
                                type="button"
                                className={`mp-filter-btn${showNotOnWebsite ? " active" : ""}`}
                                aria-pressed={showNotOnWebsite}
                                onClick={() => setShowNotOnWebsite(v => !v)}
                                title="Show only products that are not yet uploaded to the website"
                            >
                                <FaCloudUploadAlt size={12} />
                                Show items not on website
                                <span className="mp-filter-count">{notOnWebsiteCount}</span>
                            </button>
                            <button
                                type="button"
                                className={`mp-filter-btn${showDuplicates ? " active" : ""}`}
                                aria-pressed={showDuplicates}
                                onClick={() => setShowDuplicates(v => !v)}
                                title="Show products that have a duplicate or near-duplicate name"
                            >
                                <FaCopy size={12} />
                                Show any duplicate products list
                                <span className="mp-filter-count">{duplicateMatches.size}</span>
                            </button>
                            <button
                                type="button"
                                className={`mp-filter-btn${showZeroStock ? " active" : ""}`}
                                aria-pressed={showZeroStock}
                                onClick={() => setShowZeroStock(v => !v)}
                                title="Show only products with zero stock"
                            >
                                <FaBan size={12} />
                                Show zero stock products only
                                <span className="mp-filter-count">{zeroStockCount}</span>
                            </button>
                            <button
                                type="button"
                                className={`mp-filter-btn mp-bulk-toggle${bulkMode ? " active" : ""}`}
                                aria-pressed={bulkMode}
                                onClick={toggleBulkMode}
                                title="Select one or more products to bulk edit name, status, price, or add images"
                            >
                                <FaCheckSquare size={12} />
                                {bulkMode ? "Exit Bulk Edit" : "Bulk Edit"}
                                {bulkMode && bulkSelectedIds.size > 0 && (
                                    <span className="mp-filter-count">{bulkSelectedIds.size}</span>
                                )}
                            </button>
                        </div>

                        {bulkMode && (
                            <div className="mp-bulk-bar" role="region" aria-label="Bulk edit controls">
                                <div className="mp-bulk-bar-left">
                                    <strong>{bulkSelectedIds.size}</strong> selected
                                    <button type="button" className="mp-bulk-link" onClick={selectAllFilteredBulk}>
                                        Select all shown ({filteredProducts.length})
                                    </button>
                                    {bulkSelectedIds.size > 0 && (
                                        <button type="button" className="mp-bulk-link" onClick={clearBulkSelection}>
                                            Clear
                                        </button>
                                    )}
                                </div>
                                <div className="mp-bulk-bar-right">
                                    <button
                                        type="button"
                                        className="mp-btn-primary mp-bulk-apply"
                                        onClick={openBulkEditModal}
                                        disabled={bulkSelectedIds.size === 0}
                                    >
                                        <FaEdit size={12} /> Edit Selected ({bulkSelectedIds.size})
                                    </button>
                                    <button type="button" className="mp-btn-muted mp-bulk-done" onClick={toggleBulkMode}>
                                        Done
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="mp-list">
                            {filteredProducts.length === 0 ? (
                                <div className="mp-empty">
                                    <FaBoxOpen size={38} />
                                    <div className="mp-empty-title">
                                        {products.length === 0
                                            ? "No products yet"
                                            : (searchTerm || showNotOnWebsite || showDuplicates || showZeroStock)
                                                ? "No products match your search or filters"
                                                : "No products found"}
                                    </div>
                                    <p>
                                        {products.length === 0
                                            ? "Use the form on the left to add your first product."
                                            : "Try a different name or product ID, or turn off a filter."}
                                    </p>
                                </div>
                            ) : (
                                filteredProducts.map(product => {
                                    const thumb = productImagesOf(product)[0]?.src || "";
                                    const duplicateOf = duplicateMatches.get(product.id) || [];
                                    const isSelected = bulkSelectedIds.has(product.id);
                                    const statusVal = String(product.status || "").toLowerCase();
                                    return (
                                        <div
                                            className={`mp-row${bulkMode ? " is-bulk" : ""}${isSelected ? " is-selected" : ""}`}
                                            key={product.id}
                                            onClick={bulkMode ? () => toggleBulkSelect(product.id) : undefined}
                                        >
                                            {bulkMode && (
                                                <label
                                                    className="mp-row-check"
                                                    onClick={(e) => e.stopPropagation()}
                                                    aria-label={`Select ${product.name}`}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={() => toggleBulkSelect(product.id)}
                                                    />
                                                </label>
                                            )}
                                            <div className="mp-row-thumb">
                                                {thumb ? <img src={thumb} alt="" loading="lazy" /> : <FaImage size={14} />}
                                            </div>
                                            <div className="mp-row-main">
                                                <div className="mp-row-title" title={product.name}>{product.name}</div>
                                                <div className="mp-row-meta">
                                                    <span className="mp-chip mp-chip-id">ID {product.id}</span>
                                                    <span className="mp-chip">Stock {Number(product.stock) || 0}</span>
                                                    {product.price !== undefined && product.price !== null && product.price !== "" && (
                                                        <span className="mp-chip">AED {Number(product.price).toFixed(2)}</span>
                                                    )}
                                                    {statusVal === "draft" && (
                                                        <span className="mp-chip mp-chip-draft">Draft</span>
                                                    )}
                                                    {statusVal === "archived" && (
                                                        <span className="mp-chip mp-chip-archived">Archived</span>
                                                    )}
                                                    {product.websiteProductId && (
                                                        <span className="mp-chip mp-chip-live">On website</span>
                                                    )}
                                                    {duplicateOf.length > 0 && (
                                                        <span
                                                            className="mp-chip mp-chip-duplicate"
                                                            title={`Also matches: ${duplicateOf.join(", ")}`}
                                                        >
                                                            Duplicate{duplicateOf.length > 1 ? ` ×${duplicateOf.length + 1}` : ""}
                                                        </span>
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
                                    <p>Name, price and images are also written to the linked website product.</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="mp-icon-btn mp-close"
                                onClick={closeEditDialog}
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

                        <ProductImagesField
                            images={[
                                ...editImages.map((image, index) => ({
                                    key: `existing-${index}`,
                                    preview: image.src,
                                    name: `Image ${index + 1}`,
                                })),
                                ...editNewImages.map((image, index) => ({
                                    key: `new-${index}`,
                                    preview: image.preview,
                                    name: image.name,
                                })),
                            ]}
                            onPick={handleEditImagePick}
                            onRemove={removeEditImage}
                            disabled={!!optimizing}
                            busy={imageBusy}
                        />

                        <div className="mp-edit-actions">
                            <button type="button" className="mp-btn-muted" onClick={closeEditDialog}>
                                Cancel
                            </button>
                            <button type="button" className="mp-btn-primary" onClick={saveProductEdit} disabled={imageBusy}>
                                {imageBusy ? "Saving…" : "Save Changes"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {/* Bulk Edit dialog */}
            {bulkModalOpen && (
                <div className="mp-edit-overlay" onClick={(e) => e.stopPropagation()}>
                    <div className="mp-edit-card mp-bulk-card" onClick={(e) => e.stopPropagation()}>
                        <div className="mp-edit-head">
                            <div className="mp-card-head">
                                <span className="mp-card-icon"><FaCheckSquare /></span>
                                <div>
                                    <h3>
                                        Bulk Edit ({bulkSelectedProducts.length} product{bulkSelectedProducts.length === 1 ? "" : "s"})
                                    </h3>
                                    <p>
                                        {bulkSelectedProducts.length === 1
                                            ? bulkSelectedProducts[0].name
                                            : "Leave any field blank to keep each product's current value. Changes sync to the website too."}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                className="mp-icon-btn mp-close"
                                onClick={closeBulkEditModal}
                                disabled={!!bulkProgress}
                                aria-label="Close"
                                title="Close"
                            >
                                <FaTimes size={14} />
                            </button>
                        </div>

                        {bulkSelectedProducts.length === 1 ? (
                            <label className="mp-field">
                                <span>Product Name</span>
                                <input
                                    className="mp-input"
                                    value={bulkName}
                                    onChange={(e) => setBulkName(e.target.value)}
                                    disabled={!!bulkProgress}
                                    placeholder="Product name"
                                />
                            </label>
                        ) : (
                            <div className="mp-bulk-grid2">
                                <label className="mp-field">
                                    <span>Find in Name <em>optional</em></span>
                                    <input
                                        className="mp-input"
                                        value={bulkFind}
                                        onChange={(e) => setBulkFind(e.target.value)}
                                        disabled={!!bulkProgress}
                                        placeholder="e.g. Old Brand"
                                    />
                                </label>
                                <label className="mp-field">
                                    <span>Replace with <em>optional</em></span>
                                    <input
                                        className="mp-input"
                                        value={bulkReplace}
                                        onChange={(e) => setBulkReplace(e.target.value)}
                                        disabled={!!bulkProgress}
                                        placeholder="e.g. New Brand"
                                    />
                                </label>
                            </div>
                        )}

                        <div className="mp-bulk-grid2">
                            <label className="mp-field">
                                <span>Status</span>
                                <select
                                    className="mp-input"
                                    value={bulkStatus}
                                    onChange={(e) => setBulkStatus(e.target.value)}
                                    disabled={!!bulkProgress}
                                >
                                    <option value="">Keep current</option>
                                    <option value="active">Active (Live on website)</option>
                                    <option value="draft">Draft (Hidden)</option>
                                    <option value="archived">Archived</option>
                                </select>
                            </label>

                            <label className="mp-field">
                                <span>Price (AED)</span>
                                <input
                                    className="mp-input"
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={bulkPrice}
                                    onChange={(e) => setBulkPrice(e.target.value)}
                                    disabled={!!bulkProgress}
                                    placeholder="Leave empty to keep current"
                                />
                            </label>
                        </div>

                        <ProductImagesField
                            images={bulkImages.map((image, index) => ({
                                key: `bulk-${index}`,
                                preview: image.preview,
                                name: image.name,
                            }))}
                            onPick={handleBulkImagePick}
                            onRemove={removeBulkImage}
                            disabled={!!bulkProgress}
                            busy={imageBusy}
                        />

                        {bulkProgress && (
                            <div className="mp-bulk-progress" role="status" aria-live="polite">
                                <div className="mp-progress">
                                    <div
                                        className="mp-progress-fill"
                                        style={{ width: `${Math.max(4, Math.round((bulkProgress.current / Math.max(1, bulkProgress.total)) * 100))}%` }}
                                    />
                                </div>
                                <div className="mp-progress-meta">
                                    <span>{bulkProgress.label}</span>
                                    <strong>{bulkProgress.current} / {bulkProgress.total}</strong>
                                </div>
                            </div>
                        )}

                        <div className="mp-edit-actions">
                            <button type="button" className="mp-btn-muted" onClick={closeBulkEditModal} disabled={!!bulkProgress}>
                                Cancel
                            </button>
                            <button type="button" className="mp-btn-primary" onClick={applyBulkEdit} disabled={imageBusy || !!bulkProgress}>
                                {bulkProgress
                                    ? `Updating ${bulkProgress.current}/${bulkProgress.total}…`
                                    : `Apply to ${bulkSelectedProducts.length} product${bulkSelectedProducts.length === 1 ? "" : "s"}`}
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
