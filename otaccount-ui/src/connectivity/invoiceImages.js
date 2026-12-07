// ============================================================================
// invoiceImages.js — slip photos for purchase / sales vouchers
// ============================================================================
// The browser does all the resizing: every slip is scaled to at most 1600 px and
// re-encoded as JPEG until it is under 100 KB, and a small thumbnail (360 px) is
// produced beside it. The server files the original on Google Drive and keeps the
// thumbnail on the VPS, returning paths the app can render with its session token.
// ============================================================================

export const MAX_INVOICE_IMAGES = 15;
const TARGET_BYTES = 100 * 1024;
const MAX_EDGE = 1600;
const THUMB_EDGE = 360;

function loadImageElement(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That file is not a readable image.")); };
        img.src = url;
    });
}

function draw(img, maxEdge) {
    const ratio = Math.min(1, maxEdge / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((img.naturalWidth || img.width) * ratio));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || img.height) * ratio));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
}

function encode(canvas, quality) {
    return canvas.toDataURL("image/jpeg", quality);
}

function bytesOf(dataUrl) {
    const base64 = String(dataUrl).split(",")[1] || "";
    return Math.round(base64.length * 0.75);
}

/** Compress one slip photo to <=100 KB and build its thumbnail. */
export async function prepareInvoiceImage(file) {
    if (!file || !/^image\//i.test(file.type || "")) {
        throw new Error("Only image files can be attached.");
    }
    const img = await loadImageElement(file);

    let canvas = draw(img, MAX_EDGE);
    let dataUrl = encode(canvas, 0.86);
    const qualities = [0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4];
    let q = 0;
    while (bytesOf(dataUrl) > TARGET_BYTES && q < qualities.length) {
        dataUrl = encode(canvas, qualities[q]);
        q += 1;
    }
    // Still too heavy: shrink the canvas and try again.
    let shrinkRounds = 0;
    while (bytesOf(dataUrl) > TARGET_BYTES && shrinkRounds < 3) {
        const smaller = document.createElement("canvas");
        smaller.width = Math.max(1, Math.round(canvas.width * 0.8));
        smaller.height = Math.max(1, Math.round(canvas.height * 0.8));
        const ctx = smaller.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, smaller.width, smaller.height);
        ctx.drawImage(canvas, 0, 0, smaller.width, smaller.height);
        canvas = smaller;
        dataUrl = encode(canvas, 0.62);
        shrinkRounds += 1;
    }

    const thumb = encode(draw(img, THUMB_EDGE), 0.7);
    return {
        name: file.name || "slip.jpg",
        image: dataUrl,
        thumb,
        preview: thumb,
        size: bytesOf(dataUrl),
        width: canvas.width,
        height: canvas.height,
    };
}

/** Compress up to 15 files, preserving order. Rejects >15 with a friendly error. */
export async function prepareInvoiceImages(files, existingCount = 0) {
    const list = Array.from(files || []);
    if (!list.length) return [];
    if (existingCount + list.length > MAX_INVOICE_IMAGES) {
        throw new Error(`You can attach up to ${MAX_INVOICE_IMAGES} images per voucher.`);
    }
    const out = [];
    for (const file of list) out.push(await prepareInvoiceImage(file));
    return out;
}

/** Upload prepared images for one voucher. Returns the server's image records. */
export async function uploadInvoiceImages({ kind, ref, prepared }) {
    if (!prepared || !prepared.length) return [];
    const base = (typeof window !== "undefined" && window.OT && window.OT.apiBase) || "";
    if (!base) throw new Error("This copy of the app cannot reach the storage server.");
    const token = window.OT.getToken ? window.OT.getToken() : "";
    const site = window.OT.site || "";

    const res = await fetch(base + "/invoice-images", {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "x-ot-site": site,
            "x-ot-token": token,
        },
        body: JSON.stringify({
            kind,
            ref,
            images: prepared.map((item) => ({ name: item.name, image: item.image, thumb: item.thumb })),
        }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || !json.ok) {
        throw new Error((json && json.error) || "The slip images could not be saved.");
    }
    return json.images || [];
}

/** Authenticated URL for a stored slip image (thumbnail by default). */
export function invoiceImageSrc(image, { thumb = true } = {}) {
    if (!image) return "";
    const rel = thumb ? image.thumbPath : image.filePath;
    if (!rel) return "";
    const base = (typeof window !== "undefined" && window.OT && window.OT.apiBase) || "";
    const token = window.OT && window.OT.getToken ? window.OT.getToken() : "";
    const site = (window.OT && window.OT.site) || "";
    return `${base}/invoice-image?site=${encodeURIComponent(site)}&token=${encodeURIComponent(token)}&path=${encodeURIComponent(rel)}`;
}
