/* ==========================================================================
   COMMISSION ACCOUNTS — Excel / CSV Bulk Import (Solution Centre Engine)
   --------------------------------------------------------------------------
   5-Stage Pipeline:
     1. Upload & Parse  — Mandatory Dealer selection + 4 import modes
     2. Solution Centre — Discrepancy Quarantine & Master Resolution
                          (Red: Duplicate Banned | Yellow: Repairable)
     3. Ready to Import — Green Signal queue ready to save & sync
     4. Import History  — Local log of past bulk imports
     5. Instructions    — Format guide & downloadable sample .xlsx files
   ========================================================================== */

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const num = (v, d = 0) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : d;
  const raw = String(v == null ? '' : v).replace(/[,*\s]/g, '').replace(/%$/, '').trim();
  if (!raw) return d;
  const n = Number(raw);
  return Number.isFinite(n) ? n : d;
};

const r2 = (n) => Math.round((num(n) + Number.EPSILON) * 100) / 100;
const normKey = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const normCol = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

function parsePct(v, fallback = 0) {
  if (v == null || v === '') return fallback;
  const raw = String(v).trim();
  if (raw.endsWith('%')) return r2(num(raw.slice(0, -1), fallback));
  const n = num(v, fallback);
  if (n > 0 && n < 1) return r2(n * 100);
  return r2(n);
}

function parseExcelDate(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date && !isNaN(v.getTime())) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && v > 20000 && v < 90000) {
    const ms = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    let yy = m[3];
    if (yy.length === 2) yy = (Number(yy) > 50 ? '19' : '20') + yy;
    const iso = `${yy}-${mm}-${dd}`;
    if (!isNaN(Date.parse(iso))) return iso;
  }
  const parsed = Date.parse(s);
  if (!isNaN(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return '';
}

const COL_ALIASES = {
  no: ['invno', 'invoiceno', 'invoicenumber', 'voucherno', 'vno', 'refno', 'referenceno', 'recno', 'payno', 'no', 'docno'],
  date: ['invdate', 'invoicedate', 'date', 'voucherdate', 'recdate', 'paydate', 'entrydate', 'txndate'],
  seller: ['seller', 'sellername', 'supplier', 'fromparty'],
  buyer: ['buyer', 'buyername', 'customer', 'purchaser', 'toparty'],
  dealer: ['dealer', 'dealername', 'broker'],
  party: ['party', 'partyname', 'paidto', 'receivedfrom', 'expense', 'expensehead', 'head'],
  item: ['description', 'item', 'itemname', 'product', 'material', 'particulars'],
  hsCode: ['hscode', 'hs', 'hsno'],
  qty: ['qty', 'quantity', 'weight', 'wt'],
  rate: ['rate', 'price', 'unitrate'],
  value: ['value', 'amount', 'subtotal', 'taxablevalue', 'basicamount'],
  stRate: ['strate', 'gstrate', 'gst', 'taxrate', 'tax', 'st'],
  stAmount: ['stamount', 'stamt', 'gstamount', 'gstamt', 'taxamount', 'taxamt'],
  commRate: ['comissionrate', 'commissionrate', 'commrate', 'commission', 'comm', 'comission'],
  dr: ['dr', 'debit', 'commreceivable', 'commissionreceivable', 'payment'],
  cr: ['cr', 'credit', 'receipt', 'received'],
  totalAmount: ['totalamount', 'grandtotal', 'total', 'netamount'],
  type: ['type', 'vouchertype', 'vtype'],
  account: ['account', 'bank', 'cashbank', 'bankcash', 'receivedin', 'paidfrom'],
  narration: ['narration', 'remarks', 'note', 'notes', 'memo']
};

function mapHeaderRow(row) {
  const map = {};
  row.forEach((cell, idx) => {
    const key = normCol(cell);
    if (!key) return;
    for (const [field, aliases] of Object.entries(COL_ALIASES)) {
      if (map[field] !== undefined) continue;
      if (aliases.includes(key)) map[field] = idx;
    }
  });
  return map;
}

function findHeaderRow(rows) {
  let bestIdx = -1, bestScore = 0, bestMap = {};
  const limit = Math.min(rows.length, 30);
  for (let i = 0; i < limit; i++) {
    const row = rows[i] || [];
    const map = mapHeaderRow(row);
    const score = Object.keys(map).length;
    if (score > bestScore && (map.no !== undefined || map.date !== undefined || map.seller !== undefined || map.value !== undefined || map.dr !== undefined || map.cr !== undefined)) {
      bestScore = score; bestIdx = i; bestMap = map;
    }
  }
  return { headerIdx: bestIdx, colMap: bestMap };
}

function parseCsvText(text) {
  const sep = text.includes('\t') && !text.includes(',') ? '\t' : ',';
  const rows = [];
  let row = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else {
      if (ch === '"') inQ = true;
      else if (ch === sep) { row.push(cur); cur = ''; }
      else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else cur += ch;
    }
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

async function readSpreadsheetFile(file) {
  const name = (file.name || '').toLowerCase();
  if (/\.(csv|tsv|txt)$/.test(name)) {
    const text = await file.text();
    return [{ sheetName: file.name, rows: parseCsvText(text) }];
  }
  if (typeof window.XLSX === 'undefined') {
    throw new Error('Excel parser (SheetJS) is not loaded. Check your internet connection or upload a .csv file.');
  }
  const buf = await file.arrayBuffer();
  const wb = window.XLSX.read(buf, { type: 'array', cellDates: true });
  const sheets = [];
  for (const sName of wb.SheetNames) {
    const ws = wb.Sheets[sName];
    const rows = window.XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
    if (rows && rows.some(r => r && r.some(c => String(c ?? '').trim() !== ''))) {
      sheets.push({ sheetName: sName, rows });
    }
  }
  return sheets;
}

function detectVoucherType(mode, raw) {
  if (mode !== 'all') return mode;
  const t = normCol(raw.type);
  if (/^(sale|sales|sl)$/.test(t)) return 'sales';
  if (/^(rec|receipt|receipts|rv)$/.test(t)) return 'receipt';
  if (/^(pay|payment|payments|pv)$/.test(t)) return 'payment';
  if (raw.cr > 0 && !raw.qty && !raw.rate && !raw.seller && !raw.buyer) return 'receipt';
  if (raw.seller || raw.buyer || (raw.qty && raw.rate) || raw.value > 0) return 'sales';
  if (raw.dr > 0 && !raw.seller && !raw.buyer) return 'payment';
  if (raw.cr > 0) return 'receipt';
  return 'sales';
}

function isSummaryOrEmptyRow(cells, map) {
  const nonEmpty = cells.filter(c => String(c ?? '').trim() !== '');
  if (!nonEmpty.length) return true;
  const get = (f) => map[f] !== undefined ? String(cells[map[f]] ?? '').trim() : '';
  const no = get('no'), date = get('date'), seller = get('seller'), buyer = get('buyer'), item = get('item'), party = get('party');
  const label = [seller, buyer, item, party].join(' ').toLowerCase();
  if (!no && !date && /\b(total|grand total|sub total|opening|closing|balance)\b/.test(label)) return true;
  if (!no && !date && !seller && !buyer && !item && !party) return true;
  return false;
}

function parseRowsFromSheets(sheets, mode, selectedDealer) {
  const parsed = [];
  for (const { sheetName, rows } of sheets) {
    const { headerIdx, colMap } = findHeaderRow(rows);
    if (headerIdx < 0) continue;

    for (let r = headerIdx + 1; r < rows.length; r++) {
      const cells = rows[r] || [];
      if (isSummaryOrEmptyRow(cells, colMap)) continue;

      const cell = (f) => colMap[f] !== undefined ? cells[colMap[f]] : '';
      const str = (f) => String(cell(f) ?? '').trim();

      const raw = {
        no: str('no'),
        date: parseExcelDate(cell('date')),
        rawDate: str('date'),
        seller: str('seller'),
        buyer: str('buyer'),
        dealer: str('dealer') || selectedDealer,
        party: str('party'),
        item: str('item'),
        hsCode: str('hsCode'),
        qty: num(cell('qty'), 0),
        rate: num(cell('rate'), 0),
        value: num(cell('value'), 0),
        stRate: parsePct(cell('stRate'), 0),
        stAmount: num(cell('stAmount'), 0),
        commRate: parsePct(cell('commRate'), 0),
        dr: num(cell('dr'), 0),
        cr: num(cell('cr'), 0),
        totalAmount: num(cell('totalAmount'), 0),
        type: str('type'),
        account: str('account'),
        narration: str('narration')
      };

      const vType = detectVoucherType(mode, raw);

      let subTotal = raw.value;
      if (!subTotal && raw.qty && raw.rate) subTotal = r2(raw.qty * raw.rate);
      if (subTotal && !raw.rate && raw.qty) raw.rate = r2(subTotal / raw.qty);
      if (subTotal && !raw.qty && raw.rate) raw.qty = r2(subTotal / raw.rate);

      let taxPct = raw.stRate;
      let taxTotal = raw.stAmount;
      if (!taxTotal && subTotal && taxPct) taxTotal = r2(subTotal * taxPct / 100);
      if (!taxPct && subTotal && taxTotal) taxPct = r2((taxTotal / subTotal) * 100);

      const grandTotal = raw.totalAmount || r2(subTotal + taxTotal);

      let commPct = raw.commRate;
      let commValue = raw.dr;
      if (!commValue && taxTotal && commPct) commValue = r2(taxTotal * commPct / 100);
      if (!commPct && taxTotal && commValue) commPct = r2((commValue / taxTotal) * 100);

      // Detect tax / commission calculation mismatch when both rate and amount are supplied in Excel
      let calcMismatch = '';
      if (vType === 'sales') {
        if (raw.stAmount > 0 && raw.stRate > 0 && subTotal > 0) {
          const expectedTax = r2(subTotal * raw.stRate / 100);
          if (Math.abs(expectedTax - raw.stAmount) > 5) {
            calcMismatch = `ST Amount (${raw.stAmount}) != ${raw.stRate}% of ${subTotal} (${expectedTax})`;
          }
        }
        if (!calcMismatch && raw.dr > 0 && raw.commRate > 0 && taxTotal > 0) {
          const expectedComm = r2(taxTotal * raw.commRate / 100);
          if (Math.abs(expectedComm - raw.dr) > 5) {
            calcMismatch = `Comm DR (${raw.dr}) != ${raw.commRate}% of ST ${taxTotal} (${expectedComm})`;
          }
        }
      }

      const moneyAmount = vType === 'receipt'
        ? (raw.cr || raw.value || raw.totalAmount || 0)
        : (raw.dr || raw.value || raw.totalAmount || 0);

      parsed.push({
        uid: `row_${sheetName}_${r + 1}_${parsed.length}`,
        sheetName,
        excelRow: r + 1,
        vType,
        no: raw.no,
        date: raw.date,
        rawDate: raw.rawDate,
        seller: raw.seller,
        buyer: raw.buyer,
        dealer: raw.dealer || selectedDealer,
        party: raw.party,
        item: raw.item,
        hsCode: raw.hsCode,
        qty: raw.qty,
        rate: raw.rate,
        subTotal,
        taxPct,
        taxTotal,
        grandTotal,
        commPct,
        commValue,
        calcMismatch,
        amount: moneyAmount,
        account: raw.account,
        narration: raw.narration
      });
    }
  }
  return parsed;
}

function validateImportRows(rows, ctx) {
  const { existingRecords, parties, items, dealers, banks, expenseHeads } = ctx;

  const existingNoMap = new Map();
  for (const r of existingRecords) {
    if (r.deleted) continue;
    if (r.kind === 'voucher') {
      const k = normKey(r.data && r.data.no);
      if (k) existingNoMap.set(k, { source: `${r.type} voucher`, id: r.id });
    } else if (r.kind === 'invoice') {
      const k = normKey(r.data && r.data.invNo);
      if (k) existingNoMap.set(k, { source: 'commission invoice', id: r.id });
    }
  }

  const partySet = new Set(parties.map(p => normKey(p.data.name)));
  const itemSet = new Set(items.map(i => normKey(i.data.name)));
  const dealerSet = new Set(dealers.map(d => normKey(d.data.name)));
  const bankSet = new Set(banks.map(b => normKey(b.data.name)));
  const expenseSet = new Set(expenseHeads.map(e => normKey(e.data.name)));

  const seenInFile = new Map();
  const missingMastersMap = new Map();

  const addMissing = (kind, name, extra = {}) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = `${kind}:${normKey(clean)}`;
    const prev = missingMastersMap.get(key);
    if (prev) {
      prev.count += 1;
      if (kind === 'party' && extra.role && prev.role !== extra.role) prev.role = 'both';
      if (kind === 'item' && !prev.hsCode && extra.hsCode) prev.hsCode = extra.hsCode;
    } else {
      missingMastersMap.set(key, { key, kind, name: clean, count: 1, ...extra });
    }
  };

  const validated = rows.map((row) => {
    const errors = [];      // RED (duplicate banned)
    const warnings = [];    // YELLOW (repairable)
    const tags = new Set(); // Filter tags: 'duplicate', 'missing_master', 'missing_ref', 'mismatch'

    const noKey = normKey(row.no);
    if (!noKey) {
      warnings.push('Missing Invoice / Ref / Voucher No.');
      tags.add('missing_ref');
    } else if (existingNoMap.has(noKey)) {
      const hit = existingNoMap.get(noKey);
      errors.push(`Duplicate No. "${row.no}" already exists in ${hit.source}`);
      tags.add('duplicate');
    } else if (seenInFile.has(noKey)) {
      const first = seenInFile.get(noKey);
      errors.push(`Duplicate No. "${row.no}" in Excel (matches Row ${first.excelRow})`);
      tags.add('duplicate');
    } else {
      seenInFile.set(noKey, row);
    }

    if (!row.date) {
      warnings.push(row.rawDate ? `Invalid date "${row.rawDate}"` : 'Missing Date');
      tags.add('missing_ref');
    }
    if (!row.dealer) {
      warnings.push('Missing Dealer Name');
      tags.add('missing_ref');
    } else if (!dealerSet.has(normKey(row.dealer))) {
      warnings.push(`Dealer "${row.dealer}" not in Masters`);
      tags.add('missing_master');
      addMissing('dealer', row.dealer);
    }

    if (row.vType === 'sales') {
      if (!row.seller) {
        warnings.push('Missing Seller'); tags.add('missing_ref');
      } else if (!partySet.has(normKey(row.seller))) {
        warnings.push(`Seller "${row.seller}" not in Masters`);
        tags.add('missing_master');
        addMissing('party', row.seller, { role: 'seller' });
      }
      if (!row.buyer) {
        warnings.push('Missing Buyer'); tags.add('missing_ref');
      } else if (!partySet.has(normKey(row.buyer))) {
        warnings.push(`Buyer "${row.buyer}" not in Masters`);
        tags.add('missing_master');
        addMissing('party', row.buyer, { role: 'buyer' });
      }
      if (!row.item) {
        warnings.push('Missing Item / Description'); tags.add('missing_ref');
      } else if (!itemSet.has(normKey(row.item))) {
        warnings.push(`Item "${row.item}" not in Masters`);
        tags.add('missing_master');
        addMissing('item', row.item, { hsCode: row.hsCode, gstPct: row.taxPct || 18 });
      }
      if (row.subTotal <= 0 && (row.qty <= 0 || row.rate <= 0)) {
        warnings.push('Missing Qty/Rate or Value'); tags.add('missing_ref');
      }
      if (row.calcMismatch) {
        warnings.push(row.calcMismatch);
        tags.add('mismatch');
      }
    } else if (row.vType === 'receipt') {
      if (row.amount <= 0) { warnings.push('Receipt Amount must be > 0'); tags.add('missing_ref'); }
      if (row.account && !bankSet.has(normKey(row.account))) {
        warnings.push(`Bank/Cash "${row.account}" not in Masters`);
        tags.add('missing_master');
        addMissing('bank', row.account);
      }
    } else if (row.vType === 'payment') {
      if (row.amount <= 0) { warnings.push('Payment Amount must be > 0'); tags.add('missing_ref'); }
      const target = row.party || row.dealer;
      if (row.party && !dealerSet.has(normKey(row.party)) && !expenseSet.has(normKey(row.party))) {
        warnings.push(`Expense / Party "${row.party}" not in Masters`);
        tags.add('missing_master');
        addMissing('expense', row.party);
      } else if (!target) {
        warnings.push('Missing Paid To (Dealer or Expense)'); tags.add('missing_ref');
      }
      if (row.account && !bankSet.has(normKey(row.account))) {
        warnings.push(`Bank/Cash "${row.account}" not in Masters`);
        tags.add('missing_master');
        addMissing('bank', row.account);
      }
    }

    const signal = errors.length ? 'red' : warnings.length ? 'yellow' : 'green';
    return { ...row, signal, errors, warnings, tags: Array.from(tags) };
  });

  const counts = {
    total: validated.length,
    green: validated.filter(r => r.signal === 'green').length,
    yellow: validated.filter(r => r.signal === 'yellow').length,
    red: validated.filter(r => r.signal === 'red').length,
    attention: validated.filter(r => r.signal !== 'green').length,
    duplicates: validated.filter(r => r.tags.includes('duplicate')).length,
    missingMasterRows: validated.filter(r => r.tags.includes('missing_master')).length,
    missingRefs: validated.filter(r => r.tags.includes('missing_ref')).length,
    mismatches: validated.filter(r => r.tags.includes('mismatch')).length,
    missingMasters: missingMastersMap.size
  };

  return {
    rows: validated,
    counts,
    missingMasters: Array.from(missingMastersMap.values())
  };
}

function buildSampleWorkbook(mode) {
  let headers, sampleRows, sheetName;
  if (mode === 'sales') {
    sheetName = 'Sales';
    headers = ['SELLER', 'BUYER', 'INV No', 'INV DATE', 'DESCRIPTION', 'HS CODE', 'Qty', 'RATE', 'VALUE', 'ST.RATE', 'ST AMOUNT', 'comission rate', 'DR.', 'Cr.', 'TOTAL AMOUNT'];
    sampleRows = [
      ['Chagani', 'MUSAB PACKAGES', 761, '03.01.2023', 'Kraft Paper', '4804', 5400, 160, 864000, '17%', 146880, '10%', 14688, '', 1010880],
      ['Chagani', 'M/S AR PACKAGES', 790, '30.01.2023', 'Board', '4802', 4140, 180, 745200, '17%', 126684, '10%', 12668, '', 871884]
    ];
  } else if (mode === 'receipt') {
    sheetName = 'Receipts';
    headers = ['VOUCHER NO', 'DATE', 'ACCOUNT', 'CR.', 'NARRATION'];
    sampleRows = [['RV-1001', '05.02.2023', 'Bank Account', 25000, 'Commission received against Inv 761-766']];
  } else if (mode === 'payment') {
    sheetName = 'Payments';
    headers = ['VOUCHER NO', 'DATE', 'PAID TO', 'ACCOUNT', 'DR.', 'NARRATION'];
    sampleRows = [['PV-1001', '08.02.2023', 'Chalaan Fees', 'Bank Account', 2500, 'Chalaan fees paid']];
  } else {
    sheetName = 'All Vouchers';
    headers = ['TYPE', 'SELLER', 'BUYER', 'INV No', 'INV DATE', 'DESCRIPTION', 'HS CODE', 'Qty', 'RATE', 'VALUE', 'ST.RATE', 'ST AMOUNT', 'comission rate', 'DR.', 'Cr.', 'TOTAL AMOUNT', 'ACCOUNT', 'NARRATION'];
    sampleRows = [
      ['SALE', 'Chagani', 'MUSAB PACKAGES', 761, '03.01.2023', 'Kraft Paper', '4804', 5400, 160, 864000, '17%', 146880, '10%', 14688, '', 1010880, '', ''],
      ['REC', '', '', 'RV-1001', '05.02.2023', '', '', '', '', '', '', '', '', '', 14688, 14688, 'Bank Account', 'Commission received'],
      ['PAY', '', 'Chalaan Fees', 'PV-1001', '08.02.2023', '', '', '', '', '', '', '', '', 1500, '', 1500, 'Bank Account', 'Chalaan expense']
    ];
  }

  if (typeof window.XLSX !== 'undefined') {
    const wb = window.XLSX.utils.book_new();
    const ws = window.XLSX.utils.aoa_to_sheet([headers, ...sampleRows]);
    window.XLSX.utils.book_append_sheet(wb, ws, sheetName);
    window.XLSX.writeFile(wb, `commission-import-${mode}-sample.xlsx`);
  } else {
    const csv = [headers, ...sampleRows].map(r => r.map(c => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `commission-import-${mode}-sample.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/* ---------------------------------------------------------------- history */
const HISTORY_KEY = 'ca.importHistory';
function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') || []; } catch (e) { return []; }
}
function pushHistory(entry) {
  try {
    const list = loadHistory();
    list.unshift(entry);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 50)));
  } catch (e) { /* ignore quota errors */ }
}

/* ---------------------------------------------------------------- state */
const importState = {
  stage: 'upload',   // 'upload' | 'solution' | 'ready' | 'history' | 'instructions'
  dealer: '',
  mode: '',          // 'sales' | 'receipt' | 'payment' | 'all'
  fileName: '',
  solFilter: 'attention', // 'attention' | 'total' | 'duplicates' | 'missing_masters' | 'missing_refs' | 'mismatch'
  rawRows: [],
  result: null,
  importing: false,
  lastImportedSummary: null
};

const MODE_LABELS = {
  sales: 'Import Sales from Excel',
  receipt: 'Import Receipts from Excel',
  payment: 'Import Payment Vouchers from Excel',
  all: 'Import All Type of Vouchers (Sale, Rec, Pay)'
};

function rowToVoucherRecord(row, ctx) {
  const defaultBank = ctx.banks[0]?.data.name || 'Bank Account';
  if (row.vType === 'sales') {
    const line = {
      item: row.item, hsCode: row.hsCode || '',
      qty: num(row.qty), rate: num(row.rate),
      amount: r2(row.subTotal), taxPct: num(row.taxPct),
      taxAmt: r2(row.taxTotal), total: r2(row.grandTotal)
    };
    return {
      type: 'sales',
      data: {
        date: row.date, no: String(row.no).trim(), narration: row.narration || '',
        seller: row.seller, buyer: row.buyer, dealer: row.dealer, party: row.buyer,
        lines: [line],
        subTotal: r2(row.subTotal), taxTotal: r2(row.taxTotal), grandTotal: r2(row.grandTotal),
        comm: { enabled: row.commValue > 0 || row.commPct > 0, pct: num(row.commPct), value: r2(row.commValue) }
      }
    };
  }
  if (row.vType === 'receipt') {
    return {
      type: 'receipt',
      data: {
        date: row.date, no: String(row.no).trim(),
        party: row.dealer, dealer: row.dealer, head: '', partyType: 'dealer',
        account: row.account || defaultBank, amount: r2(row.amount),
        narration: row.narration || 'Commission received'
      }
    };
  }
  const isExpense = row.party && ctx.expenseHeads.some(e => normKey(e.data.name) === normKey(row.party));
  const party = isExpense ? row.party : (row.party || row.dealer);
  return {
    type: 'payment',
    data: {
      date: row.date, no: String(row.no).trim(), party,
      account: row.account || defaultBank, amount: r2(row.amount),
      narration: row.narration || '',
      head: isExpense ? party : '', dealer: isExpense ? '' : party,
      partyType: isExpense ? 'expense' : 'dealer'
    }
  };
}

export function renderImportView(host, ctx) {
  const { dealerNames } = ctx;
  const dNames = dealerNames();
  if (importState.dealer && !dNames.some(n => normKey(n) === normKey(importState.dealer))) {
    importState.dealer = '';
  }

  const revalidate = () => {
    if (!importState.rawRows.length) { importState.result = null; return; }
    importState.result = validateImportRows(importState.rawRows, ctx.getValidationContext());
  };
  if (importState.rawRows.length) revalidate();

  const res = importState.result;
  const c = res ? res.counts : { total: 0, green: 0, yellow: 0, red: 0, attention: 0, duplicates: 0, missingMasterRows: 0, missingRefs: 0, mismatches: 0, missingMasters: 0 };

  const stages = [
    { id: 'upload', label: '1. Upload & Parse' },
    { id: 'solution', label: `2. Solution Centre`, badge: c.attention, badgeCls: c.red ? 'red' : c.yellow ? 'yellow' : '' },
    { id: 'ready', label: `3. Ready to Import`, badge: c.green, badgeCls: c.green ? 'green' : '' },
    { id: 'history', label: '4. Import History' },
    { id: 'instructions', label: '5. Instructions' }
  ];

  const stepperHtml = `
    <div class="imp-stepper">
      ${stages.map(s => `
        <button class="imp-step-btn ${importState.stage === s.id ? 'active' : ''}" data-imp-stage="${s.id}" type="button">
          <span>${esc(s.label)}</span>
          ${s.badge !== undefined ? `<span class="imp-step-badge-num ${s.badgeCls || ''}">${s.badge}</span>` : ''}
        </button>`).join('')}
    </div>`;

  let bodyHtml = '';
  if (importState.stage === 'upload') bodyHtml = renderUploadStage(dNames, res, c);
  else if (importState.stage === 'solution') bodyHtml = renderSolutionStage(res, c);
  else if (importState.stage === 'ready') bodyHtml = renderReadyStage(res, c);
  else if (importState.stage === 'history') bodyHtml = renderHistoryStage();
  else bodyHtml = renderInstructionsStage();

  host.innerHTML = `<div class="imp-wrap">${stepperHtml}${importState.lastImportedSummary ? `<div class="imp-banner ok"><b>Import Complete:</b> ${esc(importState.lastImportedSummary)}</div>` : ''}${bodyHtml}</div>`;
  wireImportEvents(host, ctx, revalidate);
}

function renderUploadStage(dNames, res, c) {
  const dealerOptions = dNames.map(n =>
    `<option value="${esc(n)}" ${normKey(importState.dealer) === normKey(n) ? 'selected' : ''}>${esc(n)}</option>`
  ).join('');

  return `
    <div class="imp-card imp-dealer-card">
      <div class="imp-step-badge">Step 1 — Mandatory</div>
      <div class="imp-dealer-row">
        <div class="field" style="margin:0;flex:1;min-width:240px">
          <label for="impDealer">Pls select the Dealer Name <span class="req">*</span></label>
          <select id="impDealer">
            <option value="">— Pls select the Dealer Name —</option>
            ${dealerOptions}
          </select>
          <div class="hint">All imported vouchers will be linked to this dealer. Duplicate Invoice No., Ref No., and Voucher No. are strictly prohibited.</div>
        </div>
        <button class="btn" id="impAddDealer" type="button" style="align-self:center">+ New Dealer</button>
      </div>
    </div>

    <div class="imp-card">
      <div class="imp-step-badge">Step 2 — Choose Excel Import Type</div>
      <div class="imp-btn-grid">
        <button class="imp-mode-btn ${importState.mode === 'sales' ? 'active' : ''}" data-imp-mode="sales" type="button">
          <span class="imp-mode-ic sales">SL</span>
          <span><b>Import Sales from Excel</b><small>Seller, Buyer, Inv No, Date, Item, Qty, Rate, ST, Comm %</small></span>
        </button>
        <button class="imp-mode-btn ${importState.mode === 'receipt' ? 'active' : ''}" data-imp-mode="receipt" type="button">
          <span class="imp-mode-ic receipt">RV</span>
          <span><b>Import Receipts from Excel</b><small>Voucher/Ref No, Date, Account, Cr. / Amount, Narration</small></span>
        </button>
        <button class="imp-mode-btn ${importState.mode === 'payment' ? 'active' : ''}" data-imp-mode="payment" type="button">
          <span class="imp-mode-ic payment">PV</span>
          <span><b>Import Payment Vouchers from Excel</b><small>Voucher/Ref No, Date, Paid To, Account, Dr. / Amount</small></span>
        </button>
        <button class="imp-mode-btn ${importState.mode === 'all' ? 'active' : ''}" data-imp-mode="all" type="button">
          <span class="imp-mode-ic all">ALL</span>
          <span><b>Import All Type of Vouchers (Sale, Rec, Pay)</b><small>Combined sheet with TYPE or auto-detected Sale / Rec / Pay</small></span>
        </button>
      </div>
      <input type="file" id="impFileInput" accept=".xlsx,.xls,.ods,.csv,.tsv" hidden>
      <div class="imp-format-bar">
        <span class="muted" style="font-size:12.5px">Supports <code>.xlsx</code>, <code>.xls</code>, <code>.csv</code> — auto-detects header row.</span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn sm" data-sample="sales" type="button">Sample Sales.xlsx</button>
          <button class="btn sm" data-sample="receipt" type="button">Sample Receipt.xlsx</button>
          <button class="btn sm" data-sample="payment" type="button">Sample Payment.xlsx</button>
          <button class="btn sm" data-sample="all" type="button">Sample All.xlsx</button>
        </div>
      </div>
    </div>

    ${res ? `
      <div class="imp-card">
        <div class="imp-preview-head">
          <div>
            <h3 style="margin:0;font-size:16px">Parsed: ${esc(importState.fileName)}</h3>
            <div class="muted" style="font-size:12.5px">${c.total} rows · ${c.green} Green · ${c.yellow} Yellow · ${c.red} Red (Duplicate Banned)</div>
          </div>
          <div class="imp-actions">
            <button class="btn" id="impClear" type="button">Clear</button>
            <button class="btn primary" data-imp-stage="${c.attention > 0 ? 'solution' : 'ready'}" type="button">
              ${c.attention > 0 ? `Open Solution Centre (${c.attention}) →` : `Proceed to Ready to Import (${c.green}) →`}
            </button>
          </div>
        </div>
      </div>` : ''}`;
}

function renderSolutionStage(res, c) {
  if (!res) {
    return `<div class="imp-card"><div class="imp-empty">No Excel file loaded yet. Go to <b>1. Upload &amp; Parse</b> to upload a file.</div></div>`;
  }

  const filters = [
    { id: 'attention', label: 'All Attention', count: c.attention, cls: '' },
    { id: 'total', label: 'All Vouchers', count: c.total, cls: '' },
    { id: 'duplicates', label: 'Duplicates (Red Banned)', count: c.duplicates, cls: 'red' },
    { id: 'missing_masters', label: 'Not in Masters (Yellow)', count: c.missingMasters, cls: 'yellow' },
    { id: 'missing_refs', label: 'Missing Refs / Fields', count: c.missingRefs, cls: 'yellow' },
    { id: 'mismatch', label: 'Tax / Comm Mismatch', count: c.mismatches, cls: 'yellow' }
  ];

  const filterHtml = filters.map(f => `
    <button class="imp-tab ${f.cls} ${importState.solFilter === f.id ? 'active' : ''}" data-sol-filter="${f.id}" type="button">
      <span>${esc(f.label)}</span>
      <span class="imp-tab-count">${f.count}</span>
    </button>`).join('');

  let contentHtml = '';
  if (importState.solFilter === 'missing_masters') {
    contentHtml = renderMissingMastersTab(res.missingMasters);
  } else {
    let list = res.rows;
    if (importState.solFilter === 'attention') list = res.rows.filter(r => r.signal !== 'green');
    else if (importState.solFilter === 'duplicates') list = res.rows.filter(r => r.tags.includes('duplicate'));
    else if (importState.solFilter === 'missing_refs') list = res.rows.filter(r => r.tags.includes('missing_ref'));
    else if (importState.solFilter === 'mismatch') list = res.rows.filter(r => r.tags.includes('mismatch'));

    if (importState.solFilter === 'attention' && c.attention === 0) {
      contentHtml = `
        <div class="imp-resolved-box">
          <div class="imp-resolved-icon">✓</div>
          <h3>All Discrepancies Resolved!</h3>
          <p>There are no pending quarantined transactions. You can proceed to the Ready to Import queue.</p>
          <button class="btn primary" data-imp-stage="ready" type="button">Proceed to Ready to Import (${c.green}) →</button>
        </div>`;
    } else {
      contentHtml = `<div class="imp-table-wrap">${renderRowsTable(list)}</div>`;
    }
  }

  return `
    <div class="imp-card">
      <div class="imp-preview-head">
        <div>
          <div class="imp-step-badge" style="background:#fef3c7;color:#92400e;border-color:#fde68a">Discrepancy Quarantine &amp; Master Resolution</div>
          <h3 style="margin:0;font-size:18px">Solution Centre: <span style="color:#b45309">${c.attention}</span> of ${c.total} Total Excel Rows Requiring Attention</h3>
          <div class="muted" style="font-size:12.5px;margin-top:2px">Duplicate Invoice/Ref/Voucher numbers are strictly banned (Red). Missing masters or fields (Yellow) can be repaired below.</div>
        </div>
        <div class="imp-actions">
          ${c.missingMasters > 0 ? `<button class="btn primary" id="impAddAllMasters" type="button">⚡ Auto-Add ${c.missingMasters} Missing Master(s)</button>` : ''}
          <button class="btn" data-imp-stage="ready" type="button" ${c.green === 0 ? 'disabled' : ''}>Ready Queue (${c.green}) →</button>
        </div>
      </div>

      <div class="imp-kpi-strip">
        <div class="imp-kpi"><small>Total Vouchers</small><b>${c.total}</b></div>
        <div class="imp-kpi green"><small>Green Signal (Ready)</small><b>${c.green}</b></div>
        <div class="imp-kpi yellow"><small>Yellow Signal (Repairable)</small><b>${c.yellow}</b></div>
        <div class="imp-kpi red"><small>Red (Duplicate Banned)</small><b>${c.red}</b></div>
        <div class="imp-kpi"><small>Not in Masters</small><b>${c.missingMasters}</b></div>
      </div>

      <div class="imp-tabs">${filterHtml}</div>
      ${contentHtml}
    </div>`;
}

function renderReadyStage(res, c) {
  if (!res) {
    return `<div class="imp-card"><div class="imp-empty">No Excel file loaded yet. Go to <b>1. Upload &amp; Parse</b> to upload a file.</div></div>`;
  }
  const greenRows = res.rows.filter(r => r.signal === 'green');
  return `
    <div class="imp-card">
      <div class="imp-preview-head">
        <div>
          <div class="imp-step-badge">Green Signal — Verified &amp; Clean</div>
          <h3 style="margin:0;font-size:17px">Ready to Import: ${c.green} Voucher(s)</h3>
          <div class="muted" style="font-size:12.5px;margin-top:2px">Dealer: <b>${esc(importState.dealer)}</b>${c.red ? ` · ${c.red} Duplicate(s) banned` : ''}${c.yellow ? ` · ${c.yellow} Yellow row(s) still in Solution Centre` : ''}</div>
        </div>
        <div class="imp-actions">
          ${c.attention > 0 ? `<button class="btn" data-imp-stage="solution" type="button">← Back to Solution Centre (${c.attention})</button>` : ''}
          <button class="btn" id="impClear" type="button">Clear</button>
          <button class="btn primary" id="impConfirm" type="button" ${c.green === 0 || importState.importing ? 'disabled' : ''}>
            ${importState.importing ? 'Importing…' : `Import ${c.green} Green Voucher${c.green === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>
      <div class="imp-table-wrap">${renderRowsTable(greenRows)}</div>
    </div>`;
}

function renderHistoryStage() {
  const list = loadHistory();
  if (!list.length) {
    return `<div class="imp-card"><div class="imp-empty">No Excel imports recorded on this device yet.</div></div>`;
  }
  const rows = list.map(h => `
    <tr>
      <td>${esc(new Date(h.at).toLocaleString())}</td>
      <td><b>${esc(h.dealer)}</b></td>
      <td><span class="imp-pill">${esc(h.mode.toUpperCase())}</span></td>
      <td>${esc(h.fileName)}</td>
      <td class="num"><span class="imp-sig green">${h.imported}</span></td>
      <td class="num">${h.bannedRed || 0}</td>
      <td class="num">${h.skippedYellow || 0}</td>
    </tr>`).join('');
  return `
    <div class="imp-card">
      <div class="imp-preview-head">
        <div><h3 style="margin:0;font-size:16px">Import History</h3><div class="muted" style="font-size:12.5px">Recent bulk Excel imports on this device.</div></div>
      </div>
      <div class="imp-table-wrap">
        <table class="imp-table">
          <thead><tr><th>Date &amp; Time</th><th>Dealer</th><th>Mode</th><th>File</th><th class="num">Imported</th><th class="num">Banned (Red)</th><th class="num">Skipped (Yellow)</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

function renderInstructionsStage() {
  return `
    <div class="imp-card">
      <h3 style="margin:0 0 10px;font-size:17px">Excel Import Format &amp; Rules</h3>
      <ul style="margin:0;padding-left:18px;line-height:1.7;font-size:13.5px;color:var(--ink-2)">
        <li><b>Dealer First:</b> Always select the <b>Dealer Name</b> before uploading any Excel file.</li>
        <li><b>Strict Duplicate Ban (Red Signal):</b> Duplicate <code>INV No</code>, <code>Ref No</code>, or <code>Voucher No</code> (either already in your books or repeated in the Excel file) are strictly banned and will never be imported.</li>
        <li><b>Repairable (Yellow Signal):</b> Missing Sellers, Buyers, Items, Banks, Expense Heads, or Tax/Commission mismatches can be auto-added or edited in the <b>Solution Centre</b>.</li>
        <li><b>Sales Columns:</b> <code>SELLER</code>, <code>BUYER</code>, <code>INV No</code>, <code>INV DATE</code>, <code>DESCRIPTION</code>, <code>HS CODE</code>, <code>Qty</code>, <code>RATE</code>, <code>VALUE</code>, <code>ST.RATE</code>, <code>ST AMOUNT</code>, <code>comission rate</code>, <code>DR.</code>, <code>Cr.</code>, <code>TOTAL AMOUNT</code>.</li>
        <li><b>Receipts / Payments / All:</b> Include <code>TYPE</code> (<code>SALE</code> / <code>REC</code> / <code>PAY</code>) for mixed sheets, plus <code>VOUCHER NO</code>, <code>DATE</code>, <code>ACCOUNT</code>, <code>CR.</code> (Receipt) or <code>DR.</code> (Payment), <code>PAID TO</code>, <code>NARRATION</code>.</li>
      </ul>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
        <button class="btn sm" data-sample="sales" type="button">Download Sample Sales.xlsx</button>
        <button class="btn sm" data-sample="receipt" type="button">Download Sample Receipt.xlsx</button>
        <button class="btn sm" data-sample="payment" type="button">Download Sample Payment.xlsx</button>
        <button class="btn sm" data-sample="all" type="button">Download Sample All.xlsx</button>
      </div>
    </div>`;
}

function renderMissingMastersTab(list) {
  if (!list.length) {
    return `<div class="imp-empty">All Sellers, Buyers, Items, Banks and Expense Heads exist in Masters.</div>`;
  }
  const rowsHtml = list.map(m => `
    <tr>
      <td><span class="imp-pill">${esc(m.kind.toUpperCase())}${m.role ? ' · ' + esc(m.role) : ''}</span></td>
      <td><b>${esc(m.name)}</b></td>
      <td>${m.hsCode ? esc(m.hsCode) : '<span class="muted">—</span>'}</td>
      <td>${m.gstPct ? esc(m.gstPct + '%') : '<span class="muted">—</span>'}</td>
      <td class="num">${m.count}</td>
      <td><button class="btn sm primary" data-add-master="${esc(m.key)}" type="button">+ Add to Masters</button></td>
    </tr>`).join('');
  return `
    <div class="imp-table-wrap">
      <table class="imp-table">
        <thead><tr><th>Master Type</th><th>Name</th><th>HS Code</th><th>GST %</th><th class="num">Rows Affected</th><th>Action</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
}

function renderRowsTable(list) {
  if (!list.length) return `<div class="imp-empty">No vouchers in this view.</div>`;
  const rowsHtml = list.map(r => {
    const sigBadge = r.signal === 'green'
      ? '<span class="imp-sig green">GREEN · Ready</span>'
      : r.signal === 'yellow'
        ? '<span class="imp-sig yellow">YELLOW · Repairable</span>'
        : '<span class="imp-sig red">RED · Duplicate Banned</span>';

    const partyInfo = r.vType === 'sales'
      ? `<div><b>${esc(r.seller || '—')}</b> → ${esc(r.buyer || '—')}</div><div class="muted" style="font-size:11.5px">${esc(r.item || '—')}${r.hsCode ? ' · HS ' + esc(r.hsCode) : ''}</div>`
      : `<div><b>${esc(r.party || r.dealer || '—')}</b></div><div class="muted" style="font-size:11.5px">${esc(r.account || 'Default Bank')} · ${esc(r.narration || '')}</div>`;

    const amtInfo = r.vType === 'sales'
      ? `<div>${num(r.grandTotal).toLocaleString()}</div><div class="muted" style="font-size:11.5px">Comm: ${num(r.commValue).toLocaleString()} (${num(r.commPct)}%)</div>`
      : `<div>${num(r.amount).toLocaleString()}</div>`;

    const issues = [...r.errors.map(e => `<div class="imp-msg red">⛔ ${esc(e)}</div>`), ...r.warnings.map(w => `<div class="imp-msg yellow">⚠ ${esc(w)}</div>`)].join('');
    const repairAction = r.signal === 'yellow' ? `<button class="btn sm" data-edit-row="${esc(r.uid)}" type="button">Repair</button>` : '';

    return `
      <tr class="imp-row-${r.signal}">
        <td class="num">${r.excelRow}</td>
        <td>${sigBadge}</td>
        <td><span class="imp-type ${r.vType}">${esc(r.vType.toUpperCase())}</span></td>
        <td><b>${esc(r.no || '—')}</b></td>
        <td>${esc(r.date || r.rawDate || '—')}</td>
        <td>${partyInfo}</td>
        <td class="num">${amtInfo}</td>
        <td>${issues || '<span class="muted">Valid &amp; ready</span>'}</td>
        <td>${repairAction}</td>
      </tr>`;
  }).join('');

  return `
    <table class="imp-table">
      <thead>
        <tr>
          <th class="num">Row</th><th>Signal</th><th>Type</th><th>Inv / Ref / V.No</th>
          <th>Date</th><th>Party / Item</th><th class="num">Amount</th><th>Status / Errors</th><th></th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;
}

function wireImportEvents(host, ctx, revalidate) {
  const { toast, saveMaster, saveVouchersBatch, openDealerModal, refresh } = ctx;

  host.querySelectorAll('[data-imp-stage]').forEach(btn => {
    btn.addEventListener('click', () => {
      importState.stage = btn.dataset.impStage;
      refresh();
    });
  });

  const dealerSel = host.querySelector('#impDealer');
  if (dealerSel) {
    dealerSel.addEventListener('change', () => {
      importState.dealer = dealerSel.value;
      for (const r of importState.rawRows) r.dealer = importState.dealer;
      refresh();
    });
  }

  const addDealerBtn = host.querySelector('#impAddDealer');
  if (addDealerBtn) addDealerBtn.addEventListener('click', () => openDealerModal());

  const fileInp = host.querySelector('#impFileInput');
  host.querySelectorAll('[data-imp-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      const d = (dealerSel ? dealerSel.value : importState.dealer).trim();
      if (!d) {
        toast('Pls select the Dealer Name first', 'err');
        if (dealerSel) { dealerSel.focus(); dealerSel.closest('.field')?.classList.add('err'); }
        return;
      }
      importState.dealer = d;
      importState.mode = btn.dataset.impMode;
      importState.lastImportedSummary = null;
      fileInp.value = '';
      fileInp.click();
    });
  });

  if (fileInp) {
    fileInp.addEventListener('change', async () => {
      const file = fileInp.files && fileInp.files[0];
      if (!file) return;
      try {
        const sheets = await readSpreadsheetFile(file);
        const rows = parseRowsFromSheets(sheets, importState.mode, importState.dealer);
        if (!rows.length) {
          toast('No valid voucher rows found in the Excel file. Check column headers.', 'err');
          return;
        }
        importState.fileName = file.name;
        importState.rawRows = rows;
        revalidate();
        importState.stage = importState.result.counts.attention > 0 ? 'solution' : 'ready';
        importState.solFilter = 'attention';
        refresh();
      } catch (e) {
        toast(e.message || 'Could not read Excel file', 'err');
      }
    });
  }

  host.querySelectorAll('[data-sample]').forEach(btn => {
    btn.addEventListener('click', () => buildSampleWorkbook(btn.dataset.sample));
  });

  host.querySelectorAll('[data-sol-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      importState.solFilter = btn.dataset.solFilter;
      refresh();
    });
  });

  const clearBtn = host.querySelector('#impClear');
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      importState.rawRows = [];
      importState.result = null;
      importState.fileName = '';
      importState.stage = 'upload';
      refresh();
    });
  }

  const createMasterFromMissing = async (m) => {
    if (m.kind === 'party') {
      await saveMaster('party', { name: m.name, role: m.role || 'both', commissionPct: 20, gstNo: '', phone: '', notes: 'Auto-added on Excel import', active: true });
    } else if (m.kind === 'item') {
      await saveMaster('item', { name: m.name.toUpperCase(), hsCode: m.hsCode || '', gstPct: m.gstPct || 18, unit: 'KG', grade: '' });
    } else if (m.kind === 'bank') {
      await saveMaster('bank', { name: m.name, kind: 'bank', accountNo: '', opening: 0 });
    } else if (m.kind === 'expense') {
      await saveMaster('expense', { name: m.name, defaultAmount: 0, notes: 'Auto-added on Excel import', active: true });
    } else if (m.kind === 'dealer') {
      await saveMaster('dealer', { name: m.name, company: '', phone: '', commissionPct: 20, active: true, notes: '' });
    }
  };

  host.querySelectorAll('[data-add-master]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const m = (importState.result?.missingMasters || []).find(x => x.key === btn.dataset.addMaster);
      if (!m) return;
      await createMasterFromMissing(m);
      toast(`Added "${m.name}" to Masters`);
      refresh();
    });
  });

  const addAllBtn = host.querySelector('#impAddAllMasters');
  if (addAllBtn) {
    addAllBtn.addEventListener('click', async () => {
      const list = importState.result?.missingMasters || [];
      if (!list.length) return;
      for (const m of list) await createMasterFromMissing(m);
      toast(`Added ${list.length} missing master(s) — yellow rows repaired!`);
      refresh();
    });
  }

  host.querySelectorAll('[data-edit-row]').forEach(btn => {
    btn.addEventListener('click', () => {
      const row = importState.rawRows.find(r => r.uid === btn.dataset.editRow);
      if (!row) return;
      ctx.openRowRepairModal(row, () => refresh());
    });
  });

  const confirmBtn = host.querySelector('#impConfirm');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', async () => {
      const greenRows = (importState.result?.rows || []).filter(r => r.signal === 'green');
      if (!greenRows.length) return toast('No Green Signal vouchers ready to import', 'err');
      importState.importing = true;
      refresh();
      try {
        const valCtx = ctx.getValidationContext();
        const voucherPayloads = greenRows.map(r => rowToVoucherRecord(r, valCtx));
        await saveVouchersBatch(voucherPayloads);
        const importedCount = voucherPayloads.length;
        const skippedRed = importState.result.counts.red;
        const skippedYellow = importState.result.counts.yellow;
        pushHistory({
          at: Date.now(),
          dealer: importState.dealer,
          mode: importState.mode || 'excel',
          fileName: importState.fileName,
          imported: importedCount,
          bannedRed: skippedRed,
          skippedYellow
        });
        importState.lastImportedSummary = `${importedCount} Green voucher(s) imported & queued for sync.${skippedRed ? ` ${skippedRed} duplicate(s) banned.` : ''}${skippedYellow ? ` ${skippedYellow} yellow row(s) left unimported.` : ''}`;
        const greenSet = new Set(greenRows.map(r => r.uid));
        importState.rawRows = importState.rawRows.filter(r => !greenSet.has(r.uid));
        if (!importState.rawRows.length) {
          importState.result = null;
          importState.stage = 'history';
        } else {
          importState.stage = 'solution';
        }
        toast(`Imported ${importedCount} voucher(s)`);
      } finally {
        importState.importing = false;
        refresh();
      }
    });
  }
}
