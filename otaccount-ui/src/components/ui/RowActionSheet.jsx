import { FaTimes } from "react-icons/fa";

/**
 * Bottom action sheet used by the long-press gesture on list rows.
 * Renders only the actions handed in; each closes the sheet before running, so a
 * confirmation box (password prompt) never stacks behind the menu.
 */
export default function RowActionSheet({ open, title, subtitle, actions = [], onClose }) {
    if (!open) return null;

    return (
        <div className="ras-backdrop" onClick={onClose}>
            <div
                className="ras-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="Row actions"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="ras-head">
                    <div className="ras-head-text">
                        <strong>{title}</strong>
                        {subtitle ? <span>{subtitle}</span> : null}
                    </div>
                    <button
                        type="button"
                        className="rpt-icon-btn"
                        style={{ width: 32, height: 32, borderRadius: 9, boxShadow: "none" }}
                        onClick={onClose}
                        aria-label="Close actions"
                    >
                        <FaTimes size={12} />
                    </button>
                </div>

                <div className="ras-actions">
                    {actions.map((action) => (
                        <button
                            key={action.label}
                            type="button"
                            className={`ras-action${action.danger ? " danger" : ""}`}
                            onClick={() => {
                                onClose();
                                action.onClick();
                            }}
                        >
                            <span className="ras-action-icon">{action.icon}</span>
                            <span>{action.label}</span>
                        </button>
                    ))}
                </div>

                <button type="button" className="ras-cancel" onClick={onClose}>
                    Cancel
                </button>
            </div>
        </div>
    );
}
