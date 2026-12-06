import { useState, useMemo, useEffect } from "react";
import Header from "./components/Header";
import InventoryView from "./components/views/InventoryView";
import InvoicesView from "./components/views/InvoicesView";
import SalesOnDemandView from "./components/views/SalesOnDemandView";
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
import InventoryFilterBar from "./components/inventory/InventoryFilterBar";
import { applyFilters } from "./connectivity/inventoryFilters";

import EditPurchaseModal from "./components/modals/EditPurchaseModal";
import PurchaseRegisterModal from "./components/modals/PurchaseRegisterModal";
import SalesRegisterModal from "./components/modals/SalesRegisterModal";
import EditSalesModal from "./components/modals/EditSalesModal";
import PasswordModal from "./components/modals/PasswordModal";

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
  const [showQuickActions, setShowQuickActions] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);

  // Inventory Search State
  const [searchTerm, setSearchTerm] = useState("");
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  // Unlimited multi-filter state: { mode: 'and'|'or', rows: [...] }
  const [inventoryFilters, setInventoryFilters] = useState({ mode: "and", rows: [] });

  // Invoices Search & Sort State
  const [invoiceSearchTerm, setInvoiceSearchTerm] = useState("");
  const [invoiceSortOption, setInvoiceSortOption] = useState("dateDesc");
  const [isInvoiceSearchOpen, setIsInvoiceSearchOpen] = useState(false);

  // Ledger Product State
  const [ledgerProductId, setLedgerProductId] = useState(null);

  // Derived filtered products: header search first, then the multi-filter set
  const filteredProducts = useMemo(() => {
    if (!products) return [];
    const term = String(searchTerm || "").trim().toLowerCase();
    const searched = term
      ? products.filter(p => String(p.name || "").toLowerCase().includes(term)
        || String(p.sku || "").toLowerCase().includes(term)
        || String(p.id || "").toLowerCase().includes(term))
      : products;
    return [...applyFilters(searched, inventoryFilters)].sort((a, b) => (Number(b.stock) || 0) - (Number(a.stock) || 0));
  }, [products, searchTerm, inventoryFilters]);

  const totalStock = filteredProducts.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);

  // Shopify is the live source: pull the website's current names, prices, photos and
  // stock when the app opens and once a minute while it is visible. The server also
  // mirrors on its own timer and throttles these calls, so this is cheap and it keeps
  // a phone that was left on all day in step with edits made anywhere else.
  useEffect(() => {
    if (!currentUser) return undefined;
    const pull = () => {
      if (!document.hidden) window.OT?.connectivity?.sync?.().catch(() => {});
    };
    const first = setTimeout(pull, 2000);
    const timer = setInterval(pull, 60000);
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
    setActiveModal(null);
    setLedgerProductId(null);
  }

  function toggleSearch() {
    const next = !isSearchOpen;
    setIsSearchOpen(next);
    if (!next) {
      setSearchTerm("");
      setInventoryFilters({ mode: "and", rows: [] });
    }
  }

  function toggleInvoiceSearch() {
    setIsInvoiceSearchOpen(!isInvoiceSearchOpen);
    if (isInvoiceSearchOpen) setInvoiceSearchTerm("");
  }

  function handleAccessSalesOnDemand() {
    setIsPasswordModalOpen(true);
  }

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
      <Header
        activeView={activeView}
        onBack={() => setActiveView('inventory')}
        onOpenAuth={() => setActiveModal('auth')}
        onOpenProfile={() => handleOpenModal('profile')}
        onOpenManageProducts={() => handleOpenModal('manage-products')}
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
      <LogHistoryModal isOpen={activeModal === 'log-history'} onClose={handleCloseModal} />
      <ConnectivitySettingsModal isOpen={activeModal === 'connectivity-settings'} onClose={handleCloseModal} />

      {/* ... Register Modals ... */}
      <PurchaseRegisterModal
        isOpen={activeModal === 'purchase-register'}
        onClose={handleCloseModal}
        onEditInvoice={(inv) => {
          setSelectedInvoice(inv);
          setActiveModal('edit-purchase');
        }}
        onViewInvoice={(inv) => {
          setSelectedInvoice(inv);
          setActiveModal('view-purchase');
        }}
      />
      <SalesRegisterModal
        isOpen={activeModal === 'sales-register'}
        onClose={handleCloseModal}
        onEditVoucher={(v) => {
          setSelectedInvoice(v);
          setActiveModal('edit-sales');
        }}
        onViewVoucher={(v) => {
          setSelectedInvoice(v);
          setActiveModal('view-sales');
        }}
      />

      <PasswordModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        onSubmit={(password, callback) => {
          if (password === 'talha') {
            callback(true);
            setActiveView('sales-on-demand');
          } else {
            callback(false);
          }
        }}
      />

      <div className="container">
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
            {isSearchOpen && (
              <InventoryFilterBar
                filtered={filteredProducts}
                filters={inventoryFilters}
                onChange={setInventoryFilters}
                totalQty={totalStock}
              />
            )}
            <InventoryView
              isActive={true}
              data={filteredProducts}
              totalStock={totalStock}
              onRowClick={can('reports.ledger') ? (productId) => {
                setLedgerProductId(productId);
                handleOpenModal('ledger');
              } : undefined}
            />

            <div style={{ marginTop: '20px', marginBottom: '20px' }}>
              {anyQuickAction && (
                <button
                  className="btn btn-secondary"
                  onClick={() => setShowQuickActions(!showQuickActions)}
                  style={{ width: '100%', marginBottom: '10px' }}
                >
                  {showQuickActions ? 'Hide Quick Actions' : 'Show Quick Actions'}
                </button>
              )}

              {showQuickActions && (
                <div className="main-actions" style={{ padding: '15px', backgroundColor: '#f9f9f9', borderRadius: '8px', border: '1px solid #ddd' }}>
                  {can('purchase.create') && <button className="btn" onClick={() => handleOpenModal('purchase')}>Purchase Invoice</button>}
                  {can('sales.create') && <button className="btn" onClick={() => handleOpenModal('sales')}>Sales Voucher</button>}
                  {can('sales.onDemand') && <button className="btn" onClick={handleAccessSalesOnDemand}>Sales on Demand</button>}
                  {canManageProducts && <button className="btn btn-secondary" onClick={() => handleOpenModal('manage-products')}>Manage Products</button>}
                  {can('reports.invoices') && <button className="btn btn-secondary" onClick={() => setActiveView('invoices')}>All Invoices Details</button>}
                </div>
              )}
            </div>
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
            onOpenSalesOrder={() => { setSelectedOrder(null); handleOpenModal('sales-order'); }}
            onEditOrder={(order) => { setSelectedOrder(order); handleOpenModal('sales-order'); }}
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
