import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "../firebase";
import { useAuth } from "./AuthContext";
import { POWER_DOC, resolveRolePowers, roleIdFromName } from "../permissions";

const PermissionsContext = createContext({
    can: () => false,
    roleId: "",
    isOwner: false,
    shared: true,
    powers: {},
});

export function usePermissions() {
    return useContext(PermissionsContext);
}

// Mirrors the server rule in otaccountPermissions.mjs: the owner has everything,
// the shared workspace is read-only, and every other account gets its role's
// powers with the owner's overrides on top.
export function PermissionsProvider({ children }) {
    const { currentUser, userProfile } = useAuth();
    const uid = currentUser?.uid || "";
    const [overrides, setOverrides] = useState({});

    const load = useCallback(() => {
        if (!uid) return;
        getDoc(doc(db, POWER_DOC.path, POWER_DOC.id))
            .then(snap => setOverrides(snap.exists() ? (snap.data()?.overrides || {}) : {}))
            .catch(() => { /* defaults already cover a read failure */ });
    }, [uid]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        const onChange = () => load();
        window.addEventListener("ot:powers-changed", onChange);
        return () => window.removeEventListener("ot:powers-changed", onChange);
    }, [load]);

    const value = useMemo(() => {
        const shared = !uid || uid === "shared";
        const isOwner = !shared && (typeof userProfile?.isOwner === "boolean"
            ? userProfile.isOwner
            : Boolean(currentUser?.isOwner));
        const roleId = shared
            ? "shared"
            : isOwner
                ? "owner"
                : (userProfile?.roleId || currentUser?.roleId || roleIdFromName(userProfile?.role));

        const resolved = resolveRolePowers(overrides);
        const powers = shared ? { "inventory.view": true } : (roleId && resolved[roleId]) || {};
        const can = (capabilityId) => Boolean(powers[capabilityId]);

        return { can, roleId, isOwner, shared, powers };
    }, [uid, currentUser?.isOwner, currentUser?.roleId, userProfile?.isOwner, userProfile?.roleId, userProfile?.role, overrides]);

    return (
        <PermissionsContext.Provider value={value}>
            {children}
        </PermissionsContext.Provider>
    );
}
