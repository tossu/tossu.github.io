// localStorage-backed receipt store. Only parsed data is persisted (no images).

const KEY = 'kuitti.receipts.v1';

export function loadReceipts() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn('Kuittien luku epäonnistui', err);
    return [];
  }
}

export function saveReceipts(receipts) {
  localStorage.setItem(KEY, JSON.stringify(receipts));
}

export function getReceipt(id) {
  return loadReceipts().find((r) => r.id === id) || null;
}

export function upsertReceipt(receipt) {
  const receipts = loadReceipts();
  const index = receipts.findIndex((r) => r.id === receipt.id);
  if (index >= 0) receipts[index] = receipt;
  else receipts.unshift(receipt);
  saveReceipts(receipts);
  return receipt;
}

export function deleteReceipt(id) {
  saveReceipts(loadReceipts().filter((r) => r.id !== id));
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `r_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Sanitize a draft/receipt before saving. */
export function normalizeReceipt(input) {
  const total = Number(input.total);
  return {
    id: input.id || newId(),
    savedAt: input.savedAt || new Date().toISOString(),
    store: String(input.store || '').trim(),
    date: String(input.date || '').slice(0, 10),
    currency: ['EUR', 'USD', 'GBP'].includes(input.currency) ? input.currency : 'EUR',
    total: Number.isFinite(total) ? Math.round(total * 100) / 100 : null,
    items: (input.items || [])
      .map((it) => ({
        name: String(it.name || '').trim(),
        qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
        unitPrice: Number.isFinite(Number(it.unitPrice)) ? Math.round(Number(it.unitPrice) * 100) / 100 : null,
        amount: Number.isFinite(Number(it.amount)) ? Math.round(Number(it.amount) * 100) / 100 : null,
      }))
      .filter((it) => it.name || it.amount != null),
  };
}

export function sortByDateDesc(receipts) {
  return [...receipts].sort((a, b) => {
    const d = String(b.date).localeCompare(String(a.date));
    return d !== 0 ? d : String(b.savedAt).localeCompare(String(a.savedAt));
  });
}

export function toJson(receipts) {
  return JSON.stringify({ app: 'kuitti', version: 1, receipts }, null, 2);
}

export function toCsv(receipts) {
  const rows = [['id', 'date', 'store', 'currency', 'total', 'item', 'qty', 'unit_price', 'amount']];
  for (const r of receipts) {
    if (!r.items.length) {
      rows.push([r.id, r.date, r.store, r.currency, r.total, '', '', '', '']);
      continue;
    }
    for (const it of r.items) {
      rows.push([r.id, r.date, r.store, r.currency, r.total, it.name, it.qty, it.unitPrice ?? '', it.amount ?? '']);
    }
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}

function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function parseImport(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.receipts;
  if (!Array.isArray(list)) throw new Error('Tiedostosta ei löytynyt kuittilistaa.');
  return list.map((r) => normalizeReceipt(r));
}
