// OCR pipeline: image preprocessing + scribe.js-ocr recognition.
// scribe.js must be served from the same origin as this page (no CDN, no UMD build).

import scribe from './vendor/scribe.js-ocr/scribe.js';
import { parseReceipt } from './parser.js';

const MAX_DIM = 2000;
const JPEG_QUALITY = 0.9;
const LANGS = ['fin', 'eng'];

let engineReady = false;
let statusHandler = () => {};

export function setStatusHandler(fn) {
  statusHandler = typeof fn === 'function' ? fn : () => {};
}

function status(message) {
  try {
    statusHandler(message);
  } catch (_) {
    // UI errors must not break the OCR pipeline.
  }
}

const PROGRESS_TEXT = {
  importImage: 'Luetaan kuvaa…',
  importPDF: 'Luetaan tiedostoa…',
  recognize: 'Tunnistetaan tekstiä…',
  convert: 'Käsitellään tekstiä…',
};

async function ensureEngine() {
  if (engineReady) return;
  status('Ladataan OCR-moottoria (ensimmäisellä kerralla kestää hetken)…');
  scribe.opt.progressHandler = (msg) => {
    const label = PROGRESS_TEXT[msg?.type];
    if (label) status(label);
  };
  scribe.opt.warningHandler = (msg) => console.warn('[scribe]', msg);
  scribe.opt.errorHandler = (msg) => console.error('[scribe]', msg);
  await scribe.init({ ocr: true, font: true });
  engineReady = true;
}

/** Downscale a camera photo and re-encode it so OCR has less work to do. */
export async function preprocessImage(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (_) {
    bitmap = await loadViaImageElement(file);
  }

  const { width, height } = bitmap;
  const scale = Math.min(1, MAX_DIM / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (typeof bitmap.close === 'function') bitmap.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  return new File([blob], 'kuitti.jpg', { type: 'image/jpeg' });
}

function loadViaImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Kuvan avaaminen epäonnistui.'));
    };
    img.src = url;
  });
}

/**
 * Run OCR on one receipt photo and parse the recognized lines.
 * @param {File | Blob} file
 * @returns {Promise<ReturnType<typeof parseReceipt>>}
 */
export async function readReceipt(file) {
  status('Valmistellaan kuvaa…');
  const prepared = await preprocessImage(file);

  await ensureEngine();
  status('Tunnistetaan tekstiä…');

  let doc = null;
  try {
    doc = await scribe.openDocument([prepared]);
    await doc.recognize({ langs: LANGS, mode: 'speed' });

    const page = doc.getPage(0);
    const lines = (page?.lines || []).map((line) => {
      const words = (line.words || []).map((word) => ({
        text: word.text,
        conf: word.conf,
        bbox: word.bbox,
      }));
      return { text: words.map((w) => w.text).join(' '), words };
    });

    let text = '';
    try {
      text = String(await doc.exportData('text'));
    } catch (_) {
      text = lines.map((l) => l.text).join('\n');
    }

    return parseReceipt({ lines, text });
  } finally {
    status('Siivotaan…');
    if (doc) {
      try {
        await doc.close();
      } catch (err) {
        console.warn('Dokumentin sulkeminen epäonnistui', err);
      }
    }
  }
}
