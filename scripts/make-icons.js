#!/usr/bin/env node
'use strict';
/* global document */
// Draws every icon of the web app and the Chrome extension from one description of the mark, so they stay in
// step. Run it after changing the mark:  npm run icons
// Needs Playwright's Chromium (the same one the end-to-end tests use) to turn SVG into PNG.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer } = require('./serve.js');

const ROOT = path.resolve(__dirname, '..');
// Flat fills on purpose: a gradient makes each PNG thirty times bigger for a difference nobody sees at icon size.
const TEAL = '#0f766e';
const RED = '#c4301c';

/* The mark on a 64-unit square.
   shape 'tile': rounded square with transparent corners (browser tabs, install dialogs, the extension toolbar)
   shape 'full': fills the square (Android crops it to its own shape, iOS rounds it): the glyph is drawn smaller
                 so it stays inside the safe middle
   pad: transparent margin around a tile, in units (the Chrome Web Store asks for 16px of 128) */
function mark({ shape = 'tile', color = TEAL, pad = 0 } = {}) {
  const glyph = shape === 'full' ? 0.84 : 1;
  const tile = 64 - pad * 2;
  const k = tile / 64;
  const body = shape === 'full'
    ? `<rect width="64" height="64" fill="${color}"/>`
    : `<rect x="${pad}" y="${pad}" width="${tile}" height="${tile}" rx="${15 * k}" fill="${color}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
${body}
<g transform="translate(32 32) scale(${glyph * k}) translate(-32 -32)">
<rect x="25.5" y="13" width="13" height="24" rx="6.5" fill="#fff"/>
<path d="M19 31a13 13 0 0 0 26 0M32 44v7M25 51h14" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/>
</g>
</svg>
`;
}

const PNGS = [
  ['icons/favicon-32.png', 32, {}],
  ['icons/icon-192.png', 192, {}],
  ['icons/icon-512.png', 512, {}],
  ['icons/maskable-192.png', 192, { shape: 'full' }],
  ['icons/maskable-512.png', 512, { shape: 'full' }],
  ['icons/apple-touch-icon.png', 180, { shape: 'full' }],
  ['extension/icons/icon-16.png', 16, {}],
  ['extension/icons/icon-32.png', 32, {}],
  ['extension/icons/icon-48.png', 48, {}],
  ['extension/icons/icon-128.png', 128, { pad: 8 }],
  ['extension/icons/live-16.png', 16, { color: RED }],
  ['extension/icons/live-32.png', 32, { color: RED }],
  ['extension/icons/live-48.png', 48, { color: RED }],
];

/* The picture shown when the address is shared (1200 x 630). */
const social = base => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: "Anek Bangla"; font-weight: 100 800; src: url(${base}fonts/anek-bangla-bengali.woff2) format("woff2"); unicode-range: U+0951-0952, U+0964-0965, U+0980-09FE, U+200C-200D, U+25CC; }
@font-face { font-family: "Anek Bangla"; font-weight: 100 800; src: url(${base}fonts/anek-bangla-latin.woff2) format("woff2"); }
html, body { margin: 0; }
body { width: 1200px; height: 630px; display: flex; align-items: center; gap: 64px; padding: 0 96px; box-sizing: border-box;
  background: #0f766e; color: #fff; font-family: "Anek Bangla", sans-serif; }
.tile { flex: none; width: 240px; height: 240px; border-radius: 56px; background: rgb(255 255 255 / .14); display: grid; place-items: center; }
.tile svg { width: 150px; height: 150px; }
h1 { margin: 0; font-size: 92px; font-weight: 700; letter-spacing: -.02em; line-height: 1.05; }
p { margin: 18px 0 0; font-size: 42px; font-weight: 500; opacity: .92; line-height: 1.3; }
</style></head><body>
<div class="tile"><svg viewBox="13 9 38 46"><rect x="25.5" y="13" width="13" height="24" rx="6.5" fill="#fff"/><path d="M19 31a13 13 0 0 0 26 0M32 44v7M25 51h14" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></svg></div>
<div><h1>Amirus Dictator</h1><p lang="bn">বাংলা ও ইংরেজি ভয়েস টাইপিং</p><p>Free Bengali and English voice typing</p></div>
</body></html>`;

async function main() {
  fs.mkdirSync(path.join(ROOT, 'icons'), { recursive: true });
  fs.mkdirSync(path.join(ROOT, 'extension/icons'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'icons/favicon.svg'), mark());

  const { server, url } = await startServer({ port: 0, root: ROOT });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [file, size, options] of PNGS) {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${mark(options)}`);
      // iOS paints transparent pixels black, so its icon and the full-bleed ones keep an opaque background.
      await page.screenshot({ path: path.join(ROOT, file), omitBackground: options.shape !== 'full', clip: { x: 0, y: 0, width: size, height: size } });
      console.log(file);
    }
    await page.setViewportSize({ width: 1200, height: 630 });
    await page.setContent(social(url));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(ROOT, 'icons/og.png') });
    console.log('icons/og.png');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch(err => { console.error(err); process.exit(1); });
