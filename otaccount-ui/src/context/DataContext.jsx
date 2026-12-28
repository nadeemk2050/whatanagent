import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { useAuth } from "./AuthContext";
import {
    getPendingOutbox,
    flushVoucherOutbox,
    onOutboxChange,
} from "../connectivity/voucherOutbox";

const DataContext = createContext();

export function useData() {
    return useContext(DataContext);
}

export function DataProvider({ children }) {
    const { currentUser, userProfile } = useAuth();
    const [products, setProducts] = useState([]);
    const [purchaseInvoices, setPurchaseInvoices] = useState([]);
    const [salesVouchers, setSalesVouchers] = useState([]);
    const [salesOrders, setSalesOrders] = useState([]);
    const [pendingVouchers, setPendingVouchers] = useState([]);
    const [outboxSyncing, setOutboxSyncing] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    const appId = "brandsinvent-599bb";

    // Determine target company/owner UID
    const targetUserId = userProfile?.ownerId || currentUser?.uid;

    const refreshPendingOutbox = useCallback(() => {
        if (!targetUserId) {
            setPendingVouchers([]);
            return;
        }
        setPendingVouchers(getPendingOutbox(targetUserId));
    }, [targetUserId]);

    const syncPendingVouchersNow = useCallback(async (options = {}) => {
        if (!targetUserId || !currentUser) return { synced: 0, failed: 0, offline: false, results: [] };
        setOutboxSyncing(true);
        try {
            const res = await flushVoucherOutbox(targetUserId, options);
            setPendingVouchers(getPendingOutbox(targetUserId));
            return res;
        } finally {
            setOutboxSyncing(false);
        }
    }, [targetUserId, currentUser]);

    // Watch local device voucher outbox and automatically stream pending vouchers to the cloud.
    useEffect(() => {
        if (!currentUser || !targetUserId) {
            setPendingVouchers([]);
            return undefined;
        }

        refreshPendingOutbox();
        const unsubscribeOutbox = onOutboxChange(refreshPendingOutbox);

        // Try flushing immediately when the app loads or user logs in.
        if (getPendingOutbox(targetUserId).length > 0) {
            syncPendingVouchersNow().catch(() => {});
        }

        const handleOnline = () => {
            if (getPendingOutbox(targetUserId).length > 0) {
                syncPendingVouchersNow().catch(() => {});
            }
        };
        const handleVisibility = () => {
            if (!document.hidden && getPendingOutbox(targetUserId).length > 0) {
                syncPendingVouchersNow().catch(() => {});
            }
        };

        window.addEventListener("online", handleOnline);
        document.addEventListener("visibilitychange", handleVisibility);

        const retryTimer = setInterval(() => {
            if (!document.hidden && navigator.onLine !== false && getPendingOutbox(targetUserId).length > 0) {
                syncPendingVouchersNow().catch(() => {});
            }
        }, 15000);

        return () => {
            unsubscribeOutbox();
            window.removeEventListener("online", handleOnline);
            document.removeEventListener("visibilitychange", handleVisibility);
            clearInterval(retryTimer);
        };
    }, [currentUser?.uid, targetUserId, refreshPendingOutbox, syncPendingVouchersNow]);

    useEffect(() => {
        let unsubscribeProducts = () => { };
        let unsubscribePurchases = () => { };
        let unsubscribeSales = () => { };
        let unsubscribeSalesOrders = () => { };

        if (!currentUser || !targetUserId) {
            setProducts([]);
            setPurchaseInvoices([]);
            setSalesVouchers([]);
            setSalesOrders([]);
            setLoading(false);
            return;
        }

        setLoading(true);

        const productsRef = collection(db, `artifacts/${appId}/users/${targetUserId}/products`);
        const purchaseRef = collection(db, `artifacts/${appId}/users/${targetUserId}/purchaseInvoices`);
        const salesRef = collection(db, `artifacts/${appId}/users/${targetUserId}/salesVouchers`);
        const salesOrdersRef = collection(db, `artifacts/${appId}/users/${targetUserId}/salesOrders`);

        unsubscribeProducts = onSnapshot(productsRef, (snapshot) => {
            const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            setProducts(data);
        }, (err) => {
            console.error("Products listener error:", err);
            setError(err.message);
        });

        unsubscribePurchases = onSnapshot(purchaseRef, (snapshot) => {
            const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            setPurchaseInvoices(data);
        }, (err) => {
            console.error("Purchases listener error:", err);
            setError(err.message);
        });

        unsubscribeSales = onSnapshot(salesRef, (snapshot) => {
            const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            setSalesVouchers(data);
        }, (err) => {
            console.error("Sales listener error:", err);
            setError(err.message);
        });

        unsubscribeSalesOrders = onSnapshot(salesOrdersRef, (snapshot) => {
            const data = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            setSalesOrders(data);
        }, (err) => {
            console.error("Sales orders listener error:", err);
            setError(err.message);
        });

        setLoading(false);

        return () => {
            unsubscribeProducts();
            unsubscribePurchases();
            unsubscribeSales();
            unsubscribeSalesOrders();
        };
    }, [currentUser?.uid, targetUserId]);

    const value = {
        products,
        purchaseInvoices,
        salesVouchers,
        salesOrders,
        pendingVouchers,
        outboxSyncing,
        syncPendingVouchersNow,
        refreshPendingOutbox,
        loading,
        error,
        currentUserId: currentUser?.uid,
        ownerId: targetUserId,
        dataScopeId: targetUserId,
        companyName: userProfile?.companyName || "",
        appId
    };

    return (
        <DataContext.Provider value={value}>
            {children}
        </DataContext.Provider>
    );
}
