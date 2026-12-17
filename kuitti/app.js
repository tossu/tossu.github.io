// Kuitti — single-page receipt reader. Vanilla JS, no framework.

import { readReceipt, setStatusHandler } from './ocr.js';
import { emptyReceipt, parseAmount } from './parser.js';
import {
  loadReceipts, upsertReceipt, deleteReceipt, getReceipt, newId, normalizeReceipt,
  sortByDateDesc, toJson, toCsv, parseImport,
} from './storage.js';

const app = document.getElementById('app');
const CURRENCIES = ['EUR', 'USD', 'GBP'];

/** Draft currently in the review view. */
let draft = null;
/** Stored receipt currently being edited in the detail view. */
let editingStored = null;

const scan = { phase: 'idle', message: '', error: '', file: null };

setStatusHandler((message) => {
  if (scan.phase !== 'working') return;
  scan.message = message;
  const el = document.getElementById('scan-status');
  if (el) el.textContent = message;
});

// ---------- helpers ----------

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtMoney(value, currency = 'EUR') {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  try {
    return new Intl.NumberFormat('fi-FI', { style: 'currency', currency }).format(Number(value));
  } catch (_) {
    return `${Number(value).toFixed(2)} ${currency}`;
  }
}

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('fi-FI');
}

function num(value) {
  const parsed = parseAmount(value);
  return parsed == null ? null : parsed;
}

function inputMoney(value) {
  if (value == null || value === '') return '';
  return String(value).replace('.', ',');
}

function itemsSum(items) {
  return Math.round(items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0) * 100) / 100;
}

function download(fileName, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- router ----------

function render() {
  const parts = (location.hash || '#/scan').replace(/^#/, '').split('/').filter(Boolean);
  const view = parts[0] || 'scan';
  const id = parts[1] || null;

  document.querySelectorAll('.tabs a').forEach((a) => {
    const active = (view === 'scan' && a.dataset.tab === 'scan') || (view !== 'scan' && a.dataset.tab === 'kuitit');
    a.classList.toggle('active', active);
  });

  draft = draft || null;

  if (view === 'kuitit' && id) {
    if (!editingStored || editingStored.id !== id) {
      const stored = getReceipt(id);
      editingStored = stored ? structuredClone(stored) : null;
    }
  }

  if (view === 'review') {
    renderEditor(draft, true);
  } else if (view === 'kuitit' && id) {
    renderEditor(editingStored, false);
  } else if (view === 'kuitit') {
    renderList();
  } else {
    renderScan();
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', () => {
  editingStored = null;
  render();
});

// ---------- scan view ----------

function renderScan() {
  const working = scan.phase === 'working';
  const error = scan.phase === 'error';

  app.innerHTML = `
    <section class="card scan-card">
      <h1>Skannaa kuitti</h1>
      <p class="muted">Ota kuva kuitista tai valitse kuvatiedosto. Sovellus lukee kaupan, päivämäärän, rivit ja loppusumman.</p>

      ${working ? `
        <div class="progress">
          <div class="spinner" aria-hidden="true"></div>
          <p id="scan-status">${esc(scan.message || 'Käsitellään…')}</p>
          <p class="muted small">Ensimmäinen skannaus lataa OCR-moottorin, mikä voi kestää hetken.</p>
        </div>
      ` : `
        <label class="btn primary big" for="camera-input">📷 Kuvaa kuitti</label>
        <input id="camera-input" type="file" accept="image/*" capture="environment" hidden>
        <label class="btn big" for="file-input">🖼 Valitse kuva</label>
        <input id="file-input" type="file" accept="image/*" hidden>
        <p class="muted small">Valitse kuva galleriasta tai tiedostosta. Voit myös pudottaa kuvan tähän.</p>
      `}

      ${error ? `<div class="alert error">${esc(scan.error || 'Tunnistus epäonnistui.')}</div>
        <div class="row">
          <button class="btn" id="retry">Yritä uudelleen</button>
          <button class="btn ghost" id="manual">Syötä käsin</button>
        </div>` : ''}
    </section>

    ${renderRecent()}
  `;

  const onFilePicked = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      scan.phase = 'error';
      scan.error = 'Valittu tiedosto ei ole kuva.';
      render();
      return;
    }
    handleFile(file);
  };

  for (const id of ['camera-input', 'file-input']) {
    const input = document.getElementById(id);
    if (input) input.addEventListener('change', onFilePicked);
  }

  if (!working) {
    const card = app.querySelector('.scan-card');
    if (card) {
      card.addEventListener('dragover', (event) => {
        event.preventDefault();
        card.classList.add('dragover');
      });
      card.addEventListener('dragleave', () => card.classList.remove('dragover'));
      card.addEventListener('drop', (event) => {
        event.preventDefault();
        card.classList.remove('dragover');
        const file = event.dataTransfer?.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
          scan.phase = 'error';
          scan.error = 'Pudotettu tiedosto ei ole kuva.';
          render();
          return;
        }
        handleFile(file);
      });
    }
  }

  const retry = document.getElementById('retry');
  if (retry) {
    retry.addEventListener('click', () => {
      scan.phase = 'idle';
      scan.error = '';
      render();
    });
  }
  const manual = document.getElementById('manual');
  if (manual) manual.addEventListener('click', startManual);
}

function renderRecent() {
  const receipts = sortByDateDesc(loadReceipts()).slice(0, 3);
  if (!receipts.length) return '';
  return `
    <section class="card">
      <h2>Viimeisimmät</h2>
      <ul class="receipt-list">
        ${receipts.map((r) => `
          <li>
            <a class="receipt-link" href="#/kuitit/${esc(r.id)}">
              <span class="receipt-store">${esc(r.store || 'Tuntematon kauppa')}</span>
              <span class="receipt-meta">${fmtDate(r.date)} · ${esc((r.items || []).length)} riviä</span>
              <span class="receipt-total">${fmtMoney(r.total, r.currency)}</span>
            </a>
          </li>
        `).join('')}
      </ul>
    </section>
  `;
}

async function handleFile(file) {
  scan.phase = 'working';
  scan.message = 'Valmistellaan kuvaa…';
  scan.error = '';
  scan.file = file;
  render();

  try {
    const parsed = await readReceipt(file);
    draft = { ...parsed, id: newId() };
    scan.phase = 'idle';
    scan.file = null;
    navigate('#/review');
  } catch (err) {
    console.error(err);
    scan.phase = 'error';
    scan.error = `Tunnistus epäonnistui: ${err?.message || 'tuntematon virhe'}`;
    render();
  }
}

function startManual() {
  draft = { ...emptyReceipt(), id: newId() };
  scan.phase = 'idle';
  scan.error = '';
  navigate('#/review');
}

function navigate(hash) {
  if (location.hash === hash) {
    render();
  } else {
    location.hash = hash;
  }
}

// ---------- editor (review + detail) ----------

function renderEditor(receipt, isDraft) {
  if (!receipt) {
    app.innerHTML = `
      <section class="card">
        <h1>Kuittia ei löytynyt</h1>
        <p class="muted">Se on saatettu poistaa.</p>
        <a class="btn" href="#/kuitit">Takaisin kuittilistaan</a>
      </section>`;
    return;
  }

  const items = receipt.items || [];
  const sum = itemsSum(items);
  const totalNumber = Number(receipt.total);
  const mismatch = Number.isFinite(totalNumber) && items.length
    ? Math.abs(sum - totalNumber) > 0.05
    : false;

  app.innerHTML = `
    <section class="card">
      <div class="editor-head">
        <h1>${isDraft ? 'Tarkista tiedot' : 'Muokkaa kuittia'}</h1>
        <span class="badge">${isDraft ? 'OCR' : 'Tallennettu'}</span>
      </div>

      ${receipt.warnings?.length ? `
        <ul class="warnings">
          ${receipt.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}
        </ul>` : ''}

      <div class="form-grid">
        <label>
          <span>Kauppa</span>
          <input data-field="store" type="text" value="${esc(receipt.store)}" placeholder="Kaupan nimi" autocomplete="off">
        </label>
        <label>
          <span>Päivämäärä</span>
          <input data-field="date" type="date" value="${esc(receipt.date)}">
        </label>
        <label>
          <span>Loppusumma</span>
          <input data-field="total" type="text" inputmode="decimal" value="${esc(inputMoney(receipt.total))}" placeholder="0,00">
        </label>
        <label>
          <span>Valuutta</span>
          <select data-field="currency">
            ${CURRENCIES.map((c) => `<option value="${c}" ${receipt.currency === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </label>
      </div>

      <div class="items-head">
        <h2>Rivit</h2>
        <button class="btn small" id="add-item" type="button">+ Lisää rivi</button>
      </div>

      <div class="items">
        ${items.length ? items.map((it, i) => `
          <div class="item-row">
            <input class="item-name" data-item="${i}" data-key="name" type="text" value="${esc(it.name)}" placeholder="Tuote" aria-label="Tuote ${i + 1}">
            <input class="item-amount" data-item="${i}" data-key="amount" type="text" inputmode="decimal" value="${esc(inputMoney(it.amount))}" placeholder="Summa" aria-label="Rivisumma">
            <button class="icon-btn" data-remove="${i}" type="button" aria-label="Poista rivi">✕</button>
          </div>
        `).join('') : '<p class="muted small">Ei rivejä. Lisää rivi tai tallenna pelkkä summa.</p>'}
      </div>

      <div class="sum-line">
        <span>Rivien summa: <strong>${fmtMoney(mismatch ? sum : (Number.isFinite(totalNumber) ? totalNumber : sum), receipt.currency)}</strong></span>
        ${mismatch ? `<span class="warn">Erotus ${fmtMoney(totalNumber - sum, receipt.currency)}</span>` : ''}
        ${items.length ? '<button class="btn small ghost" id="use-sum" type="button">Käytä rivien summaa</button>' : ''}
      </div>

      <div class="row actions">
        <button class="btn primary" id="save" type="button">Tallenna</button>
        <button class="btn ghost" id="cancel" type="button">${isDraft ? 'Hylkää' : 'Takaisin'}</button>
        ${isDraft ? '' : '<button class="btn danger" id="delete" type="button">Poista</button>'}
      </div>
    </section>
  `;

  const target = () => receipt;

  app.querySelectorAll('[data-field]').forEach((input) => {
    input.addEventListener('input', () => {
      const field = input.dataset.field;
      if (field === 'total') target().total = num(input.value);
      else target()[field] = input.value;
      if (field === 'total' || field === 'currency' || field === 'date') refreshSumLine();
    });
    input.addEventListener('change', () => {
      const field = input.dataset.field;
      if (field === 'currency') {
        target().currency = input.value;
        refreshSumLine();
      }
    });
  });

  app.querySelectorAll('[data-item]').forEach((input) => {
    input.addEventListener('input', () => {
      const index = Number(input.dataset.item);
      const key = input.dataset.key;
      const item = target().items[index];
      if (!item) return;
      if (key === 'name') item.name = input.value;
      else item.amount = num(input.value);
      refreshSumLine();
    });
  });

  app.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      target().items.splice(Number(btn.dataset.remove), 1);
      renderEditor(target(), isDraft);
    });
  });

  document.getElementById('add-item')?.addEventListener('click', () => {
    target().items.push({ name: '', amount: null });
    renderEditor(target(), isDraft);
  });

  document.getElementById('use-sum')?.addEventListener('click', () => {
    target().total = itemsSum(target().items);
    renderEditor(target(), isDraft);
  });

  document.getElementById('save')?.addEventListener('click', () => {
    const clean = normalizeReceipt(target());
    upsertReceipt(clean);
    if (isDraft) draft = null;
    else editingStored = clean;
    navigate('#/kuitit');
  });

  document.getElementById('cancel')?.addEventListener('click', () => {
    if (isDraft) {
      draft = null;
      navigate('#/scan');
    } else {
      editingStored = null;
      navigate('#/kuitit');
    }
  });

  document.getElementById('delete')?.addEventListener('click', () => {
    if (!confirm('Poistetaanko kuitti varmasti?')) return;
    deleteReceipt(receipt.id);
    editingStored = null;
    navigate('#/kuitit');
  });
}

function refreshSumLine() {
  const receipt = location.hash.startsWith('#/review') ? draft : editingStored;
  if (!receipt) return;
  const node = app.querySelector('.sum-line');
  if (!node) return;
  const items = receipt.items || [];
  const sum = itemsSum(items);
  const total = Number(receipt.total);
  const mismatch = Number.isFinite(total) && items.length ? Math.abs(sum - total) > 0.05 : false;
  node.innerHTML = `
    <span>Rivien summa: <strong>${fmtMoney(mismatch ? sum : (Number.isFinite(total) ? total : sum), receipt.currency)}</strong></span>
    ${mismatch ? `<span class="warn">Erotus ${fmtMoney(total - sum, receipt.currency)}</span>` : ''}
    ${items.length ? '<button class="btn small ghost" id="use-sum" type="button">Käytä rivien summaa</button>' : ''}
  `;
  node.querySelector('#use-sum')?.addEventListener('click', () => {
    receipt.total = sum;
    renderEditor(receipt, location.hash.startsWith('#/review'));
  });
}

// ---------- list view ----------

function renderList() {
  const receipts = sortByDateDesc(loadReceipts());
  const total = Math.round(receipts.reduce((acc, r) => acc + (Number(r.total) || 0), 0) * 100) / 100;

  app.innerHTML = `
    <section class="card">
      <div class="editor-head">
        <h1>Kuitit</h1>
        <span class="badge">${receipts.length} kuittia</span>
      </div>
      <p class="muted">Yhteensä ${fmtMoney(total)} (EUR-kuitit).</p>

      ${receipts.length ? `
        <ul class="receipt-list">
          ${receipts.map((r) => `
            <li>
              <a class="receipt-link" href="#/kuitit/${esc(r.id)}">
                <span class="receipt-store">${esc(r.store || 'Tuntematon kauppa')}</span>
                <span class="receipt-meta">${fmtDate(r.date)} · ${esc((r.items || []).length)} riviä</span>
                <span class="receipt-total">${fmtMoney(r.total, r.currency)}</span>
              </a>
            </li>
          `).join('')}
        </ul>
      ` : `
        <div class="empty">
          <p>Ei vielä kuittaja.</p>
          <a class="btn primary" href="#/scan">Skannaa ensimmäinen kuitti</a>
        </div>
      `}

      <div class="row actions">
        <button class="btn small" id="export-json" type="button" ${receipts.length ? '' : 'disabled'}>Vie JSON</button>
        <button class="btn small" id="export-csv" type="button" ${receipts.length ? '' : 'disabled'}>Vie CSV</button>
        <label class="btn small ghost" for="import-json">Tuo JSON</label>
        <input id="import-json" type="file" accept="application/json,.json" hidden>
      </div>
      <p id="io-status" class="muted small" role="status"></p>
    </section>
  `;

  const statusEl = document.getElementById('io-status');
  document.getElementById('export-json')?.addEventListener('click', () => {
    download(`kuitti-${new Date().toISOString().slice(0, 10)}.json`, toJson(loadReceipts()), 'application/json');
  });
  document.getElementById('export-csv')?.addEventListener('click', () => {
    download(`kuitti-${new Date().toISOString().slice(0, 10)}.csv`, `\uFEFF${toCsv(loadReceipts())}`, 'text/csv;charset=utf-8');
  });
  document.getElementById('import-json')?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const imported = parseImport(await file.text());
      for (const r of imported) upsertReceipt({ ...normalizeReceipt(r), id: r.id || newId() });
      if (statusEl) statusEl.textContent = `Tuotu ${imported.length} kuittia.`;
      setTimeout(render, 400);
    } catch (err) {
      if (statusEl) statusEl.textContent = `Tuonti epäonnistui: ${err.message}`;
    }
  });
}

// ---------- start ----------

if (!location.hash) location.hash = '#/scan';
render();
