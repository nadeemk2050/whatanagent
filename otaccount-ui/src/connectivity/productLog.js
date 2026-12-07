// ============================================================================
// product-log.js — append-only product activity trail
// ============================================================================
// Every catalogue action (created, changed, removed, bulk import) writes one row
// to `productLogs`. The Log History screen shows these next to purchase and sales
// vouchers, so "who changed this product, and when" is answerable from the app.
//
// Rows are append-only: nothing in the UI edits or deletes them. A failed log
// write must never block the product change it describes, so errors only warn.
// ============================================================================
import { addDoc, collection } from "firebase/firestore";
import { db } from "../firebase";

export function productLogPath(appId, scope) {
    return `artifacts/${appId}/users/${scope}/productLogs`;
}

export async function logProductActivity({
    appId,
    scope,
    action,
    productId = "",
    productName = "",
    stock = null,
    fields = [],
    by = "Unknown",
}) {
    if (!appId || !scope || !action) return;
    if (!productId && !productName) return;
    const qty = Number(stock);
    try {
        await addDoc(collection(db, productLogPath(appId, scope)), {
            action,                                   // created | updated | deleted | imported
            productId: String(productId || ""),
            productName: String(productName || productId || ""),
            stock: Number.isFinite(qty) ? qty : null,
            fields: Array.isArray(fields) ? fields.filter(Boolean) : [],
            by: String(by || "Unknown"),
            timestamp: new Date().toISOString(),
        });
    } catch (error) {
        console.warn("Product activity log failed:", error);
    }
}
