import React, { useState, useMemo, useEffect } from "react";
import { useData } from "../../context/DataContext";
import { FaCalendarAlt, FaCheckSquare, FaRegSquare, FaArrowLeft, FaPlus, FaBoxes, FaListUl, FaAlignLeft } from "react-icons/fa";
import DateFilterModal from "../modals/DateFilterModal";
import { db } from "../../firebase";
import { doc, updateDoc } from "firebase/firestore";
import { formatDateDDMMYYYY } from "../../utils/dateFormat";

const getQuantities = (order) => {
    let total = 0;
    let delivered = 0;
    order.items?.forEach(item => {
        total += (Number(item.quantity) || 0);
        delivered += (Number(item.delivered) || 0);
    });
    return { total, delivered, remaining: total - delivered };
};

function StatusCheckboxes({ status, completedStatuses }) {
    const steps = [
        { val: 0, label: 'Packed' },
        { val: 33, label: 'Shipped' },
        { val: 66, label: 'Delivered' },
        { val: 100, label: 'Cash Recvd' }
    ];

    return (
        <div style={{ display: 'flex', gap: '5px' }}>
            {steps.map(step => {
                const isChecked = completedStatuses
                    ? completedStatuses.includes(step.label)
                    : (status !== undefined && status >= step.val);
                return (
                    <div key={step.label} style={{
                        width: '12px',
                        height: '12px',
                        borderRadius: '2px',
                        border: '1px solid #ddd',
                        backgroundColor: isChecked ? '#28a745' : '#eee',
                        display: 'inline-block'
                    }} title={step.label} />
                );
            })}
        </div>
    );
}

function CompletionPromptModal({ isOpen, onClose, onConfirm }) {
    if (!isOpen) return null;
    return (
        <div className="modal-overlay" style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1200
        }}>
            <div style={{
                backgroundColor: 'white', padding: '25px', borderRadius: '12px',
                width: '100%', maxWidth: '450px', boxShadow: '0 8px 30px rgba(0,0,0,0.2)',
                textAlign: 'center'
            }}>
                <h3 style={{ color: '#d9534f', marginBottom: '15px' }}>Order Not Finished</h3>
                <p style={{ fontSize: '1.1em', color: '#555', marginBottom: '20px' }}>
                    The order is not completed. Why are you marking it completed?
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <button
                        onClick={() => onConfirm('Cancelled')}
                        style={{ padding: '12px', backgroundColor: '#f0ad4e', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                    >
                        1. Cancelled
                    </button>
                    <button
                        onClick={() => onConfirm('Disputed')}
                        style={{ padding: '12px', backgroundColor: '#d9534f', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 'bold' }}
                    >
                        2. Disputed
                    </button>
                    <button
                        onClick={onClose}
                        style={{ padding: '10px', backgroundColor: '#eee', color: '#333', border: 'none', borderRadius: '6px', cursor: 'pointer', marginTop: '10px' }}
                    >
                        Close without saving
                    </button>
                </div>
            </div>
        </div>
    );
}

export default function SalesOnDemandView({ isActive, onOpenSalesOrder, onEditOrder, onBack }) {
    const { salesOrders, appId, ownerId, products } = useData();

    const [showDetails, setShowDetails] = useState(false);
    const [dateFilter, setDateFilter] = useState({ type: 'all', value: null }); // type: 'all', 'today', 'single', 'range'
    const [activeDateModal, setActiveDateModal] = useState(null); // 'single', 'range'
    const [showDateMenu, setShowDateMenu] = useState(false);
    const [activeTab, setActiveTab] = useState('Pending'); // 'Pending', 'Completed'
    const [showCompletionModal, setShowCompletionModal] = useState(null); // will hold the order object

    useEffect(() => {
        function handleKeyDown(e) {
            if (!isActive) return;
            if (e.key === 'F2') {
                if (e.altKey) {
                    setActiveDateModal('range');
                } else {
                    setActiveDateModal('single');
                }
            }
        }
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isActive]);

    const filteredOrders = useMemo(() => {
        if (!salesOrders) return [];
        let filtered = [...salesOrders];

        // Filter by Tab
        if (activeTab === 'Pending') {
            filtered = filtered.filter(o => !o.isCompleted);
        } else if (activeTab === 'Completed') {
            filtered = filtered.filter(o => o.isCompleted && (o.completionStatus === 'Completed' || !o.completionStatus));
        } else if (activeTab === 'Cancelled') {
            filtered = filtered.filter(o => o.isCompleted && o.completionStatus === 'Cancelled');
        } else if (activeTab === 'Disputed') {
            filtered = filtered.filter(o => o.isCompleted && o.completionStatus === 'Disputed');
        }

        const today = new Date().toISOString().split('T')[0];

        if (dateFilter.type === 'today') {
            filtered = filtered.filter(o => o.date && o.date.startsWith(today));
        } else if (dateFilter.type === 'single') {
            filtered = filtered.filter(o => o.date && o.date.startsWith(dateFilter.value));
        } else if (dateFilter.type === 'range') {
            const start = dateFilter.value.start;
            const end = dateFilter.value.end;
            filtered = filtered.filter(o => {
                const d = o.date ? o.date.split('T')[0] : "";
                return d >= start && d <= end;
            });
        }

        return filtered.sort((a, b) => new Date(b.date) - new Date(a.date));
    }, [salesOrders, dateFilter, activeTab]);


    const totalQuantity = useMemo(() => {
        return filteredOrders.reduce((sum, order) => {
            const { total } = getQuantities(order);
            return sum + total;
        }, 0);
    }, [filteredOrders]);

    const isOrderFullyGreen = (order) => {
        const requiredSteps = ['Packed', 'Shipped', 'Delivered', 'Cash Recvd'];
        const completed = order.completedStatuses || [];
        // Legacy check for statusPercent
        if (completed.length === 0 && order.statusPercent === 100) return true;
        return requiredSteps.every(step => completed.includes(step));
    };

    const handleMarkCompleted = async (order, completionStatus = 'Completed') => {
        if (!appId || !ownerId) return;
        try {
            const orderRef = doc(db, `artifacts/${appId}/users/${ownerId}/salesOrders`, order.id);
            await updateDoc(orderRef, {
                isCompleted: true,
                completionStatus: completionStatus,
                completedAt: new Date().toISOString()
            });
            setShowCompletionModal(null);
        } catch (error) {
            console.error("Error marking order as completed:", error);
            alert("Failed to update status. Please try again.");
        }
    };

    const handleUndoCompletion = async (order) => {
        if (!appId || !ownerId) return;
        try {
            const orderRef = doc(db, `artifacts/${appId}/users/${ownerId}/salesOrders`, order.id);
            await updateDoc(orderRef, {
                isCompleted: false,
                completionStatus: null,
                completedAt: null
            });
        } catch (error) {
            console.error("Error undoing completion:", error);
        }
    };

    const onMarkCompletedClick = (e, order) => {
        e.stopPropagation();
        if (order.isCompleted) {
            handleUndoCompletion(order);
            return;
        }

        if (isOrderFullyGreen(order)) {
            handleMarkCompleted(order, 'Completed');
        } else {
            setShowCompletionModal(order);
        }
    };


    return (
        <div className="od-register" onClick={() => setShowDateMenu(false)}>
            <div className="od-topbar">
                <div className="od-left">
                    <button type="button" className="od-icon-btn od-back" onClick={onBack} title="Back to dashboard" aria-label="Back to dashboard">
                        <FaArrowLeft size={14} />
                    </button>
                    <div className="od-tabs" role="tablist" aria-label="Order status">
                        {[
                            { key: 'Pending', label: 'Pending' },
                            { key: 'Completed', label: 'Completed Orders' },
                            { key: 'Cancelled', label: 'Cancelled' },
                            { key: 'Disputed', label: 'Disputed' },
                        ].map(tab => (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.key}
                                data-tab={tab.key}
                                className={`od-tab ${activeTab === tab.key ? 'on' : ''}`}
                                onClick={() => setActiveTab(tab.key)}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                    <span className="od-total" title="Total quantity in this view"><FaBoxes size={11} /> Qty {totalQuantity}</span>
                </div>

                <div className="od-center">
                    <button type="button" className="od-new" onClick={onOpenSalesOrder} title="New Sales Order" aria-label="New Sales Order">
                        <FaPlus size={16} />
                    </button>
                </div>

                <div className="od-right">
                    <span className="od-date-label">
                        {dateFilter.type !== 'all' && (
                            dateFilter.type === 'today' ? 'Today'
                                : dateFilter.type === 'single' ? dateFilter.value
                                    : `${dateFilter.value?.start} – ${dateFilter.value?.end}`
                        )}
                    </span>
                    <div className="od-date-wrap">
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setShowDateMenu(!showDateMenu); }}
                            className="od-icon-btn"
                            title="Date filter"
                            aria-label="Date filter"
                        >
                            <FaCalendarAlt size={14} />
                        </button>
                        {showDateMenu && (
                            <div className="od-date-menu">
                                <button type="button" onClick={() => setDateFilter({ type: 'today', value: null })}>Today</button>
                                <button type="button" onClick={() => setActiveDateModal('single')}>Change Date (F2)</button>
                                <button type="button" onClick={() => setActiveDateModal('range')}>Change Period (Alt+F2)</button>
                                <button type="button" className="show-all" onClick={() => setDateFilter({ type: 'all', value: null })}>Show All</button>
                            </div>
                        )}
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowDetails(!showDetails)}
                        className={`od-icon-btn ${showDetails ? 'on' : ''}`}
                        title={showDetails ? 'Hide item details' : 'Show item details'}
                        aria-label={showDetails ? 'Hide item details' : 'Show item details'}
                        aria-pressed={showDetails}
                    >
                        {showDetails ? <FaListUl size={13} /> : <FaAlignLeft size={13} />}
                    </button>
                </div>
            </div>

            <div className="od-scroll">
                <div className="od-table-card">
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                        <tr style={{ borderBottom: '2px solid #ddd', color: '#8b5e3c', textAlign: 'left' }}>
                            <th style={{ padding: '12px', width: '40px' }}>Done</th>
                            <th style={{ padding: '12px' }}>Date</th>
                            <th style={{ padding: '12px' }}>Order No</th>
                            <th style={{ padding: '12px' }}>Customer</th>
                            <th style={{ padding: '12px', textAlign: 'right' }}>Qty</th>
                            <th style={{ padding: '12px', textAlign: 'right' }}>Delivered</th>
                            <th style={{ padding: '12px', textAlign: 'right' }}>Remaining</th>
                            <th style={{ padding: '12px' }}>Status</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredOrders && filteredOrders.length > 0 ? (
                            filteredOrders.map((order, idx) => {
                                const { total, delivered, remaining } = getQuantities(order);
                                const soNo = order.id ? `SO-${order.id.substr(0, 6).toUpperCase()}` : '-';

                                return (
                                    <React.Fragment key={order.id || idx}>
                                        <tr
                                            style={{ borderBottom: showDetails ? 'none' : '1px solid #eee', transition: 'background-color 0.2s', cursor: 'pointer', backgroundColor: '#fff' }}
                                            onClick={() => onEditOrder && onEditOrder(order)}
                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#f8f9fa'}
                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#fff'}
                                        >
                                            <td style={{ padding: '12px', textAlign: 'center' }} onClick={(e) => onMarkCompletedClick(e, order)}>
                                                {order.isCompleted ? (
                                                    <FaCheckSquare color="#28a745" size={18} />
                                                ) : (
                                                    <FaRegSquare color="#ddd" size={18} />
                                                )}
                                            </td>
                                            <td style={{ padding: '12px' }}>{formatDateDDMMYYYY(order.date)}</td>
                                            <td style={{ padding: '12px' }}>{soNo}</td>
                                            <td style={{ padding: '12px' }}>{order.customerDetails?.name || order.customerId || 'Unknown'}</td>
                                            <td style={{ padding: '12px', textAlign: 'right', fontWeight: 'bold' }}>{total}</td>
                                            <td style={{ padding: '12px', textAlign: 'right' }}>{delivered}</td>
                                            <td style={{ padding: '12px', textAlign: 'right', color: remaining > 0 ? 'orange' : 'green' }}>{remaining}</td>
                                            <td style={{ padding: '12px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <StatusCheckboxes status={order.statusPercent} completedStatuses={order.completedStatuses} orderId={order.id} />
                                                    {order.completionStatus && order.completionStatus !== 'Completed' && (
                                                        <span style={{
                                                            fontSize: '0.75em',
                                                            backgroundColor: order.completionStatus === 'Cancelled' ? '#f0ad4e' : '#d9534f',
                                                            color: 'white',
                                                            padding: '2px 6px',
                                                            borderRadius: '10px',
                                                            fontWeight: 'bold'
                                                        }}>
                                                            {order.completionStatus}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                        {showDetails && (
                                            <tr style={{ borderBottom: '1px solid #eee', backgroundColor: '#fdfdfd' }}>
                                                <td colSpan="8" style={{ padding: '0 20px 20px 20px' }}>
                                                    <div style={{ padding: '10px', backgroundColor: '#fff', border: '1px solid #eee', borderRadius: '6px' }}>
                                                        <table style={{ width: '100%', fontSize: '0.9em' }}>
                                                            <thead>
                                                                <tr style={{ color: '#666', borderBottom: '1px solid #eee' }}>
                                                                    <th style={{ textAlign: 'left', padding: '5px' }}>Product</th>
                                                                    <th style={{ textAlign: 'center', padding: '5px' }}>Qty</th>
                                                                    <th style={{ textAlign: 'center', padding: '5px' }}>Delivered</th>
                                                                    <th style={{ textAlign: 'center', padding: '5px' }}>Remaining</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {order.items?.map((item, i) => {
                                                                    const iQty = Number(item.quantity) || 0;
                                                                    const iDel = Number(item.delivered) || 0;
                                                                    const iRem = iQty - iDel;
                                                                    const product = products?.find(p => p.id === item.productId);
                                                                    return (
                                                                        <tr key={i}>
                                                                            <td style={{ padding: '5px' }}>{product ? product.name : (item.description || "Item " + (i + 1))}</td>
                                                                            <td style={{ textAlign: 'center', padding: '5px' }}>{iQty}</td>
                                                                            <td style={{ textAlign: 'center', padding: '5px' }}>{iDel}</td>
                                                                            <td style={{ textAlign: 'center', padding: '5px', color: iRem > 0 ? 'red' : 'green' }}>{iRem}</td>
                                                                        </tr>
                                                                    );
                                                                })}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })
                        ) : (
                            <tr>
                                <td colSpan="8" style={{ padding: '30px', textAlign: 'center', color: '#888', fontStyle: 'italic' }}>
                                    No {activeTab.toLowerCase()} orders found matching the filter.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
                </div>
            </div>

            <CompletionPromptModal
                isOpen={!!showCompletionModal}
                onClose={() => setShowCompletionModal(null)}
                order={showCompletionModal}
                onConfirm={(status) => handleMarkCompleted(showCompletionModal, status)}
            />

            <DateFilterModal
                isOpen={!!activeDateModal}
                onClose={() => setActiveDateModal(null)}
                mode={activeDateModal}
                onApply={(filter) => {
                    setDateFilter({ type: filter.type, value: filter.type === 'single' ? filter.date : { start: filter.start, end: filter.end } });
                    setActiveDateModal(null);
                }}
            />
        </div>
    );
}

