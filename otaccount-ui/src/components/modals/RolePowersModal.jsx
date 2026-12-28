import { useEffect, useMemo, useState } from "react";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../../firebase";
import { useAuth } from "../../context/AuthContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { formatDateTimeDDMMYYYY } from "../../utils/dateFormat";
import {
    ROLES,
    CAPABILITY_GROUPS,
    CAPABILITIES,
    CAPABILITY_COUNT,
    POWER_DOC,
    defaultRolePowers,
    resolveRolePowers,
    changesFromDefaults,
    enabledCount,
} from "../../permissions";
import { FaArrowLeft, FaTimes, FaLock, FaUserShield, FaCheck, FaUndo } from "react-icons/fa";

// Owner-locked: this screen decides what every other role may do. Only the owner
// account can change the toggles, so a limited role cannot lift its own limits.
export default function RolePowersModal({ isOpen, onClose }) {
    const { currentUser, userProfile } = useAuth();
    const { showMessageBox } = useMessageBox();

    const canEdit = Boolean(userProfile?.isOwner);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [draft, setDraft] = useState(defaultRolePowers);
    const [savedPowers, setSavedPowers] = useState(defaultRolePowers);
    const [activeRole, setActiveRole] = useState("manager");
    const [updatedAt, setUpdatedAt] = useState("");

    useEffect(() => {
        if (!isOpen || !currentUser) return;
        let alive = true;
        setLoading(true);
        getDoc(doc(db, POWER_DOC.path, POWER_DOC.id))
            .then(snap => {
                if (!alive) return;
                const data = snap.exists() ? snap.data() : null;
                const resolved = resolveRolePowers(data?.overrides || {});
                setDraft(resolved);
                setSavedPowers(resolved);
                setUpdatedAt(data?.updatedAt || "");
            })
            .catch(err => {
                if (alive) showMessageBox("Load failed", err?.message || "Could not read the role powers.");
            })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
        // showMessageBox is stable from context; reload only when the screen opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, currentUser?.uid]);

    const dirty = useMemo(
        () => JSON.stringify(draft) !== JSON.stringify(savedPowers),
        [draft, savedPowers]
    );

    if (!isOpen) return null;

    const role = ROLES.find(r => r.id === activeRole) || ROLES[1];
    const row = draft[role.id] || {};
    const total = CAPABILITY_COUNT;

    function toggle(capabilityId) {
        if (!canEdit || role.fixed) return;
        setDraft(prev => ({
            ...prev,
            [role.id]: { ...prev[role.id], [capabilityId]: !prev[role.id][capabilityId] },
        }));
    }

    function setAll(value) {
        if (!canEdit || role.fixed) return;
        setDraft(prev => {
            const next = { ...prev[role.id] };
            for (const cap of CAPABILITIES) next[cap.id] = value;
            return { ...prev, [role.id]: next };
        });
    }

    function resetDefaults() {
        if (!canEdit) return;
        setDraft(defaultRolePowers());
    }

    async function save() {
        if (!canEdit) return;
        setSaving(true);
        try {
            await setDoc(doc(db, POWER_DOC.path, POWER_DOC.id), {
                overrides: changesFromDefaults(draft),
                updatedAt: serverTimestamp(),
                updatedBy: currentUser?.email || "",
            });
            setSavedPowers(draft);
            setUpdatedAt(new Date().toISOString());
            try { window.dispatchEvent(new Event("ot:powers-changed")); } catch { /* non-browser */ }
            showMessageBox("Saved", "Role powers updated. New features will appear here automatically.");
        } catch (err) {
            showMessageBox("Save failed", err?.message || "Could not save the role powers.");
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="manage-team-fullpage" onClick={onClose}>
            <div className="manage-team-container" onClick={e => e.stopPropagation()}>
                <div className="manage-team-header">
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
                        <button
                            onClick={onClose}
                            className="btn-icon"
                            style={{
                                background: "#f1f5f9",
                                border: "1px solid #cbd5e1",
                                borderRadius: "50%",
                                width: "38px",
                                height: "38px",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                cursor: "pointer",
                                color: "#1e293b",
                                flexShrink: 0,
                            }}
                            title="Back / Close"
                            aria-label="Back"
                        >
                            <FaArrowLeft size={16} />
                        </button>
                        <div style={{ minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                                <h2 style={{
                                    margin: 0, fontSize: "1.25rem", color: "#0f172a", fontWeight: 700,
                                    display: "flex", alignItems: "center", gap: "8px",
                                }}>
                                    <FaUserShield color="#2563eb" /> Roles &amp; Capabilities
                                </h2>
                                <span style={{
                                    backgroundColor: "#dbeafe", color: "#1d4ed8", padding: "2px 8px",
                                    borderRadius: "12px", fontSize: "0.75rem", fontWeight: 700, whiteSpace: "nowrap",
                                }}>
                                    {total} features · {ROLES.length} roles
                                </span>
                            </div>
                            <div style={{ fontSize: "0.8rem", color: "#64748b", marginTop: "2px" }}>
                                One list for every feature — new features appear for every role automatically.
                            </div>
                        </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                        <button
                            type="button"
                            onClick={resetDefaults}
                            disabled={!canEdit || saving}
                            title="Reset every role to the built-in defaults"
                            style={{
                                background: "#f1f5f9", border: "1px solid #cbd5e1", color: "#475569",
                                borderRadius: "8px", padding: "8px 12px", fontSize: "0.82rem", fontWeight: 600,
                                cursor: !canEdit || saving ? "not-allowed" : "pointer",
                                display: "inline-flex", alignItems: "center", gap: "6px",
                                opacity: !canEdit || saving ? 0.55 : 1,
                            }}
                        >
                            <FaUndo size={12} /> Reset
                        </button>
                        <button
                            type="button"
                            onClick={save}
                            disabled={!canEdit || saving || !dirty || loading}
                            style={{
                                background: dirty ? "#2563eb" : "#cbd5e1", border: "none", color: "#fff",
                                borderRadius: "8px", padding: "8px 14px", fontSize: "0.85rem", fontWeight: 700,
                                cursor: !canEdit || saving || !dirty ? "not-allowed" : "pointer",
                                display: "inline-flex", alignItems: "center", gap: "6px",
                            }}
                        >
                            <FaCheck size={12} /> {saving ? "Saving…" : dirty ? "Save changes" : "Saved"}
                        </button>
                        <button
                            onClick={onClose}
                            className="btn-icon"
                            style={{
                                background: "#f1f5f9", border: "1px solid #cbd5e1", borderRadius: "50%",
                                width: "38px", height: "38px", display: "flex", alignItems: "center",
                                justifyContent: "center", cursor: "pointer", color: "#64748b", flexShrink: 0,
                            }}
                            title="Close"
                            aria-label="Close"
                        >
                            <FaTimes size={16} />
                        </button>
                    </div>
                </div>

                <div className="rp-body">
                    <div className="rp-roles">
                        <div className="rp-roles-title">Choose a role</div>
                        {ROLES.map(r => {
                            const on = enabledCount(draft, r.id);
                            return (
                                <button
                                    key={r.id}
                                    type="button"
                                    className={`rp-role${r.id === role.id ? " active" : ""}`}
                                    onClick={() => setActiveRole(r.id)}
                                >
                                    <span className="rp-role-top">
                                        <strong>{r.label}</strong>
                                        {r.fixed
                                            ? <FaLock size={11} className="rp-lock" title="Always full access" />
                                            : <span className="rp-role-count">{on}/{total}</span>}
                                    </span>
                                    <span className="rp-role-hint">{r.hint}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="rp-caps">
                        {!canEdit && (
                            <div className="rp-banner">
                                <FaLock size={12} /> Only the owner account can change role powers. You can review the list below.
                            </div>
                        )}
                        {loading && <div className="rp-banner">Loading saved powers…</div>}

                        <div className="rp-caps-head">
                            <div>
                                <h3>{role.label}</h3>
                                <p>{role.hint}</p>
                            </div>
                            <div className="rp-caps-actions">
                                <span className="rp-count">{enabledCount(draft, role.id)} of {total} allowed</span>
                                {!role.fixed && (
                                    <>
                                        <button type="button" onClick={() => setAll(true)} disabled={!canEdit}>Allow all</button>
                                        <button type="button" onClick={() => setAll(false)} disabled={!canEdit}>Clear all</button>
                                    </>
                                )}
                                {role.fixed && <span className="rp-fixed"><FaLock size={10} /> Always full access</span>}
                            </div>
                        </div>

                        {CAPABILITY_GROUPS.map(group => {
                            const caps = CAPABILITIES.filter(c => c.group === group.id);
                            if (!caps.length) return null;
                            return (
                                <section key={group.id} className="rp-group">
                                    <h4>{group.label}</h4>
                                    {caps.map(cap => {
                                        const checked = Boolean(row[cap.id]);
                                        const locked = role.fixed || !canEdit;
                                        return (
                                            <div key={cap.id} className={`rp-cap${checked ? " on" : ""}`}>
                                                <div className="rp-cap-text">
                                                    <span className="rp-cap-label">
                                                        {cap.label}
                                                        {cap.note ? <em className="rp-note">{cap.note}</em> : null}
                                                    </span>
                                                    {cap.hint && <span className="rp-cap-hint">{cap.hint}</span>}
                                                </div>
                                                <button
                                                    type="button"
                                                    role="switch"
                                                    aria-checked={checked}
                                                    aria-label={`${cap.label} for ${role.label}`}
                                                    className={`rp-switch${checked ? " on" : ""}`}
                                                    disabled={locked}
                                                    onClick={() => toggle(cap.id)}
                                                    title={locked ? (role.fixed ? "Owner always has every power" : "Owner only") : (checked ? "Turn off" : "Turn on")}
                                                >
                                                    <span className="rp-knob" />
                                                </button>
                                            </div>
                                        );
                                    })}
                                </section>
                            );
                        })}

                        <div className="rp-footnote">
                            A capability is added here once and shows up for every role. Changing how a feature
                            works does not need an entry — only a new feature (or a special extra ability) does.
                            {updatedAt ? ` Last saved: ${formatDateTimeDDMMYYYY(updatedAt)}.` : ""}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
