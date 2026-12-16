// ============================================================================
// 🖼 PRODUCT IMAGES (browser side)
// ============================================================================
// Adding a product in OTACCOUNT is optional-image: an operator can attach one or
// more photos while creating it, or add/remove them later by editing the product.
// The browser does the resizing (the same helper used for voucher slips) so the
// push to the website stays small, and Shopify receives the same image data that
// is stored locally.
// ============================================================================

import { prepareInvoiceImage } from "./invoiceImages.js";
import { imageAttachmentFromValue, slugId } from "./inventorySync.js";

export const MAX_PRODUCT_IMAGES = 10;

/** Existing images on a local product, as a uniform [{ id?, src, alt? }] list. */
export function productImagesOf(product) {
    if (!product || typeof product !== "object") return [];
    const list = [];
    const push = (item) => {
        if (!item) return;
        if (typeof item === "string") {
            const src = item.trim();
            if (src) list.push({ src });
            return;
        }
        if (typeof item === "object") {
            const src = String(item.src || item.url || "").trim();
            if (!src) return;
            list.push({
                ...(item.id ? { id: String(item.id) } : {}),
                src,
                ...(item.alt ? { alt: String(item.alt) } : {}),
            });
        }
    };
    if (Array.isArray(product.images)) product.images.forEach(push);
    if (!list.length) push(product.image || product.websiteImage || "");
    return list;
}

/** The URL strings for a local product's images (first one is the main image). */
export function productImageSrcs(product) {
    return productImagesOf(product).map((image) => image.src);
}

/**
 * Compress picked files into upload-ready product images. Returns
 * [{ name, attachment, preview, filename, size }] in the order picked.
 */
export async function prepareProductImages(files, existingCount = 0) {
    const picked = Array.from(files || []);
    if (!picked.length) return [];
    if (existingCount + picked.length > MAX_PRODUCT_IMAGES) {
        throw new Error(`You can add up to ${MAX_PRODUCT_IMAGES} images per product.`);
    }
    const out = [];
    for (let index = 0; index < picked.length; index += 1) {
        const file = picked[index];
        if (!file || !/^image\//i.test(file.type || "")) {
            throw new Error("Only image files can be uploaded.");
        }
        const prepared = await prepareInvoiceImage(file);
        const base = slugId(String(prepared.name || "image").replace(/\.[a-z0-9]+$/i, ""), "image");
        out.push({
            name: prepared.name || "image.jpg",
            attachment: imageAttachmentFromValue(prepared.image),
            preview: prepared.image,
            filename: `${base}-${existingCount + index + 1}.jpg`,
            size: prepared.size || 0,
        });
    }
    return out;
}

/** Upload descriptor for one prepared image. */
export function preparedImagePayload(image, alt = "") {
    if (!image) return null;
    const attachment = imageAttachmentFromValue(image.attachment || image.preview || "");
    if (!attachment) return null;
    return {
        attachment,
        filename: image.filename || `${slugId(alt || "image", "image")}.jpg`,
        ...(alt ? { alt } : {}),
    };
}
