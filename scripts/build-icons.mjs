// Regenerates all app icons from one inline SVG (egg on meadow green).
// Usage: node scripts/build-icons.mjs   (requires Playwright devDep)
//
// The egg is drawn at ~66% of the canvas so iOS's full-bleed rounded mask
// and Android's maskable circle (80% safe zone) both leave breathing room.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const BG = "#4A7C59";
const EGG = "#F7F5F0";
const SPOT = "#6D9E7A";

// viewBox is 512x512; egg spans y 96..420 (324 tall, ~63% of canvas), widest
// 256 across at y=296. Ovoid, not teardrop: a tall half-ellipse on top and a
// rounder one below, joined at the widest point so the outline stays convex
// and smooth all the way around (no cusp).
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>
  <path fill="${EGG}" d="M128 296
    A 128 200 0 0 1 384 296
    A 128 124 0 0 1 128 296 Z"/>
  <circle cx="214" cy="238" r="21" fill="${SPOT}"/>
  <circle cx="297" cy="276" r="16" fill="${SPOT}"/>
  <circle cx="244" cy="346" r="19" fill="${SPOT}"/>
</svg>`;

const targets = [
  ["public/icons/icon-512.png", 512],
  ["public/icons/icon-maskable-512.png", 512],
  ["public/icons/icon-192.png", 192],
  ["src/app/icon.png", 180],
  ["src/app/apple-icon.png", 180],
];

const browser = await chromium.launch();
for (const [rel, size] of targets) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<body style="margin:0">${svg.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`
  );
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file });
  await page.close();
  console.log(`${rel} (${size}x${size})`);
}
await browser.close();
