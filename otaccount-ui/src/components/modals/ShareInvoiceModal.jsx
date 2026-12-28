import { useMemo, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { FaTimes, FaImage, FaLock, FaFilePdf, FaShareAlt, FaCheck } from "react-icons/fa";
import { usePermissions } from "../../context/PermissionsContext";
import { useMessageBox } from "../../context/MessageBoxContext";
import { invoiceImageSrc } from "../../connectivity/invoiceImages";
import { formatDateDDMMYYYY } from "../../utils/dateFormat";

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

/**
 * Share a purchase or sales voucher.
 * Two questions, exactly as asked:
 *   1. include slip images? -> pick thumbnails printed under the invoice
 *   2. quantities only, or the value too? -> gated by `invoices.shareValue`
 */
export default function ShareInvoiceModal({ open, onClose, invoice, kind = 'sales', products = [] }) {
    const { can } = usePermissions();
    const { showMessageBox } = useMessageBox();
    const canValue = can('invoices.shareValue');
    const [includeImages, setIncludeImages] = useState(true);
    const [selected, setSelected] = useState(null);      // Set of image ids; null = all
    const [withValue, setWithValue] = useState(false);
    const [busy, setBusy] = useState(false);

    const images = useMemo(() => (Array.isArray(invoice?.images) ? invoice.images : []), [invoice]);
    const chosen = useMemo(() => {
        if (!includeImages) return [];
        if (!selected) return images;
        return images.filter((img) => selected.has(img.id));
    }, [images, includeImages, selected]);

    const lines = useMemo(() => {
        return (invoice?.items || []).map((item) => {
            const product = products.find((p) => p.id === item.productId);
            const rate = Number(product?.price) || 0;
            const qty = Number(item.quantity) || 0;
            return {
                name: product?.name || item.productId || 'Item',
                qty,
                rate,
                amount: rate * qty,
            };
        });
    }, [invoice, products]);

    const totalValue = lines.reduce((sum, line) => sum + line.amount, 0);
    const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);

    if (!open || !invoice) return null;

    function toggleImage(id) {
        setSelected((current) => {
            const base = current ? new Set(current) : new Set(images.map((img) => img.id));
            if (base.has(id)) base.delete(id); else base.add(id);
            return base;
        });
    }

    async function imageDataUrls(entries) {
        const out = [];
        for (const entry of entries) {
            try {
                const res = await fetch(invoiceImageSrc(entry, { thumb: false }));
                if (!res.ok) continue;
                out.push(await blobToDataUrl(await res.blob()));
            } catch { /* a missing photo must not stop the invoice */ }
        }
        return out;
    }

    async function buildPdf() {
        const doc = new jsPDF();
        const label = kind === 'purchase' ? 'Purchase Voucher' : 'Sales Voucher';
        const party = kind === 'purchase' ? (invoice.refNo || '-') : (invoice.buyerName || '-');

        doc.setFontSize(16);
        doc.text(`${label} — ${party}`, 14, 18);
        doc.setFontSize(10);
        doc.text(`Date: ${formatDateDDMMYYYY(invoice.date, '-')}`, 14, 26);
        if (invoice.narration) {
            doc.text(String(invoice.narration).slice(0, 110), 14, 32);
        }

        const head = withValue && canValue
            ? [["Item", "Qty", "Rate", "Amount"]]
            : [["Item", "Qty"]];
        const body = lines.map((line) => withValue && canValue
            ? [line.name, line.qty, line.rate.toFixed(2), line.amount.toFixed(2)]
            : [line.name, line.qty]);

        const startY = invoice.narration ? 38 : 34;
        autoTable(doc, { startY, head, body, styles: { fontSize: 9 } });

        let y = (doc.lastAutoTable?.finalY || startY + 20) + 8;
        doc.setFontSize(10);
        doc.text(`Total quantity: ${totalQty}`, 14, y);
        if (withValue && canValue) {
            y += 6;
            doc.text(`Total value: ${totalValue.toFixed(2)}`, 14, y);
        }

        const photos = await imageDataUrls(chosen);
        if (photos.length) {
            y += 10;
            doc.setFontSize(9);
            doc.text("Slip images", 14, y);
            y += 4;
            const size = 42;
            const gap = 4;
            let x = 14;
            photos.forEach((dataUrl) => {
                if (x + size > 196) { x = 14; y += size + gap; }
                if (y + size > 288) { doc.addPage(); y = 16; x = 14; }
                try { doc.addImage(dataUrl, "JPEG", x, y, size, size); } catch { /* skip broken photo */ }
                x += size + gap;
            });
        }

        return doc;
    }

    async function handleShare() {
        setBusy(true);
        try {
            const doc = await buildPdf();
            const blob = doc.output("blob");
            const filename = `${kind === 'purchase' ? 'purchase' : 'sales'}-${(invoice.refNo || invoice.buyerName || 'voucher')}.pdf`.replace(/[^\w.-]+/g, "-");
            const file = new File([blob], filename, { type: "application/pdf" });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: filename });
            } else {
                downloadBlob(blob, filename);
                showMessageBox("PDF ready", "This browser cannot open a share sheet, so the invoice PDF was downloaded. Attach it in WhatsApp, email or send it to your courier.");
            }
            onClose();
        } catch (error) {
            showMessageBox("Share failed", error.message || "Could not build the invoice PDF.");
        } finally {
            setBusy(false);
        }
    }

    async function handleDownload() {
        setBusy(true);
        try {
            const doc = await buildPdf();
            const filename = `${kind === 'purchase' ? 'purchase' : 'sales'}-${(invoice.refNo || invoice.buyerName || 'voucher')}.pdf`.replace(/[^\w.-]+/g, "-");
            downloadBlob(doc.output("blob"), filename);
            onClose();
        } catch (error) {
            showMessageBox("Download failed", error.message || "Could not build the invoice PDF.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="share-backdrop" onClick={onClose}>
            <div className="share-card" role="dialog" aria-modal="true" aria-label="Share invoice" onClick={(e) => e.stopPropagation()}>
                <div className="share-head">
                    <div>
                        <strong>Share {kind === 'purchase' ? 'purchase' : 'sales'} voucher</strong>
                        <span>{kind === 'purchase' ? (invoice.refNo || '-') : (invoice.buyerName || '-')} · {formatDateDDMMYYYY(invoice.date, '')}</span>
                    </div>
                    <button type="button" className="rpt-icon-btn" style={{ width: 32, height: 32, borderRadius: 9, boxShadow: 'none' }} onClick={onClose} aria-label="Close">
                        <FaTimes size={12} />
                    </button>
                </div>

                {/* 1. images */}
                <div className="share-block">
                    <div className="share-block-title"><FaImage size={12} /> Include slip images?</div>
                    {images.length === 0 ? (
                        <p className="share-hint">No slip images were attached to this voucher.</p>
                    ) : (
                        <>
                            <div className="share-choice-row">
                                <button type="button" className={`share-chip ${includeImages ? 'on' : ''}`} onClick={() => setIncludeImages(true)}>Yes</button>
                                <button type="button" className={`share-chip ${!includeImages ? 'on' : ''}`} onClick={() => setIncludeImages(false)}>No</button>
                            </div>
                            {includeImages && (
                                <div className="share-thumbs">
                                    {images.map((img, index) => {
                                        const isOn = chosen.some((c) => c.id === img.id);
                                        return (
                                            <button
                                                type="button"
                                                key={img.id || index}
                                                className={`share-thumb ${isOn ? 'on' : ''}`}
                                                onClick={() => toggleImage(img.id)}
                                                title={`Slip ${index + 1}`}
                                            >
                                                <img src={invoiceImageSrc(img)} alt={`Slip ${index + 1}`} />
                                                {isOn && <span className="share-thumb-check"><FaCheck size={9} /></span>}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </>
                    )}
                </div>

                {/* 2. amounts */}
                <div className="share-block">
                    <div className="share-block-title">What should the recipient see?</div>
                    <div className="share-choice-col">
                        <button
                            type="button"
                            className={`share-option ${!withValue ? 'on' : ''}`}
                            onClick={() => setWithValue(false)}
                        >
                            <span>Quantity only</span>
                            <small>{totalQty} pcs</small>
                        </button>
                        <button
                            type="button"
                            className={`share-option ${withValue ? 'on' : ''} ${!canValue ? 'locked' : ''}`}
                            onClick={() => canValue && setWithValue(true)}
                            disabled={!canValue}
                            title={canValue ? 'Show rates and total value' : 'Your role cannot share values'}
                        >
                            <span>Quantity + value {!canValue && <FaLock size={10} />}</span>
                            <small>{canValue ? totalValue.toFixed(2) : 'Turned off for your role'}</small>
                        </button>
                    </div>
                </div>

                <div className="share-actions">
                    <button type="button" className="share-btn primary" onClick={handleShare} disabled={busy}>
                        <FaShareAlt size={13} /> {busy ? 'Preparing…' : 'Share PDF'}
                    </button>
                    <button type="button" className="share-btn" onClick={handleDownload} disabled={busy}>
                        <FaFilePdf size={13} /> Download
                    </button>
                </div>
            </div>
        </div>
    );
}
