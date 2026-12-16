# Kortti

A static, single-page barcode card wallet. Store library card (and other) barcodes on your device and show them from your phone.

- Vanilla HTML, CSS and JS — no build step
- Barcodes are read with the phone camera via [`@zxing/browser`](https://github.com/zxing-js/browser) and drawn with [`bwip-js`](https://github.com/metafloor/bwip-js) (both vendored in `vendor/` so the app works offline)
- Cards live in `localStorage` (`kortti.cards.v1`) on the device only — nothing is uploaded
- Installable PWA (manifest + service worker), works offline after the first load
- One barcode per card. Cards can be added (scan or manual entry) and deleted — never edited

## Run locally

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

`localhost` is treated as a secure context, so the camera and service worker work there.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository.
2. Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. Open `https://<user>.github.io/<repo>/`.

All paths are relative, so it works from any sub-path. Camera access and the service worker require HTTPS, which GitHub Pages provides.

## Install as an app

- **Android / Chrome**: open the site → menu → *Install app* / *Add to Home screen*.
- **iPhone / Safari**: open the site → Share → *Add to Home Screen*. iOS has no install prompt; it launches in standalone mode from the home screen icon.

## Notes

- **Updates**: bump `CACHE` in `sw.js` (e.g. `kortti-v1` → `kortti-v2`) whenever you change any cached file, so installed clients pick up the new version on the next launch.
- **Camera** needs HTTPS or `localhost`. On plain HTTP (e.g. a phone hitting your LAN IP) the app shows a message and you can still add cards manually.
- **Storage** is per browser and per device. Clearing site data removes the cards. Moving to a new phone does not transfer them.
- **Supported formats**: Code 128, EAN-13, EAN-8, UPC-A, UPC-E, Code 39, Code 93, ITF, Codabar, QR Code, Data Matrix, PDF417, Aztec. Anything else is saved as a number and shown as text.
- **Backup**: there is no export; this is intentional for a minimal offline wallet.

## Files

```
index.html            single page: list, detail, add views
styles.css            styles
app.js                storage, hash routing, rendering, camera scanning
sw.js                 service worker (offline cache)
manifest.webmanifest  PWA manifest
icons/                app icons (svg + png)
vendor/               zxing-browser.min.js, bwip-js-min.js
```
