// ============================================================================
// dateFormat.js — Shared DD/MM/YYYY date formatting for OTACCOUNTS
// ============================================================================
// Always formats dates as DD/MM/YYYY (e.g. 01/12/2026) regardless of the
// browser's OS locale, avoiding US MM/DD/YYYY confusion.
// Bare YYYY-MM-DD strings are parsed directly so timezones never shift the day.
// ============================================================================

const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(n) {
    return String(n).padStart(2, "0");
}

export function parseDateValue(value) {
    if (!value) return null;
    if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value;
    }
    const str = String(value).trim();
    if (!str) return null;
    const match = ISO_DAY_RE.exec(str);
    if (match) {
        const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Formats a date string / ISO timestamp / Date into DD/MM/YYYY.
 * Returns `fallback` (default "—") when empty or invalid.
 */
export function formatDateDDMMYYYY(value, fallback = "—") {
    if (!value) return fallback;
    const str = String(value).trim();
    const match = ISO_DAY_RE.exec(str);
    if (match) {
        return `${match[3]}/${match[2]}/${match[1]}`;
    }
    const d = parseDateValue(value);
    if (!d) return str || fallback;
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * Formats the time portion of a timestamp using local 12-hour clock.
 */
export function formatTimeShort(value, fallback = "") {
    if (!value) return fallback;
    const str = String(value).trim();
    if (ISO_DAY_RE.test(str)) return fallback;
    const d = parseDateValue(value);
    if (!d) return fallback;
    return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

/**
 * Formats a timestamp into "DD/MM/YYYY h:mm:ss AM/PM".
 */
export function formatDateTimeDDMMYYYY(value, fallback = "—") {
    if (!value) return fallback;
    const d = parseDateValue(value);
    if (!d) return String(value).trim() || fallback;
    const datePart = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
    const timePart = formatTimeShort(value);
    return timePart ? `${datePart} ${timePart}` : datePart;
}

/**
 * Converts a date value to YYYY-MM-DD for reliable range filtering.
 */
export function toISODateKey(value) {
    if (!value) return "";
    const str = String(value).trim();
    if (ISO_DAY_RE.test(str)) return str;
    const d = parseDateValue(value);
    if (!d) return str.slice(0, 10);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
