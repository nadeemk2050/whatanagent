import { useState, useEffect, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { usePermissions } from "../context/PermissionsContext";
import { useMessageBox } from "../context/MessageBoxContext";
import { useData } from "../context/DataContext";
import { APP_ID, describeBackup, normalizeBackup, safeLocalCache } from "../connectivity/backupFormat";

import { FiMenu, FiLogOut, FiLogIn, FiDownload, FiUpload, FiSearch, FiX } from "react-icons/fi";
import { FaBoxOpen, FaBook, FaFileInvoice, FaDatabase, FaChartBar, FaFilePdf, FaFileExcel, FaArrowLeft, FaSortAmountDown, FaUsers, FaHistory, FaUserCircle, FaLink, FaUserShield, FaStar } from "react-icons/fa";

export default function Header({
    activeView,
    onBack,
    onOpenAuth,
    onOpenProfile,
    onOpenManageProducts,
    onOpenSpecialPriorityProducts,
    onOpenProductLedger,
    onOpenManageTeam,
    onOpenRolePowers,
    onOpenLogHistory,
    onOpenConnectivitySettings,

    onOpenAllInvoices,
    onOpenPurchaseRegister,
    onOpenSalesRegister,
    onOpenStatistics,

    // Inventory Props
    showSearch,
    isSearchOpen,
    searchTerm,
    onSearchToggle,
    onSearchChange,
    onDownloadPDF,
    onDownloadExcel,

    // Invoices Props
    isInvoiceSearchOpen,
    invoiceSearchTerm,
    onInvoiceSearchToggle,
    onInvoiceSearchChange,
    onInvoiceSortChange
}) {
    const { currentUser, userProfile, logout } = useAuth();
    const { showMessageBox } = useMessageBox();
    const { dataScopeId, pendingVouchers = [], outboxSyncing, syncPendingVouchersNow } = useData();
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const [isSortDropdownOpen, setIsSortDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);
    const sortDropdownRef = useRef(null);
    const restoreInputRef = useRef(null);

    // Close dropdowns when clicking outside
    useEffect(() => {
        function handleClickOutside(event) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
                setIsDropdownOpen(false);
            }
            if (sortDropdownRef.current && !sortDropdownRef.current.contains(event.target)) {
                setIsSortDropdownOpen(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
        };
    }, [dropdownRef, sortDropdownRef]);

    const [deferredPrompt, setDeferredPrompt] = useState(null);
    const [isStandalone, setIsStandalone] = useState(false);

    // The connected website shown under the app name. The VPS binding is fetched at
    // boot; this listens for the ot-binding event so the header fills in when it lands.
    const [binding, setBinding] = useState(() => (typeof window !== "undefined" && window.OT_BINDING) || null);

    useEffect(() => {
        function onBinding(event) { setBinding(event.detail || (window.OT_BINDING || null)); }
        window.addEventListener("ot-binding", onBinding);
        return () => window.removeEventListener("ot-binding", onBinding);
    }, []);

    useEffect(() => {
        const mq = window.matchMedia('(display-mode: standalone)');
        setIsStandalone(mq.matches);

        const changeHandler = (e) => setIsStandalone(e.matches);
        if (mq.addEventListener) {
            mq.addEventListener('change', changeHandler);
        } else {
            mq.addListener(changeHandler);
        }

        return () => {
            if (mq.removeEventListener) {
                mq.removeEventListener('change', changeHandler);
            } else {
                mq.removeListener(changeHandler);
            }
        };
    }, []);

    useEffect(() => {
        const handleBeforeInstallPrompt = (e) => {
            e.preventDefault();
            setDeferredPrompt(e);
        };
        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        };
    }, []);

    async function handleInstallClick() {
        if (!deferredPrompt) {
            showMessageBox("Install Instructions", "To install this app:\n1. Open your browser menu (⋮ or Share icon).\n2. Select 'Add to Home Screen' or 'Install App'.");
            return;
        }
        deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        console.log(`User response to the install prompt: ${outcome}`);
        setDeferredPrompt(null);
    }

    function handleDropdownToggle() {
        setIsDropdownOpen(!isDropdownOpen);
    }

    async function handleBackup() {
        if (!currentUser) return showMessageBox("Auth Required", "Please login to backup data.");
        try {
            const response = await fetch(window.OT.exportUrl());
            if (!response.ok) throw new Error("Backup server returned " + response.status);
            const backupData = await response.json();
            backupData.ui = "OTACCOUNTS v2.3";
            backupData.localCache = {};
            for (let i = 0; i < localStorage.length; i += 1) {
                const key = localStorage.key(i);
                if (key && !key.startsWith("ot_token_")) backupData.localCache[key] = localStorage.getItem(key);
            }
            const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: "application/json" });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `otaccount_full_backup_${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            URL.revokeObjectURL(url);
            setIsDropdownOpen(false);
            showMessageBox("Backup Complete", `Downloaded ${backupData.docs?.length || 0} records, account details, website binding and local app settings.`);
        } catch (error) {
            showMessageBox("Backup Failed", error.message);
        }
    }

    async function handleRestoreFile(event) {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file || !currentUser) return;
        try {
            const raw = JSON.parse(await file.text());
            const scope = dataScopeId || currentUser.uid;
            const parsed = normalizeBackup(raw, { appId: APP_ID, scope });
            showMessageBox(
                "Restore Full Backup?",
                `This will replace this account with ${describeBackup(parsed)} from "${parsed.source}". Every product, invoice, voucher, order, team member, solution item and saved setting in the file will be restored. Continue?`,
                "confirm",
                async () => {
                    try {
                        await window.OT.restoreBackup(parsed.docs, parsed.binding, parsed.paths, parsed.profiles);
                        for (const [key, value] of Object.entries(safeLocalCache(parsed.localCache))) localStorage.setItem(key, String(value));
                        showMessageBox("Restore Complete", `${parsed.docs.length} records restored. The app will now reload.`, "alert", () => location.reload());
                    } catch (error) {
                        showMessageBox("Restore Failed", error.message);
                    }
                }
            );
        } catch (error) {
            showMessageBox("Invalid Backup", error.message);
        }
    }

    const { can } = usePermissions();
    const showProducts = can("products.create") || can("products.edit");

    // Determine current user display name
    const isOwner = userProfile?.isOwner;
    const profileDisplayName = (userProfile?.name && userProfile.name.trim() !== "")
        ? userProfile.name
        : (isOwner ? "Owner" : "User");

    const connectedSite = String(
        binding?.url
        || (typeof window !== "undefined" && (window.OT_BINDING?.url || window.OT?.url || (window.OT?.site ? "https://" + window.OT.site : "")))
        || ""
    ).replace(/^https?:\/\//i, "").replace(/\/+$/, "");

    // A name fixed in the Workshop for this shop ("BRANDS OTACCOUNT"), else OTACCOUNTS.
    const appBrand = (typeof window !== "undefined" && window.OT?.brand) || "OTACCOUNTS";

    useEffect(() => {
        if (typeof document === "undefined" || !window.OT?.brand) return;
        document.title = connectedSite ? `${window.OT.brand} — ${connectedSite}` : window.OT.brand;
    }, [connectedSite]);

    return (
        <header className="modern-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                <div className="menu-container" ref={dropdownRef}>
                    <button
                        className={`menu-toggle-btn ${isDropdownOpen ? 'active' : ''}`}
                        aria-label="Options Menu"
                        onClick={handleDropdownToggle}
                    >
                        <FiMenu size={24} />
                    </button>

                    <div className={`modern-dropdown-menu ${isDropdownOpen ? 'show' : ''}`}>
                        <div className="dropdown-header">
                            <span>Menu</span>
                        </div>

                        {currentUser && (
                            <div
                                onClick={() => {
                                    if (onOpenProfile) onOpenProfile();
                                    setIsDropdownOpen(false);
                                }}
                                style={{
                                    padding: '10px 14px',
                                    fontSize: '0.85em',
                                    backgroundColor: '#f1f8e9',
                                    marginBottom: '6px',
                                    borderRadius: '6px',
                                    cursor: 'pointer',
                                    border: '1px solid #c8e6c9',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    transition: 'background 0.2s'
                                }}
                                title="Click to view & edit Profile / Change Password"
                            >
                                <div>
                                    <div style={{ fontWeight: 'bold', color: '#2e7d32', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        {profileDisplayName}
                                        <span style={{
                                            fontSize: '0.7em',
                                            backgroundColor: isOwner ? '#e65100' : '#1565c0',
                                            color: '#fff',
                                            padding: '1px 5px',
                                            borderRadius: '8px'
                                        }}>
                                            {userProfile?.role || (isOwner ? "Owner" : "User")}
                                        </span>
                                    </div>
                                    {userProfile?.companyName && (
                                        <div style={{ color: '#2e7d32', fontSize: '0.82em', fontWeight: 'bold', marginTop: '2px' }}>
                                            🏢 {userProfile.companyName}
                                        </div>
                                    )}
                                    <div style={{ color: '#555', fontSize: '0.82em', marginTop: '2px' }}>{currentUser.email}</div>
                                </div>
                                <FaUserCircle size={20} color="#2e7d32" />
                            </div>
                        )}

                        <button onClick={() => {
                            if (currentUser && onOpenProfile) onOpenProfile();
                            else onOpenAuth();
                            setIsDropdownOpen(false);
                        }}>
                            <FaUserCircle className="menu-icon" /> My Profile & Security
                        </button>

                        {showProducts && (
                            <button onClick={() => { if (currentUser) onOpenManageProducts(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaBoxOpen className="menu-icon" /> Manage Products
                            </button>
                        )}
                        {showProducts && (
                            <button onClick={() => { if (currentUser) onOpenSpecialPriorityProducts(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaStar className="menu-icon" style={{ color: '#f59e0b' }} /> Special Priority Products
                            </button>
                        )}
                        {can("reports.ledger") && (
                            <button onClick={() => { if (currentUser) onOpenProductLedger(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaBook className="menu-icon" /> Product Ledgers
                            </button>
                        )}
                        {can("team.manage") && (
                            <button onClick={() => { if (currentUser) onOpenManageTeam(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaUsers className="menu-icon" /> Manage Team / Users
                            </button>
                        )}
                        {can("roles.manage") && (
                            <button onClick={() => { if (currentUser) onOpenRolePowers(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaUserShield className="menu-icon" /> Roles &amp; Capabilities
                            </button>
                        )}
                        {can("reports.logHistory") && (
                            <button onClick={() => { if (currentUser) onOpenLogHistory(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaHistory className="menu-icon" /> Log History
                            </button>
                        )}
                        {can("connectivity.manage") && (
                            <button onClick={() => { if (currentUser) onOpenConnectivitySettings(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaLink className="menu-icon" /> Connectivity Settings
                            </button>
                        )}
                        {can("reports.invoices") && (
                            <button onClick={() => { if (currentUser) onOpenAllInvoices(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaFileInvoice className="menu-icon" /> All Invoice Details
                            </button>
                        )}
                        {can("reports.purchaseRegister") && (
                            <button onClick={() => { if (currentUser) onOpenPurchaseRegister(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaFileInvoice className="menu-icon" /> Purchase Register
                            </button>
                        )}
                        {can("reports.salesRegister") && (
                            <button onClick={() => { if (currentUser) onOpenSalesRegister(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaFileInvoice className="menu-icon" /> Sales Register
                            </button>
                        )}
                        {can("reports.statistics") && (
                            <button onClick={() => { if (currentUser) onOpenStatistics(); else showMessageBox("Auth Required", "Please login."); setIsDropdownOpen(false); }}>
                                <FaChartBar className="menu-icon" /> Statistics
                            </button>
                        )}
                        <div className="dropdown-divider"></div>
                        {can("backup.export") && (
                            <button onClick={handleBackup}>
                                <FaDatabase className="menu-icon" /> Full Backup Data
                            </button>
                        )}
                        {can("backup.restore") && (
                            <button onClick={() => restoreInputRef.current?.click()}>
                                <FiUpload className="menu-icon" /> Restore Full Backup
                            </button>
                        )}
                        <input
                            ref={restoreInputRef}
                            type="file"
                            accept="application/json,.json"
                            onChange={handleRestoreFile}
                            style={{ display: 'none' }}
                        />

                        <div className="dropdown-divider"></div>

                        <button onClick={() => { if (currentUser) logout(); else onOpenAuth(); setIsDropdownOpen(false); }}>
                            {currentUser ? <><FiLogOut className="menu-icon" /> Logout</> : <><FiLogIn className="menu-icon" /> Login</>}
                        </button>
                    </div>
                </div>

                {/* APP NAME AND USER PROFILE BADGE UNDER IT */}
                <div style={{ display: 'flex', flexDirection: 'column', lineHeight: '1', marginLeft: '6px' }}>
                    <span style={{
                        fontFamily: "'Times New Roman', serif",
                        fontWeight: 'bold',
                        fontStyle: 'italic',
                        fontSize: '1.45rem',
                        textTransform: 'uppercase',
                        background: 'linear-gradient(to right, #d32f2f, #f57f17)',
                        WebkitBackgroundClip: 'text',
                        WebkitTextFillColor: 'transparent',
                        letterSpacing: '1px',
                        filter: 'drop-shadow(1px 1px 0px rgba(0,0,0,0.1))'
                    }}>
                        {appBrand}
                    </span>

                    <a
                        href={connectedSite ? "https://" + connectedSite : undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={connectedSite ? "Open the connected e-commerce website" : "No website is connected to this account yet"}
                        style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            marginTop: 2,
                            fontSize: "0.7rem",
                            fontWeight: 700,
                            letterSpacing: "0.2px",
                            color: connectedSite ? "#00695c" : "#90a4ae",
                            textDecoration: "none",
                            maxWidth: 220,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                        }}
                    >
                        🌐 {connectedSite || "No website connected"}
                    </a>

                    {/* SUB-LINE: VERSION + USER PROFILE BADGE */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                        <span style={{ fontSize: '0.65rem', color: '#546e7a', fontWeight: 'bold', letterSpacing: '1.5px', textTransform: 'uppercase' }}>
                            v2.3
                        </span>

                        {currentUser ? (
                            <button
                                onClick={onOpenProfile}
                                title="Click to view & edit Profile Details or Change Password"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    backgroundColor: isOwner ? '#fff8e1' : '#e8f0fe',
                                    color: isOwner ? '#b78103' : '#1565c0',
                                    border: isOwner ? '1px solid #ffe082' : '1px solid #90caf9',
                                    borderRadius: '12px',
                                    padding: '2px 8px',
                                    fontSize: '0.72rem',
                                    fontWeight: '700',
                                    cursor: 'pointer',
                                    lineHeight: '1.2',
                                    maxWidth: '140px',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                                    transition: 'all 0.2s ease'
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.transform = 'translateY(-1px)';
                                    e.currentTarget.style.boxShadow = '0 2px 6px rgba(0,0,0,0.15)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.transform = 'none';
                                    e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.08)';
                                }}
                            >
                                <FaUserCircle size={12} style={{ flexShrink: 0 }} />
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {profileDisplayName}
                                </span>
                            </button>
                        ) : (
                            <button
                                onClick={onOpenAuth}
                                title="Click to Login"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    backgroundColor: '#eceff1',
                                    color: '#455a64',
                                    border: '1px solid #cfd8dc',
                                    borderRadius: '12px',
                                    padding: '2px 7px',
                                    fontSize: '0.68rem',
                                    fontWeight: '600',
                                    cursor: 'pointer',
                                    lineHeight: '1.2'
                                }}
                            >
                                <FaUserCircle size={11} />
                                <span>Login</span>
                            </button>
                        )}

                        {currentUser && (userProfile?.companyName || isOwner) && (
                            <button
                                onClick={onOpenProfile}
                                title={isOwner ? "Company: click to update in Profile" : `Company: ${userProfile?.companyName || "Default"}`}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    backgroundColor: userProfile?.companyName ? '#e8f5e9' : '#f5f5f5',
                                    color: userProfile?.companyName ? '#1b5e20' : '#757575',
                                    border: userProfile?.companyName ? '1px solid #a5d6a7' : '1px dashed #bdbdbd',
                                    borderRadius: '12px',
                                    padding: '2px 7px',
                                    fontSize: '0.70rem',
                                    fontWeight: '700',
                                    cursor: 'pointer',
                                    lineHeight: '1.2',
                                    maxWidth: '160px',
                                    whiteSpace: 'nowrap',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.06)'
                                }}
                            >
                                <span>🏢</span>
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {userProfile?.companyName || (isOwner ? "Set Company" : "No Company")}
                                </span>
                            </button>
                        )}
                    </div>
                </div>
            </div>

            <div className="header-center">
                {activeView === 'inventory' ? (
                    !isStandalone && (
                        <button className="nav-btn install-btn" onClick={handleInstallClick} style={{ backgroundColor: '#e2e8f0' }}>
                            <FiDownload size={18} /> <span>Install App</span>
                        </button>
                    )
                ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <button
                            className="nav-btn"
                            onClick={onBack}
                            style={{ padding: '8px', borderRadius: '50%', minWidth: 'auto' }}
                            title="Back"
                        >
                            <FaArrowLeft size={18} />
                        </button>
                        <span style={{ fontSize: '1.2em', fontWeight: 'bold', color: '#333' }}>
                            {activeView === 'invoices' ? 'All Invoices' :
                                activeView === 'sales-on-demand' ? 'Sales on Demand' :
                                    activeView === 'special-priority-products' ? 'Special Priority Products' : 'Details'}
                        </span>
                    </div>
                )}
            </div>

            <div className="header-actions" style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                {pendingVouchers.length > 0 && (
                    <button
                        type="button"
                        onClick={() => {
                            if (syncPendingVouchersNow) syncPendingVouchersNow();
                            if (onOpenLogHistory) onOpenLogHistory();
                        }}
                        title="Vouchers saved safely on this device waiting to sync to the cloud. Click to retry sync & open Log History."
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '5px 10px',
                            borderRadius: '999px',
                            border: pendingVouchers.some(v => v.status === 'error') ? '1px solid #fca5a5' : '1px solid #fcd34d',
                            backgroundColor: pendingVouchers.some(v => v.status === 'error') ? '#fef2f2' : '#fffbeb',
                            color: pendingVouchers.some(v => v.status === 'error') ? '#b91c1c' : '#92400e',
                            fontSize: '0.74rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        <span>{outboxSyncing ? 'Syncing' : 'On Device'}: {pendingVouchers.length}</span>
                    </button>
                )}
                {showSearch && activeView === 'inventory' && (
                    <>
                        {/* Inventory Search Input */}
                        <div style={{
                            width: isSearchOpen ? '200px' : '0px',
                            overflow: 'hidden',
                            transition: 'width 0.3s ease',
                            display: 'flex'
                        }}>
                            <input
                                type="text"
                                placeholder="Search products..."
                                value={searchTerm}
                                onChange={onSearchChange}
                                className="search-input-styled"
                                style={{
                                    width: '100%',
                                    padding: '8px 12px',
                                    borderRadius: '20px',
                                    border: '1px solid #ddd',
                                    outline: 'none',
                                    fontSize: '0.9em'
                                }}
                            />
                        </div>

                        <button className="btn-icon" onClick={onSearchToggle} title={isSearchOpen ? "Close search" : "Search products"}>
                            {isSearchOpen ? <FiX size={20} /> : <FiSearch size={20} />}
                        </button>

                        <button className="btn-icon" onClick={onDownloadPDF} title="Download PDF">
                            <FaFilePdf size={20} color="#e53e3e" />
                        </button>

                        <button className="btn-icon" onClick={onDownloadExcel} title="Download Excel">
                            <FaFileExcel size={20} color="#2f855a" />
                        </button>
                    </>
                )}

                {activeView === 'invoices' && (
                    <>
                        {/* Invoices Search Input */}
                        <div style={{
                            width: isInvoiceSearchOpen ? '200px' : '0px',
                            overflow: 'hidden',
                            transition: 'width 0.3s ease',
                            display: 'flex'
                        }}>
                            <input
                                type="text"
                                placeholder="Search invoices..."
                                value={invoiceSearchTerm}
                                onChange={onInvoiceSearchChange}
                                style={{
                                    width: '100%',
                                    padding: '8px 12px',
                                    borderRadius: '20px',
                                    border: '1px solid #ddd',
                                    outline: 'none',
                                    fontSize: '0.9em'
                                }}
                            />
                        </div>

                        <button className="btn-icon" onClick={onInvoiceSearchToggle} title="Toggle Search">
                            {isInvoiceSearchOpen ? <FiX size={20} /> : <FiSearch size={20} />}
                        </button>

                        <div style={{ position: 'relative' }} ref={sortDropdownRef}>
                            <button className="btn-icon" onClick={() => setIsSortDropdownOpen(!isSortDropdownOpen)} title="Sort Invoices">
                                <FaSortAmountDown size={20} color="#555" />
                            </button>
                            {isSortDropdownOpen && (
                                <div className="modern-dropdown-menu show" style={{
                                    right: 0,
                                    left: 'auto',
                                    width: '200px',
                                    marginTop: '10px'
                                }}>
                                    <div className="dropdown-header">Sort By</div>
                                    <button onClick={() => { onInvoiceSortChange('dateDesc'); setIsSortDropdownOpen(false); }}>Date (Newest)</button>
                                    <button onClick={() => { onInvoiceSortChange('dateAsc'); setIsSortDropdownOpen(false); }}>Date (Oldest)</button>
                                    <button onClick={() => { onInvoiceSortChange('refOrBuyerAsc'); setIsSortDropdownOpen(false); }}>Buyer/Ref (A-Z)</button>
                                    <button onClick={() => { onInvoiceSortChange('refOrBuyerDesc'); setIsSortDropdownOpen(false); }}>Buyer/Ref (Z-A)</button>
                                    <button onClick={() => { onInvoiceSortChange('totalQuantityDesc'); setIsSortDropdownOpen(false); }}>Qty (High-Low)</button>
                                    <button onClick={() => { onInvoiceSortChange('totalQuantityAsc'); setIsSortDropdownOpen(false); }}>Qty (Low-High)</button>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </div>
        </header>
    );
}
