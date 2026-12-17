// Pure receipt-parsing helpers. No DOM, no OCR dependency, so it can be unit-tested in Node.

const EXCLUDE_RE = /(alv|arvonlis|veroton|verollinen|kortti|k[äa]teinen|vaihtoraha|pankki|kassa|kuitti|pvm|p[äa]iv[äa]|aika|klo\b|kello|tilaus|p[öo]yt[äa]|tarjoilija|kiitos|tervetuloa|asiakas|lasku|er[äa]p[äa]iv|alennus|discount|total|yhteens|summa|maksettava|to pay|amount|change|cash|card|visa|mastercard|debit|credit|bonus|plussa|s-etu|k-plussa|y-tunnus|alv-tunnus|www\.|http|puh\.|puhelin|avoin|auki)/i;

const TOTAL_RE = /(loppusumma|kokonaissumma|maksettava|yhteens[äa]|yhteens\.|summa|total|amount due|to pay|sum\b)/i;
const STRONG_TOTAL_RE = /(loppusumma|kokonaissumma|maksettava|yhteens[äa]|yhteens\.|total|amount due|to pay)/i;
const STORE_SKIP_RE = /(kuitti|receipt|kassa|kassalipp|pvm|p[äa]iv|aika|klo\b|kello|asiakas|myyj[äa]|tilaus|p[öo]yt|www\.|http|puhelin|puh\.|y-tunnus|alv-tunnus|\d{5})/i;

const AMOUNT_AT_END_RE = /(-?\d{1,3}(?:[ .]\d{3})*[.,]\d{2})\s*(?:€|EUR|USD|GBP)?\s*[A-Z*]?\s*$/;
const ANY_AMOUNT_RE = /-?\d{1,3}(?:[ .]\d{3})*[.,]\d{2}(?!\d)/g;
const DATE_DMY_RE = /\b(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})\b/;
const DATE_YMD_RE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/;

/** Collapse whitespace and repair a few common OCR artifacts in numbers. */
export function normalizeText(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

/** Parse "1 234,56" / "12.34" / "-3,50" into a number. */
export function parseAmount(token) {
  if (token == null) return null;
  let s = String(token).replace(/[€$£\s]/g, '');
  if (!s) return null;
  const negative = s.startsWith('-');
  s = s.replace(/-/g, '');
  // The last separator followed by exactly two digits is the decimal separator.
  const m = s.match(/^(.*?)([.,])(\d{2})$/);
  if (!m) return null;
  const intPart = m[1].replace(/[.,]/g, '');
  if (!/^\d+$/.test(intPart) || !/^\d{2}$/.test(m[3])) return null;
  const value = Number(`${intPart}.${m[3]}`);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/** Find a money amount that ends the line (receipts right-align prices). */
export function findTrailingAmount(text) {
  const m = String(text || '').match(AMOUNT_AT_END_RE);
  if (!m) return null;
  const amount = parseAmount(m[1]);
  if (amount == null) return null;
  const index = m.index;
  return { amount, token: m[1], index };
}

/** All money amounts in a piece of text, in order. */
export function findAmounts(text) {
  const out = [];
  for (const m of String(text || '').matchAll(ANY_AMOUNT_RE)) {
    const value = parseAmount(m[0]);
    if (value != null) out.push({ value, index: m.index, token: m[0] });
  }
  return out;
}

/** Parse a date from a line, returning an ISO yyyy-mm-dd string or null. */
export function parseDate(text, now = new Date()) {
  const s = normalizeText(text);
  if (!s) return null;

  const ymd = s.match(DATE_YMD_RE);
  if (ymd) {
    const [, y, mo, d] = ymd;
    return toIso(Number(y), Number(mo), Number(d), now);
  }

  const dmy = s.match(DATE_DMY_RE);
  if (dmy) {
    const [, d, mo, yRaw] = dmy;
    let y = Number(yRaw);
    if (yRaw.length <= 2) y += y < 70 ? 2000 : 1900;
    return toIso(y, Number(mo), Number(d), now);
  }
  return null;
}

function toIso(year, month, day, now) {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year < 2000 || year > 2100) {
    // Two-digit years that landed outside the window are almost certainly misreads.
    if (year < 100) return null;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  if (d.getTime() > now.getTime() + 24 * 3600 * 1000) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Detect currency from raw text. Defaults to EUR (Finnish receipts). */
export function detectCurrency(text) {
  const s = String(text || '');
  if (/€|EUR\b/i.test(s)) return 'EUR';
  if (/\$|USD\b/i.test(s)) return 'USD';
  if (/£|GBP\b/i.test(s)) return 'GBP';
  return 'EUR';
}

function parseQty(name) {
  const m = name.match(/^\s*(\d{1,3})\s*(?:kpl|krt|x|×)\s+/i)
    || name.match(/\s(\d{1,3})\s*(?:kpl|krt|x|×)\s*$/i);
  return m ? Number(m[1]) : null;
}

function parseUnitPrice(name) {
  const m = name.match(/(?:[áa@]\s*)(\d{1,4}[.,]\d{2})\s*$/i);
  return m ? parseAmount(m[1]) : null;
}

function splitNameAndQty(rawName) {
  let name = rawName
    .replace(/\s*[áa@]\s*\d{1,4}[.,]\d{2}\s*$/i, '')
    .replace(/\s*\*+\s*$/, '')
    .trim();
  const qty = parseQty(name);
  name = name
    .replace(/^\s*\d{1,3}\s*(?:kpl|krt|x|×)\s+/i, '')
    .replace(/\s*\d{1,3}\s*(?:kpl|krt|x|×)\s*$/i, '')
    .trim();
  return { name, qty };
}

function pickStore(lines) {
  const candidates = lines.slice(0, 8);
  for (const line of candidates) {
    const t = line.text;
    if (t.length < 2 || t.length > 48) continue;
    if (findTrailingAmount(t)) continue;
    if (/\d{2}[.\-/]\d{1,2}[.\-/]\d{2,4}/.test(t)) continue;
    if (DATE_YMD_RE.test(t)) continue;
    if (STORE_SKIP_RE.test(t)) continue;
    const letters = (t.match(/[A-Za-zÅÄÖåäö]/g) || []).length;
    const digits = (t.match(/\d/g) || []).length;
    if (letters < 2 || digits > letters) continue;
    return t.replace(/\s*[-–]\s*$/, '').trim();
  }
  return '';
}

function pickTotal(lines, items) {
  let best = null;
  for (const line of lines) {
    if (!TOTAL_RE.test(line.text)) continue;
    const amounts = findAmounts(line.text);
    if (!amounts.length) continue;
    const value = amounts[amounts.length - 1].value;
    if (!Number.isFinite(value) || value <= 0) continue;
    const strong = STRONG_TOTAL_RE.test(line.text);
    // Later lines win ties; a strong keyword always beats a weak one.
    if (!best || strong || !best.strong) {
      best = { value, strong, index: line.index ?? 0 };
    }
  }
  if (best) return best.value;

  if (items.length) {
    const sum = items.reduce((acc, it) => acc + it.amount, 0);
    if (sum > 0) return round2(sum);
  }

  let max = null;
  for (const line of lines) {
    for (const a of findAmounts(line.text)) {
      if (a.value > 0 && (max == null || a.value > max)) max = a.value;
    }
  }
  return max;
}

function extractSingleLineItem(text) {
  const trailing = findTrailingAmount(text);
  if (!trailing || trailing.amount == null || trailing.amount <= 0) return null;
  const rawName = text.slice(0, trailing.index).trim();
  if (!/[A-Za-zÅÄÖåäö]{2,}/.test(rawName)) return null;
  if (EXCLUDE_RE.test(rawName)) return null;
  const { name, qty } = splitNameAndQty(rawName);
  if (!name) return null;
  return {
    name,
    qty: qty || 1,
    unitPrice: parseUnitPrice(rawName) ?? round2(trailing.amount / (qty || 1)),
    amount: trailing.amount,
  };
}

function isNameOnly(text) {
  if (!text || findTrailingAmount(text)) return false;
  if (!/[A-Za-zÅÄÖåäö]{3,}/.test(text)) return false;
  if (EXCLUDE_RE.test(text)) return false;
  return text.length <= 48;
}

/** Pair adjacent name lines and price-only lines (common on narrow receipts). */
function pairAdjacent(lines) {
  const items = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!isNameOnly(line.text)) continue;
    const next = lines[i + 1];
    if (!next) continue;
    const trailing = findTrailingAmount(next.text);
    if (!trailing || trailing.index > 1) continue;
    if (trailing.amount <= 0) continue;
    const { name, qty } = splitNameAndQty(line.text);
    if (!name) continue;
    items.push({
      name,
      qty: qty || 1,
      unitPrice: round2(trailing.amount / (qty || 1)),
      amount: trailing.amount,
    });
    i += 1;
  }
  return items;
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Turn OCR lines into a receipt draft.
 * @param {{ lines?: Array<{text: string, words?: any[]}>, text?: string, now?: Date }} input
 */
export function parseReceipt({ lines = [], text = '', now = new Date() } = {}) {
  const clean = lines
    .map((line, index) => ({ ...line, index, text: normalizeText(line.text) }))
    .filter((line) => line.text.length > 0);

  const rawText = text || clean.map((l) => l.text).join('\n');
  const warnings = [];

  if (!clean.length && !rawText.trim()) {
    return emptyReceipt(now, ['Kuvasta ei saatu luettua tekstiä.']);
  }

  const store = pickStore(clean);

  let date = null;
  for (const line of clean) {
    const parsed = parseDate(line.text, now);
    if (parsed) { date = parsed; break; }
  }
  if (!date) date = parseDate(rawText, now);
  if (!date) {
    date = toIso(now.getFullYear(), now.getMonth() + 1, now.getDate(), now) || isoToday(now);
    warnings.push('Päivämäärää ei löytynyt — käytetty tämän päivän päivämäärää.');
  }

  let items = [];
  for (const line of clean) {
    if (TOTAL_RE.test(line.text)) continue;
    const item = extractSingleLineItem(line.text);
    if (item) items.push(item);
  }
  if (!items.length) items = pairAdjacent(clean);

  const total = pickTotal(clean, items);
  if (total == null) warnings.push('Kokonaissummaa ei löytynyt.');
  else if (items.length) {
    const sum = round2(items.reduce((acc, it) => acc + it.amount, 0));
    if (Math.abs(sum - total) > 0.05) {
      warnings.push(`Rivien summa ${sum.toFixed(2)} € ei täsmää kokonaissummaan ${total.toFixed(2)} €.`);
    }
  }
  if (!items.length) warnings.push('Yksittäisiä rivejä ei tunnistettu.');

  const currency = detectCurrency(rawText);
  const confs = clean.flatMap((l) => (l.words || []).map((w) => w.conf)).filter((c) => Number.isFinite(c));
  const confidence = confs.length ? Math.round(confs.reduce((a, b) => a + b, 0) / confs.length) : null;
  if (confidence != null && confidence < 65) warnings.push(`OCR-varmuus on matala (${confidence} %).`);

  return {
    store,
    date,
    currency,
    total: total == null ? null : round2(total),
    items,
    confidence,
    warnings,
  };
}

function isoToday(now) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function emptyReceipt(now = new Date(), warnings = []) {
  return {
    store: '',
    date: isoToday(now),
    currency: 'EUR',
    total: null,
    items: [],
    confidence: null,
    warnings,
  };
}
