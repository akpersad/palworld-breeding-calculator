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

// viewBox is 512x512; egg spans y 84..424 (340 tall), widest 272, centered.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>
  <path fill="${EGG}" d="M256 84
    C 310 148, 392 208, 392 288
    C 392 364, 331 424, 256 424
    C 181 424, 120 364, 120 288
    C 120 208, 202 148, 256 84 Z"/>
  <circle cx="212" cy="232" r="21" fill="${SPOT}"/>
  <circle cx="299" cy="268" r="16" fill="${SPOT}"/>
  <circle cx="243" cy="340" r="19" fill="${SPOT}"/>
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
