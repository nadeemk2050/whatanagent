// ============================================================================
// voucherOutbox.js — Device-first offline voucher queue & streaming cloud sync
// ============================================================================
// Every new Purchase or Sales voucher is written synchronously to localStorage
// BEFORE any network call leaves the device. If electricity or internet drops
// mid-save, the voucher stays safely on the device and automatically streams
// to the server on reconnect, tab focus, reload, or retry.
//
// Idempotency: each voucher gets a client-generated document ID. Before
// applying stock changes and saving, the sync runner checks if that ID already
// exists on the server. If a network drop happened *after* the server committed,
// retrying sees the existing doc, skips duplicate stock mutation, and marks the
// local entry synced.
// ============================================================================
import { doc, runTransaction } from "firebase/firestore";
import { db } from "../firebase";
import { pushLocalProducts } from "./syncToWebsite";

const OUTBOX_VERSION = 1;
const MAX_KEPT_SYNCED = 30;
const OUTBOX_EVENT = "ot-voucher-outbox-changed";

function siteKey() {
    if (typeof window !== "undefined" && window.OT?.site) return String(window.OT.site).toLowerCase();
    return "default";
}

function storageKey(scope) {
    return `ot_voucher_outbox_v${OUTBOX_VERSION}:${siteKey()}:${scope || "default"}`;
}

function emitChange(scope) {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(OUTBOX_EVENT, { detail: { scope } }));
}

export function onOutboxChange(callback) {
    if (typeof window === "undefined") return () => {};
    const handler = (event) => callback(event?.detail || {});
    window.addEventListener(OUTBOX_EVENT, handler);
    window.addEventListener("storage", handler);
    return () => {
        window.removeEventListener(OUTBOX_EVENT, handler);
        window.removeEventListener("storage", handler);
    };
}

export function generateVoucherId(prefix = "v") {
    const rand = Math.random().toString(36).slice(2, 10);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function readOutbox(scope) {
    if (typeof localStorage === "undefined" || !scope) return [];
    try {
        const raw = localStorage.getItem(storageKey(scope));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        console.warn("Could not read voucher outbox:", error);
        return [];
    }
}

function writeOutbox(scope, entries) {
    if (typeof localStorage === "undefined" || !scope) return;
    try {
        // Keep all unsynced entries; only cap historical synced confirmations so storage stays tiny.
        const active = entries.filter(e => e.status !== "synced");
        const synced = entries
            .filter(e => e.status === "synced")
            .sort((a, b) => new Date(b.syncedAt || b.createdAt) - new Date(a.syncedAt || a.createdAt))
            .slice(0, MAX_KEPT_SYNCED);
        localStorage.setItem(storageKey(scope), JSON.stringify([...active, ...synced]));
    } catch (error) {
        console.error("Failed to persist voucher outbox on device:", error);
        throw new Error("Device storage is full or unavailable. Please free space and retry.");
    }
    emitChange(scope);
}

export function getPendingOutbox(scope) {
    return readOutbox(scope).filter(e => e.status !== "synced");
}

/**
 * Synchronously saves a voucher to the device outbox FIRST.
 * Returns the stored outbox entry.
 */
export function enqueueVoucher({
    appId,
    scope,
    type, // 'purchase' | 'sales'
    collectionName,
    voucherData,
    id,
}) {
    const voucherId = id || generateVoucherId(type === "purchase" ? "pur" : "sal");
    const now = new Date().toISOString();
    const entry = {
        id: voucherId,
        appId,
        scope,
        type,
        collectionName: collectionName || (type === "purchase" ? "purchaseInvoices" : "salesVouchers"),
        voucherData: {
            ...voucherData,
            clientOutboxId: voucherId,
            savedOnDeviceAt: voucherData.savedOnDeviceAt || now,
        },
        status: "pending", // 'pending' | 'syncing' | 'synced' | 'error'
        attempts: 0,
        lastError: "",
        createdAt: now,
        syncedAt: null,
    };

    const current = readOutbox(scope).filter(item => item.id !== voucherId);
    writeOutbox(scope, [entry, ...current]);
    return entry;
}

function updateOutboxEntry(scope, id, patch) {
    const current = readOutbox(scope);
    const next = current.map(item => (item.id === id ? { ...item, ...patch } : item));
    writeOutbox(scope, next);
}

export function removeOutboxEntry(scope, id) {
    const current = readOutbox(scope);
    writeOutbox(scope, current.filter(item => item.id !== id));
}

function isNetworkLikeError(error) {
    if (!error) return false;
    const code = String(error.code || "").toLowerCase();
    const msg = String(error.message || "").toLowerCase();
    return (
        code === "ot/unreachable" ||
        code === "unavailable" ||
        msg.includes("cannot reach") ||
        msg.includes("failed to fetch") ||
        msg.includes("network") ||
        msg.includes("timeout") ||
        msg.includes("offline")
    );
}

/**
 * Syncs a single outbox entry to the server idempotently.
 */
async function syncSingleEntry(entry) {
    const { appId, scope, collectionName, id, type, voucherData } = entry;
    const isPurchase = type === "purchase";
    let alreadyExisted = false;

    await runTransaction(db, async (transaction) => {
        const invoiceRef = doc(db, `artifacts/${appId}/users/${scope}/${collectionName}`, id);
        const existingSnap = await transaction.get(invoiceRef);
        if (existingSnap.exists()) {
            // Committed earlier before a power/network drop — do not double-apply stock.
            alreadyExisted = true;
            return;
        }

        const items = Array.isArray(voucherData.items) ? voucherData.items : [];
        const productReads = items.map(item => ({
            ref: doc(db, `artifacts/${appId}/users/${scope}/products`, item.productId),
            item,
        }));

        const productDocs = await Promise.all(productReads.map(p => transaction.get(p.ref)));

        productDocs.forEach((docSnap, index) => {
            if (!docSnap.exists()) {
                throw new Error(`Product ${productReads[index].item.productName || productReads[index].item.productId} not found.`);
            }
            const currentStock = Number(docSnap.data().stock) || 0;
            const qty = Number(productReads[index].item.quantity) || 0;
            const newStock = isPurchase ? currentStock + qty : currentStock - qty;
            if (newStock < 0) {
                throw new Error(
                    `Stock would become negative for ${docSnap.data().name || productReads[index].item.productId} (available: ${currentStock}, needed: ${qty}).`,
                );
            }
            transaction.update(productReads[index].ref, { stock: newStock });
        });

        transaction.set(invoiceRef, {
            ...voucherData,
            syncedAt: new Date().toISOString(),
        });
    });

    // Best-effort website sync after cloud commit; never fails the voucher itself.
    let websiteSync = null;
    if (!alreadyExisted) {
        const productIds = (voucherData.items || []).map(i => i.productId).filter(Boolean);
        try {
            websiteSync = await pushLocalProducts({
                appId,
                scope,
                productIds,
                fields: ["stock"],
            });
        } catch (err) {
            console.warn("Website stock sync after voucher commit failed:", err);
        }
    }

    return { alreadyExisted, websiteSync };
}

const activeFlushes = new Map(); // scope -> Promise

/**
 * Streams all pending/errored vouchers for a scope to the cloud sequentially.
 * Safe to call repeatedly; concurrent calls for the same scope share one run.
 */
export async function flushVoucherOutbox(scope, { onlyId = null } = {}) {
    if (!scope) return { synced: 0, failed: 0, offline: false, results: [] };
    if (activeFlushes.has(scope) && !onlyId) {
        return activeFlushes.get(scope);
    }

    const runner = (async () => {
        const pending = readOutbox(scope).filter(e => {
            if (e.status === "synced") return false;
            if (onlyId && e.id !== onlyId) return false;
            return true;
        });

        if (!pending.length) {
            return { synced: 0, failed: 0, offline: false, results: [] };
        }

        let synced = 0;
        let failed = 0;
        let offline = false;
        const results = [];

        // Sync oldest first so stock movements replay chronologically.
        const chronological = pending.slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        for (const entry of chronological) {
            if (typeof navigator !== "undefined" && navigator.onLine === false) {
                offline = true;
                updateOutboxEntry(scope, entry.id, {
                    status: "pending",
                    lastError: "Waiting for internet connection.",
                });
                results.push({ id: entry.id, ok: false, offline: true });
                break;
            }

            updateOutboxEntry(scope, entry.id, {
                status: "syncing",
                attempts: (Number(entry.attempts) || 0) + 1,
                lastError: "",
            });

            try {
                const outcome = await syncSingleEntry(entry);
                updateOutboxEntry(scope, entry.id, {
                    status: "synced",
                    syncedAt: new Date().toISOString(),
                    lastError: "",
                });
                synced += 1;
                results.push({ id: entry.id, ok: true, ...outcome });
            } catch (error) {
                const netErr = isNetworkLikeError(error);
                if (netErr) offline = true;
                updateOutboxEntry(scope, entry.id, {
                    status: netErr ? "pending" : "error",
                    lastError: error?.message || "Sync failed",
                });
                failed += 1;
                results.push({ id: entry.id, ok: false, offline: netErr, error: error?.message || "Sync failed" });
                // If unreachable, stop hammering the server for the remaining queue items.
                if (netErr) break;
            }
        }

        return { synced, failed, offline, results };
    })();

    if (!onlyId) {
        activeFlushes.set(scope, runner);
        runner.finally(() => {
            if (activeFlushes.get(scope) === runner) activeFlushes.delete(scope);
        });
    }

    return runner;
}

export { OUTBOX_EVENT };
