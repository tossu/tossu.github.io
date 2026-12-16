(() => {
  'use strict';

  const STORAGE_KEY = 'kortti.cards.v1';

  const FORMATS = [
    { id: 'code128', label: 'Code 128', twoD: false },
    { id: 'ean13', label: 'EAN-13', twoD: false },
    { id: 'ean8', label: 'EAN-8', twoD: false },
    { id: 'upca', label: 'UPC-A', twoD: false },
    { id: 'upce', label: 'UPC-E', twoD: false },
    { id: 'code39', label: 'Code 39', twoD: false },
    { id: 'code93', label: 'Code 93', twoD: false },
    { id: 'interleaved2of5', label: 'ITF (Interleaved 2 of 5)', twoD: false },
    { id: 'rationalizedCodabar', label: 'Codabar', twoD: false },
    { id: 'qrcode', label: 'QR Code', twoD: true },
    { id: 'datamatrix', label: 'Data Matrix', twoD: true },
    { id: 'pdf417', label: 'PDF417', twoD: true },
    { id: 'azteccode', label: 'Aztec Code', twoD: true }
  ];

  const FORMAT_BY_ID = new Map(FORMATS.map((f) => [f.id, f]));

  // @zxing/library BarcodeFormat enum -> bwip-js bcid
  const ZXING_TO_FORMAT = {
    0: 'azteccode',
    1: 'rationalizedCodabar',
    2: 'code39',
    3: 'code93',
    4: 'code128',
    5: 'datamatrix',
    6: 'ean8',
    7: 'ean13',
    8: 'interleaved2of5',
    9: null,
    10: 'pdf417',
    11: 'qrcode',
    12: null,
    13: null,
    14: 'upca',
    15: 'upce',
    16: null,
    17: null,
    18: null,
    19: null
  };

  const $ = (id) => document.getElementById(id);

  const el = {
    count: $('card-count'),
    views: {
      list: $('view-list'),
      detail: $('view-detail'),
      add: $('view-add')
    },
    cardList: $('card-list'),
    emptyState: $('empty-state'),
    detailName: $('detail-name'),
    detailFormat: $('detail-format'),
    detailCode: $('detail-code'),
    barcodeCard: $('barcode-card'),
    barcodeCanvas: $('barcode-canvas'),
    barcodeFallback: $('barcode-fallback'),
    deleteBtn: $('delete-btn'),
    copyBtn: $('copy-btn'),
    nameInput: $('name-input'),
    codeInput: $('code-input'),
    formatSelect: $('format-select'),
    hideValueInput: $('hide-value-input'),
    preview: $('preview'),
    previewCanvas: $('preview-canvas'),
    previewFallback: $('preview-fallback'),
    addError: $('add-error'),
    scanBtn: $('scan-btn'),
    scanner: $('scanner'),
    video: $('video'),
    scanStatus: $('scan-status'),
    scanCancel: $('scan-cancel'),
    saveBtn: $('save-btn'),
    fullscreen: $('fullscreen'),
    fullscreenName: $('fullscreen-name'),
    fullscreenCanvas: $('fullscreen-canvas'),
    fullscreenCode: $('fullscreen-code'),
    toast: $('toast')
  };

  let cards = loadCards();
  let currentCard = null;
  let scanControls = null;
  let scanReader = null;
  let scanning = false;
  let beepContext = null;
  let toastTimer = null;
  let previewTimer = null;

  /* ---------- storage ---------- */

  function loadCards() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.barcode === 'string');
    } catch (err) {
      return [];
    }
  }

  function saveCards() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cards));
      return true;
    } catch (err) {
      showToast('Could not save — storage is full or blocked.');
      return false;
    }
  }

  function newId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- rendering helpers ---------- */

  function formatLabel(formatId) {
    const fmt = FORMAT_BY_ID.get(formatId);
    return fmt ? fmt.label : 'Number only';
  }

  function isTwoD(formatId) {
    const fmt = FORMAT_BY_ID.get(formatId);
    return !!fmt && fmt.twoD;
  }

  function drawBarcode(canvas, barcode, formatId, scale) {
    if (!formatId || !window.bwipjs) throw new Error('No renderer for this format');
    const options = {
      bcid: formatId,
      text: barcode,
      scale: isTwoD(formatId) ? Math.max(scale, 5) : scale,
      paddingwidth: 8,
      paddingheight: 8,
      backgroundcolor: 'FFFFFF'
    };
    if (!isTwoD(formatId)) {
      options.height = 18;
    }
    bwipjs.toCanvas(canvas, options);
  }

  function renderInto(canvas, fallbackEl, barcode, formatId, scale, hideText) {
    canvas.hidden = false;
    fallbackEl.hidden = true;
    try {
      drawBarcode(canvas, barcode, formatId, scale);
      return true;
    } catch (err) {
      canvas.hidden = true;
      if (!hideText) {
        fallbackEl.textContent = barcode;
        fallbackEl.hidden = false;
      }
      return false;
    }
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, 2400);
  }

  function showError(message) {
    el.addError.textContent = message || '';
    el.addError.hidden = !message;
  }

  /* ---------- list ---------- */

  function renderList() {
    el.cardList.textContent = '';
    el.cardList.hidden = cards.length === 0;
    el.emptyState.hidden = cards.length !== 0;
    el.count.textContent = cards.length === 0 ? '' : cards.length + (cards.length === 1 ? ' card' : ' cards');

    const sorted = cards.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    for (const card of sorted) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.className = 'card-link';
      link.href = '#/card/' + encodeURIComponent(card.id);

      const main = document.createElement('div');
      main.className = 'card-main';

      const name = document.createElement('span');
      name.className = 'card-name';
      name.textContent = card.name;

      const sub = document.createElement('span');
      sub.className = 'card-sub';
      sub.textContent = card.hideValue
        ? formatLabel(card.format)
        : formatLabel(card.format) + ' · ' + card.barcode;

      const chevron = document.createElement('span');
      chevron.className = 'chevron';
      chevron.textContent = '›';
      chevron.setAttribute('aria-hidden', 'true');

      main.append(name, sub);
      link.append(main, chevron);
      li.append(link);
      el.cardList.append(li);
    }
  }

  /* ---------- detail ---------- */

  function showDetail(id) {
    const card = cards.find((c) => c.id === id);
    if (!card) {
      location.replace('#/');
      return;
    }
    currentCard = card;
    el.detailName.textContent = card.name;
    el.detailCode.textContent = card.barcode;
    el.detailCode.hidden = !!card.hideValue;
    el.copyBtn.hidden = !!card.hideValue;
    el.detailFormat.textContent = formatLabel(card.format);
    renderInto(el.barcodeCanvas, el.barcodeFallback, card.barcode, card.format, 3, !!card.hideValue);
    setView('detail');
  }

  function deleteCurrentCard() {
    if (!currentCard) return;
    const ok = window.confirm('Delete "' + currentCard.name + '"? This cannot be undone.');
    if (!ok) return;
    cards = cards.filter((c) => c.id !== currentCard.id);
    saveCards();
    currentCard = null;
    location.hash = '#/';
    showToast('Card deleted');
  }

  async function copyBarcode() {
    if (!currentCard || currentCard.hideValue) return;
    const text = currentCard.barcode;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      }
      showToast('Barcode number copied');
    } catch (err) {
      showToast('Copy failed');
    }
  }

  function openFullscreen() {
    if (!currentCard) return;
    el.fullscreenName.textContent = currentCard.name;
    el.fullscreenCode.textContent = currentCard.barcode;
    el.fullscreenCode.hidden = !!currentCard.hideValue;
    renderInto(el.fullscreenCanvas, el.fullscreenCode, currentCard.barcode, currentCard.format, 12, !!currentCard.hideValue);
    el.fullscreen.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeFullscreen() {
    el.fullscreen.hidden = true;
    document.body.style.overflow = '';
  }

  /* ---------- add form ---------- */

  function buildFormatOptions() {
    el.formatSelect.textContent = '';
    for (const fmt of FORMATS) {
      const option = document.createElement('option');
      option.value = fmt.id;
      option.textContent = fmt.label;
      el.formatSelect.append(option);
    }
    const unknown = document.createElement('option');
    unknown.value = '';
    unknown.textContent = 'Unknown / show number only';
    el.formatSelect.append(unknown);
    el.formatSelect.value = 'code128';
  }

  function resetAddForm() {
    stopScan();
    el.nameInput.value = '';
    el.codeInput.value = '';
    el.formatSelect.value = 'code128';
    el.hideValueInput.checked = false;
    el.preview.hidden = true;
    showError('');
  }

  function updatePreview() {
    const barcode = el.codeInput.value.trim();
    if (!barcode) {
      el.preview.hidden = true;
      showError('');
      return;
    }
    el.preview.hidden = false;
    const format = el.formatSelect.value;
    const ok = renderInto(el.previewCanvas, el.previewFallback, barcode, format, 2);
    showError(ok || !format ? '' : 'This number does not fit the selected format. Pick another format or "Unknown".');
  }

  function saveNewCard() {
    const name = el.nameInput.value.trim();
    const barcode = el.codeInput.value.trim();
    const format = el.formatSelect.value || null;

    if (!name) {
      showError('Give the card a name.');
      el.nameInput.focus();
      return;
    }
    if (!barcode) {
      showError('Scan the barcode or type its number.');
      el.codeInput.focus();
      return;
    }

    const card = {
      id: newId(),
      name,
      barcode,
      format,
      hideValue: el.hideValueInput.checked,
      createdAt: Date.now()
    };
    cards.push(card);
    if (!saveCards()) {
      cards.pop();
      return;
    }
    showError('');
    el.nameInput.value = '';
    el.codeInput.value = '';
    el.hideValueInput.checked = false;
    el.preview.hidden = true;
    location.hash = '#/card/' + encodeURIComponent(card.id);
    showToast('Card saved');
  }

  /* ---------- scanning ---------- */

  function beep() {
    try {
      if (!beepContext) beepContext = new (window.AudioContext || window.webkitAudioContext)();
      const osc = beepContext.createOscillator();
      const gain = beepContext.createGain();
      osc.type = 'square';
      osc.frequency.value = 1046;
      gain.gain.setValueAtTime(0.08, beepContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, beepContext.currentTime + 0.14);
      osc.connect(gain).connect(beepContext.destination);
      osc.start();
      osc.stop(beepContext.currentTime + 0.15);
    } catch (err) { /* sound is optional */ }
    if (navigator.vibrate) navigator.vibrate(80);
  }

  function stopScan() {
    scanning = false;
    if (scanControls) {
      try { scanControls.stop(); } catch (err) { /* ignore */ }
      scanControls = null;
    }
    if (scanReader) {
      try { scanReader = null; } catch (err) { /* ignore */ }
    }
    if (el.video.srcObject) {
      el.video.srcObject.getTracks().forEach((track) => track.stop());
      el.video.srcObject = null;
    }
    el.scanner.hidden = true;
    el.scanBtn.hidden = false;
  }

  async function startScan() {
    showError('');
    if (!window.ZXingBrowser) {
      showError('Scanner library failed to load. Reload the page or enter the number manually.');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError('Camera not available. Enter the barcode number manually.');
      return;
    }
    if (!window.isSecureContext) {
      showError('Camera needs HTTPS. Open this site over https:// or enter the number manually.');
      return;
    }

    el.scanner.hidden = false;
    el.scanBtn.hidden = true;
    el.scanStatus.textContent = 'Starting camera…';
    scanning = true;

    try {
      scanReader = new ZXingBrowser.BrowserMultiFormatReader(null, { delayBetweenScanAttempts: 200 });
      scanControls = await scanReader.decodeFromConstraints(
        { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
        el.video,
        (result, error, controls) => {
          if (!scanning || !result) return;
          scanning = false;
          const rawFormat = typeof result.getBarcodeFormat === 'function' ? result.getBarcodeFormat() : null;
          const formatId = ZXING_TO_FORMAT[rawFormat] || null;
          const text = result.getText();

          try { controls.stop(); } catch (err) { /* ignore */ }
          if (el.video.srcObject) {
            el.video.srcObject.getTracks().forEach((track) => track.stop());
          }
          scanControls = null;
          el.scanner.hidden = true;
          el.scanBtn.hidden = false;

          beep();
          el.codeInput.value = text;
          el.formatSelect.value = formatId || '';
          el.preview.hidden = false;
          const rendered = renderInto(el.previewCanvas, el.previewFallback, text, formatId, 2);
          showError(rendered ? '' : 'Scanned code has no renderer here — saved as a number. Pick a format if you know it.');
          el.nameInput.focus({ preventScroll: true });
          if (!el.nameInput.value.trim()) {
            el.nameInput.scrollIntoView({ block: 'center', behavior: 'smooth' });
          }
          showToast('Barcode scanned');
        }
      );
      if (!scanning) {
        try { scanControls && scanControls.stop(); } catch (err) { /* ignore */ }
        scanControls = null;
        return;
      }
      el.scanStatus.textContent = 'Point the camera at the barcode…';
    } catch (err) {
      scanning = false;
      stopScan();
      const name = err && err.name ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        showError('Camera permission was denied. Allow camera access or enter the number manually.');
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        showError('No usable camera found. Enter the barcode number manually.');
      } else {
        showError('Could not start the camera. Enter the barcode number manually.');
      }
    }
  }

  /* ---------- routing ---------- */

  function setView(name) {
    for (const key of Object.keys(el.views)) {
      el.views[key].hidden = key !== name;
    }
    window.scrollTo(0, 0);
  }

  function route() {
    const hash = location.hash.replace(/^#/, '') || '/';

    if (hash === '/' || hash === '') {
      renderList();
      setView('list');
      return;
    }

    if (hash === '/add') {
      setView('add');
      return;
    }

    const match = hash.match(/^\/card\/(.+)$/);
    if (match) {
      showDetail(decodeURIComponent(match[1]));
      return;
    }

    location.replace('#/');
  }

  /* ---------- wiring ---------- */

  buildFormatOptions();

  el.deleteBtn.addEventListener('click', deleteCurrentCard);
  el.copyBtn.addEventListener('click', copyBarcode);
  el.barcodeCard.addEventListener('click', openFullscreen);
  el.fullscreen.addEventListener('click', closeFullscreen);
  el.scanBtn.addEventListener('click', startScan);
  el.scanCancel.addEventListener('click', stopScan);
  el.saveBtn.addEventListener('click', saveNewCard);

  el.codeInput.addEventListener('input', () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, 200);
  });
  el.formatSelect.addEventListener('change', updatePreview);

  el.nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') el.codeInput.focus();
  });
  el.codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveNewCard();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!el.fullscreen.hidden) closeFullscreen();
      else if (!el.scanner.hidden) stopScan();
    }
  });

  window.addEventListener('hashchange', () => {
    if (location.hash === '#/add' || location.hash === '#/add/') {
      if (el.views.add.hidden) resetAddForm();
    } else {
      stopScan();
    }
    route();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && scanning) stopScan();
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' ||
      location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* offline support is optional */ });
    });
  }

  route();
})();
