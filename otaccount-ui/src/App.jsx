import { useState, useMemo, useEffect } from "react";
import { FaBolt, FaTimes, FaCartPlus, FaFileInvoice, FaListAlt, FaBoxOpen } from "react-icons/fa";
import Header from "./components/Header";
import InventoryView from "./components/views/InventoryView";
import InvoicesView from "./components/views/InvoicesView";
import SalesOnDemandView from "./components/views/SalesOnDemandView";
import SpecialPriorityProductsView from "./components/views/SpecialPriorityProductsView";
import AuthModal from "./components/modals/AuthModal";
import ProfileModal from "./components/modals/ProfileModal";
import ManageProductsModal from "./components/modals/ManageProductsModal";
import TransactionModal from "./components/modals/TransactionModal";
import ProductLedgerModal from "./components/modals/ProductLedgerModal";
import SalesOrderModal from "./components/modals/SalesOrderModal";
import StatisticsModal from "./components/modals/StatisticsModal";
import ManageTeamModal from "./components/modals/ManageTeamModal";
import RolePowersModal from "./components/modals/RolePowersModal";
import LogHistoryModal from "./components/modals/LogHistoryModal";
import ConnectivitySettingsModal from "./components/modals/ConnectivitySettingsModal";
import ProductSearchGroup from "./components/views/ProductSearchGroup";
import { matchesSearch } from "./utils/searchMatch";

import EditPurchaseModal from "./components/modals/EditPurchaseModal";
import PurchaseRegisterModal from "./components/modals/PurchaseRegisterModal";
import SalesRegisterModal from "./components/modals/SalesRegisterModal";
import EditSalesModal from "./components/modals/EditSalesModal";

import { useAuth } from "./context/AuthContext";
import { usePermissions } from "./context/PermissionsContext";
import { useMessageBox } from "./context/MessageBoxContext";
import { useData } from "./context/DataContext";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";

export default function App() {
  const { currentUser } = useAuth();
  const { showMessageBox } = useMessageBox();
  const { products } = useData();
  const { can, shared, roleId } = usePermissions();
  const canManageProducts = can('products.create') || can('products.edit');
  const anyQuickAction = can('purchase.create') || can('sales.create') || can('sales.onDemand') || canManageProducts || can('reports.invoices');

  const [activeView, setActiveView] = useState('inventory'); // 'inventory', 'invoices', 'sales-on-demand'
  const [activeModal, setActiveModal] = useState(null); // 'auth', 'profile', 'manage-products', 'purchase', 'sales', 'ledger', 'edit-purchase', 'statistics', 'sales-order'
  const [showProductManagerOverlay, setShowProductManagerOverlay] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [selectedOrder, setSelectedOrder] = useState(null);
  // When an invoice is opened from a register, closing the invoice returns to that
  // register instead of dropping the operator back on the dashboard.
  const [returnModal, setReturnModal] = useState(null);
  const [showQuickActions, setShowQuickActions] = useState(false);

  useEffect(() => {
    if (!showQuickActions) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setShowQuickActions(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showQuickActions]);

  function runQuickAction(action) {
    setShowQuickActions(false);
    action();
  }

  // Inventory Search State
  const [searchTerm, setSearchTerm] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  // Each pinned search becomes an independent list stacked down the dashboard.
  const [searchLayers, setSearchLayers] = useState([]);

  // Invoices Search & Sort State
  const [invoiceSearchTerm, setInvoiceSearchTerm] = useState("");
  const [invoiceSortOption, setInvoiceSortOption] = useState("dateDesc");
  const [isInvoiceSearchOpen, setIsInvoiceSearchOpen] = useState(false);

  // Ledger Product State
  const [ledgerProductId, setLedgerProductId] = useState(null);

  // Derived filtered products: the header search is the only filter.
  const filteredProducts = useMemo(() => {
    if (!products) return [];
    const term = String(searchTerm || "").trim();
    const searched = term
      ? products.filter(p => matchesSearch(term, [
        p.name,
        p.sku,
        p.id,
        p.barcode,
        p.tags,
        p.vendor,
        p.productType,
      ]))
      : products;
    return [...searched].sort((a, b) => (Number(b.stock) || 0) - (Number(a.stock) || 0));
  }, [products, searchTerm]);

  const totalStock = filteredProducts.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);

  // Shopify is the live source: webhooks update the workspace the moment something
  // changes, so this only needs a cheap catch-up when the app is opened or brought
  // back to the foreground. The server also mirrors every ten minutes as a net.
  useEffect(() => {
    if (!currentUser) return undefined;
    const pull = () => {
      if (!document.hidden) window.OT?.connectivity?.sync?.().catch(() => {});
    };
    const first = setTimeout(pull, 2000);
    const timer = setInterval(pull, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', pull);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', pull);
    };
  }, [currentUser]);

  function handleOpenModal(modalName) {
    if (modalName !== 'auth' && !currentUser) {
      showMessageBox("Authentication Required", "Please log in globally to access this feature.");
      setActiveModal('auth');
      return;
    }
    setActiveModal(modalName);
  }

  function handleCloseModal() {
    const back = returnModal;
    setReturnModal(null);
    setActiveModal(back || null);
    setLedgerProductId(null);
  }

  function toggleSearch() {
    const next = !isSearchOpen;
    setIsSearchOpen(next);
    if (!next) setSearchTerm("");
  }

  // Freeze the current result list at the top and clear the search box so the
  // operator can type the next search, which renders under the saved lists.
  function pinSearch() {
    const term = String(searchTerm || "").trim();
    if (!term || !filteredProducts.length) return;
    setSearchLayers((layers) => [
      ...layers,
      {
        key: `${Date.now().toString(36)}-${layers.length}`,
        term,
        productIds: filteredProducts.map(p => p.id),
      },
    ]);
    setSearchTerm("");
  }

  function removeSearchLayer(key) {
    setSearchLayers((layers) => layers.filter(layer => layer.key !== key));
  }

  function productsInLayer(layer) {
    const byId = new Map((products || []).map(p => [p.id, p]));
    return layer.productIds.map(id => byId.get(id)).filter(Boolean);
  }

  function toggleInvoiceSearch() {
    setIsInvoiceSearchOpen(!isInvoiceSearchOpen);
    if (isInvoiceSearchOpen) setInvoiceSearchTerm("");
  }

  function handleAccessSalesOnDemand() {
    // Access is already limited by the sales.onDemand capability, so no second
    // password prompt is needed every time the screen is opened.
    setActiveView('sales-on-demand');
  }

  const openLedgerForProduct = can('reports.ledger')
    ? (productId) => {
        setLedgerProductId(productId);
        handleOpenModal('ledger');
      }
    : undefined;

  function handleDownloadPDF() {
    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text("Current Stock Inventory Report", 14, 22);
    doc.setFontSize(12);
    doc.text(`Total Stock Quantity: ${totalStock}`, 14, 30);

    autoTable(doc, {
      startY: 38,
      head: [["Name", "SKU", "Stock", "Price"]],
      body: filteredProducts.map(p => [p.name, p.sku || "", p.stock, p.price ?? ""]),
    });

    doc.save("inventory_report.pdf");
  }

  function handleDownloadExcel() {
    const ws = XLSX.utils.json_to_sheet(filteredProducts.map(p => ({ Name: p.name, SKU: p.sku || "", Stock: p.stock, Price: p.price ?? "" })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Inventory");
    XLSX.writeFile(wb, "inventory_report.xlsx");
  }

  return (
    <div className={activeView === 'inventory' ? 'app-container dashboard-bleed' : 'app-container'}>
      {activeView !== 'sales-on-demand' && (
      <Header
        activeView={activeView}
        onBack={() => setActiveView('inventory')}
        onOpenAuth={() => setActiveModal('auth')}
        onOpenProfile={() => handleOpenModal('profile')}
        onOpenManageProducts={() => handleOpenModal('manage-products')}
        onOpenSpecialPriorityProducts={() => {
          if (!currentUser) {
            showMessageBox("Authentication Required", "Please log in globally to access this feature.");
            setActiveModal('auth');
            return;
          }
          setActiveView('special-priority-products');
        }}
        onOpenProductLedger={() => handleOpenModal('ledger')}
        onOpenAllInvoices={() => setActiveView('invoices')}
        onOpenPurchaseRegister={() => handleOpenModal('purchase-register')}
        onOpenSalesRegister={() => handleOpenModal('sales-register')}
        onOpenStatistics={() => handleOpenModal('statistics')}
        onOpenManageTeam={() => handleOpenModal('manage-team')}
        onOpenRolePowers={() => handleOpenModal('role-powers')}
        onOpenLogHistory={() => handleOpenModal('log-history')}
        onOpenConnectivitySettings={() => handleOpenModal('connectivity-settings')}

        // Inventory Props
        showSearch={activeView === 'inventory'}
        isSearchOpen={isSearchOpen}
        searchTerm={searchTerm}
        onSearchToggle={toggleSearch}
        onSearchChange={(e) => setSearchTerm(e.target.value)}
        onDownloadPDF={handleDownloadPDF}
        onDownloadExcel={handleDownloadExcel}

        // Invoices Props
        isInvoiceSearchOpen={isInvoiceSearchOpen}
        invoiceSearchTerm={invoiceSearchTerm}
        onInvoiceSearchToggle={toggleInvoiceSearch}
        onInvoiceSearchChange={(e) => setInvoiceSearchTerm(e.target.value)}
        invoiceSortOption={invoiceSortOption}
        onInvoiceSortChange={setInvoiceSortOption}
      />
      )}

      <AuthModal
        isOpen={activeModal === 'auth'}
        onClose={handleCloseModal}
        onOpenProfile={() => handleOpenModal('profile')}
      />
      <ProfileModal
        isOpen={activeModal === 'profile'}
        onClose={handleCloseModal}
      />
      <ManageProductsModal isOpen={activeModal === 'manage-products' && canManageProducts} onClose={handleCloseModal} />
      <TransactionModal
        isOpen={activeModal === 'purchase'}
        onClose={handleCloseModal}
        type="purchase"
        onAddNewProduct={canManageProducts ? () => setShowProductManagerOverlay(true) : undefined}
      />
      <TransactionModal
        isOpen={activeModal === 'sales'}
        onClose={handleCloseModal}
        type="sales"
        onAddNewProduct={canManageProducts ? () => setShowProductManagerOverlay(true) : undefined}
      />
      <ProductLedgerModal
        isOpen={activeModal === 'ledger'}
        onClose={handleCloseModal}
        initialProductId={ledgerProductId}
        onViewTransaction={(transaction, type) => {
          if (type === 'Purchase') {
            setSelectedInvoice(transaction);
            setActiveModal('view-purchase');
          } else if (type === 'Sale') {
            setSelectedInvoice(transaction);
            setActiveModal('view-sales');
          }
        }}
      />
      <SalesOrderModal
        isOpen={activeModal === 'sales-order'}
        onClose={() => { handleCloseModal(); setSelectedOrder(null); }}
        order={selectedOrder}
      />
      <StatisticsModal isOpen={activeModal === 'statistics'} onClose={handleCloseModal} />
      <ManageTeamModal isOpen={activeModal === 'manage-team'} onClose={handleCloseModal} />
      <RolePowersModal isOpen={activeModal === 'role-powers'} onClose={handleCloseModal} />
      <LogHistoryModal
        isOpen={activeModal === 'log-history'}
        onClose={handleCloseModal}
        onViewTransaction={(transaction, type) => {
          if (type === 'Purchase') {
            setSelectedInvoice(transaction);
            setReturnModal('log-history');
            setActiveModal('view-purchase');
          } else if (type === 'Sale') {
            setSelectedInvoice(transaction);
            setReturnModal('log-history');
            setActiveModal('view-sales');
          }
        }}
      />
      <ConnectivitySettingsModal isOpen={activeModal === 'connectivity-settings'} onClose={handleCloseModal} />

      {/* ... Register Modals ... */}
      <PurchaseRegisterModal
        isOpen={activeModal === 'purchase-register'}
        onClose={handleCloseModal}
        onEditInvoice={(inv) => {
          setSelectedInvoice(inv);
          setReturnModal('purchase-register');
          setActiveModal('edit-purchase');
        }}
        onViewInvoice={(inv) => {
          setSelectedInvoice(inv);
          setReturnModal('purchase-register');
          setActiveModal('view-purchase');
        }}
      />
      <SalesRegisterModal
        isOpen={activeModal === 'sales-register'}
        onClose={handleCloseModal}
        onEditVoucher={(v) => {
          setSelectedInvoice(v);
          setReturnModal('sales-register');
          setActiveModal('edit-sales');
        }}
        onViewVoucher={(v) => {
          setSelectedInvoice(v);
          setReturnModal('sales-register');
          setActiveModal('view-sales');
        }}
      />

      <div className={activeView === 'inventory' ? 'container' : 'container container-full'}>
        {shared && (
          <div style={{
            margin: '10px 0', padding: '10px 12px', borderRadius: '8px',
            background: '#fef3c7', border: '1px solid #fde68a', color: '#92400e',
            fontSize: '0.85rem', fontWeight: 600,
          }}>
            Read-only workspace — log in to add purchases, sales or products.
          </div>
        )}
        {!shared && currentUser && !roleId && (
          <div style={{
            margin: '10px 0', padding: '10px 12px', borderRadius: '8px',
            background: '#e0e7ff', border: '1px solid #c7d2fe', color: '#3730a3',
            fontSize: '0.85rem', fontWeight: 600,
          }}>
            This account has no role yet. Ask the site owner to add you in Manage Team / Users.
          </div>
        )}
        {activeView === 'inventory' && (
          <div id="inventory-overview">
            {searchTerm.trim() && filteredProducts.length > 0 && (
              <div className="search-next-prompt">
                <div className="search-next-text">
                  <strong>{filteredProducts.length} product(s)</strong> match “{searchTerm.trim()}”.
                  Want to add more filters on top of this search?
                </div>
                <div className="search-next-actions">
                  <button type="button" className="search-next-add" onClick={pinSearch}>
                    Yes, add another list
                  </button>
                  <button type="button" className="search-next-done" onClick={() => setSearchTerm("")}>
                    No, done
                  </button>
                </div>
              </div>
            )}

            {searchLayers.length === 0 ? (
              <InventoryView
                isActive={true}
                data={filteredProducts}
                totalStock={totalStock}
                onRowClick={openLedgerForProduct}
              />
            ) : (
              <>
                {searchLayers.map(layer => (
                  <ProductSearchGroup
                    key={layer.key}
                    label={`Search: ${layer.term}`}
                    products={productsInLayer(layer)}
                    onRemove={() => removeSearchLayer(layer.key)}
                    onRowClick={openLedgerForProduct}
                  />
                ))}
                {searchTerm.trim() && (
                  <ProductSearchGroup
                    label={`Search: ${searchTerm.trim()} (new)`}
                    products={filteredProducts}
                    onRemove={() => setSearchTerm("")}
                    onRowClick={openLedgerForProduct}
                  />
                )}
              </>
            )}

            {anyQuickAction && (
              <>
                {showQuickActions && (
                  <div className="qa-backdrop" onClick={() => setShowQuickActions(false)} />
                )}

                {showQuickActions && (
                  <div className="qa-panel" role="menu" aria-label="Quick actions">
                    <div className="qa-panel-title">Quick actions</div>
                    {can('purchase.create') && (
                      <button type="button" role="menuitem" className="qa-item"
                        onClick={() => runQuickAction(() => handleOpenModal('purchase'))}>
                        <span className="qa-item-icon qa-blue"><FaCartPlus size={15} /></span>
                        <span className="qa-item-text"><strong>Purchase Invoice</strong><small>Book stock in</small></span>
                      </button>
                    )}
                    {can('sales.create') && (
                      <button type="button" role="menuitem" className="qa-item"
                        onClick={() => runQuickAction(() => handleOpenModal('sales'))}>
                        <span className="qa-item-icon qa-green"><FaFileInvoice size={15} /></span>
                        <span className="qa-item-text"><strong>Sales Voucher</strong><small>Book stock out</small></span>
                      </button>
                    )}
                    {can('sales.onDemand') && (
                      <button type="button" role="menuitem" className="qa-item"
                        onClick={() => runQuickAction(handleAccessSalesOnDemand)}>
                        <span className="qa-item-icon qa-amber"><FaBolt size={15} /></span>
                        <span className="qa-item-text"><strong>Sales on Demand</strong><small>Take a live order</small></span>
                      </button>
                    )}
                    {canManageProducts && (
                      <button type="button" role="menuitem" className="qa-item"
                        onClick={() => runQuickAction(() => handleOpenModal('manage-products'))}>
                        <span className="qa-item-icon qa-violet"><FaBoxOpen size={15} /></span>
                        <span className="qa-item-text"><strong>Manage Products</strong><small>Add or edit the catalogue</small></span>
                      </button>
                    )}
                    {can('reports.invoices') && (
                      <button type="button" role="menuitem" className="qa-item"
                        onClick={() => runQuickAction(() => setActiveView('invoices'))}>
                        <span className="qa-item-icon qa-cyan"><FaListAlt size={15} /></span>
                        <span className="qa-item-text"><strong>All Invoices Details</strong><small>Purchase and sales history</small></span>
                      </button>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  className={`qa-fab ${showQuickActions ? 'qa-fab-open' : ''}`}
                  onClick={() => setShowQuickActions(v => !v)}
                  aria-label={showQuickActions ? 'Close quick actions' : 'Show quick actions'}
                  aria-expanded={showQuickActions}
                  title="Quick actions"
                >
                  {showQuickActions ? <FaTimes size={20} /> : <FaBolt size={20} />}
                </button>
              </>
            )}
          </div>
        )}

        {activeView === 'invoices' && (
          <div id="all-invoices-details">
            <InvoicesView
              isActive={true}
              searchTerm={invoiceSearchTerm}
              sortOption={invoiceSortOption}
              onEditInvoice={(inv) => {
                if (inv.type === 'Purchase') {
                  setSelectedInvoice(inv);
                  setActiveModal('edit-purchase');
                } else if (inv.type === 'Sale') {
                  setSelectedInvoice(inv);
                  setActiveModal('edit-sales');
                } else {
                  showMessageBox("Info", "Editing Sales Vouchers not yet implemented.");
                }
              }}
              onViewInvoice={(inv) => {
                if (inv.type === 'Purchase') {
                  setSelectedInvoice(inv);
                  setActiveModal('view-purchase');
                } else if (inv.type === 'Sale') {
                  setSelectedInvoice(inv);
                  setActiveModal('view-sales');
                } else {
                  showMessageBox("Info", "Viewing this voucher type is not supported.");
                }
              }}
            />
          </div>
        )}

        {activeView === 'sales-on-demand' && (
          <SalesOnDemandView
            isActive={true}
            onBack={() => setActiveView('inventory')}
            onOpenSalesOrder={() => { setSelectedOrder(null); handleOpenModal('sales-order'); }}
            onEditOrder={(order) => { setSelectedOrder(order); handleOpenModal('sales-order'); }}
          />
        )}

        {activeView === 'special-priority-products' && (
          <SpecialPriorityProductsView
            isActive={true}
            onBack={() => setActiveView('inventory')}
          />
        )}
      </div>

      {
        selectedInvoice && (
          <EditPurchaseModal
            isOpen={activeModal === 'edit-purchase' || activeModal === 'view-purchase'}
            onClose={() => { handleCloseModal(); setSelectedInvoice(null); }}
            invoiceToEdit={selectedInvoice}
            onAddNewProduct={canManageProducts ? () => setShowProductManagerOverlay(true) : undefined}
            isReadOnly={activeModal === 'view-purchase'}
          />
        )
      }
      {
        selectedInvoice && (
          <EditSalesModal
            isOpen={activeModal === 'edit-sales' || activeModal === 'view-sales'}
            onClose={() => { handleCloseModal(); setSelectedInvoice(null); }}
            voucherToEdit={selectedInvoice}
            onAddNewProduct={canManageProducts ? () => setShowProductManagerOverlay(true) : undefined}
            isReadOnly={activeModal === 'view-sales'}
          />
        )
      }

      {/* Overlay Product Manager */}
      {showProductManagerOverlay && canManageProducts && (
        <ManageProductsModal
          isOpen={true}
          onClose={() => setShowProductManagerOverlay(false)}
          isOverlay={true}
          autoCloseOnAdd={true}
        />
      )}

    </div>
  );
}
