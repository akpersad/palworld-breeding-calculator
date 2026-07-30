// Builds the Items tab's compact catalog from the raw paldb/kimpton scrape
// (data/items.json, see fetch-items.mjs).
//   node scripts/build-items.mjs
// Outputs:
//   src/data/items.json — craftable items + every material reachable from
//                         them + buildable structures; only the lazily loaded
//                         ItemsScreen chunk imports it
//   public/items/*.webp — icons for every kept item and structure
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const raw = JSON.parse(fs.readFileSync(path.join(root, "data/items.json"), "utf8"));

// Buildable structures only; category pages also list natural map objects.
const structures = Object.fromEntries(
  Object.entries(raw.structures).filter(([, s]) => Object.keys(s.materials).length > 0)
);

// Keep craftable items plus the closure of their materials.
const keep = new Set();
const queue = [];
for (const [code, it] of Object.entries(raw.items)) if (it.recipe) queue.push(code);
for (const s of Object.values(structures)) queue.push(...Object.keys(s.materials));
while (queue.length) {
  const code = queue.pop();
  if (keep.has(code)) continue;
  const it = raw.items[code];
  if (!it) throw new Error(`material ${code} missing from scrape`);
  keep.add(code);
  if (it.recipe) queue.push(...Object.keys(it.recipe.materials));
}

// The calculator assumes the recipe graph is a DAG; fail loudly if the game
// ever ships a cycle so a policy can be chosen deliberately.
{
  const state = new Map(); // 0 = visiting, 1 = done
  const visit = (code, path_) => {
    if (state.get(code) === 1) return;
    if (state.get(code) === 0)
      throw new Error(`recipe cycle: ${[...path_, code].join(" -> ")}`);
    state.set(code, 0);
    const rec = raw.items[code]?.recipe;
    if (rec) for (const m of Object.keys(rec.materials)) visit(m, [...path_, code]);
    state.set(code, 1);
  };
  for (const code of keep) visit(code, []);
}

// Icons: copy for every kept code; a missing file is tolerated (the UI falls
// back to a name tile) but logged so scrape gaps stay visible.
const iconSrc = path.join(root, "data/item-icons");
const iconDst = path.join(root, "public/items");
fs.rmSync(iconDst, { recursive: true, force: true });
fs.mkdirSync(iconDst, { recursive: true });
let missingIcons = [];
const copyIcon = (file) => {
  const src = path.join(iconSrc, file);
  if (!fs.existsSync(src)) {
    missingIcons.push(file);
    return false;
  }
  fs.copyFileSync(src, path.join(iconDst, file));
  return true;
};

const items = {};
for (const code of [...keep].sort()) {
  const it = raw.items[code];
  if (!it.name) throw new Error(`item ${code} has no name`);
  const o = { n: it.name };
  if (it.icon && copyIcon(it.icon)) o.i = it.icon;
  if (it.rarity) o.r = it.rarity;
  if (it.recipe) {
    const { yield: y, work, materials, stations, unlockLevel } = it.recipe;
    if (!(y >= 1)) throw new Error(`item ${code} has bad yield ${y}`);
    if (Object.keys(materials).length === 0) throw new Error(`item ${code} has empty recipe`);
    o.rec = { y, w: work, m: materials };
    if (stations.length) o.rec.s = stations;
    if (unlockLevel != null) o.rec.l = unlockLevel;
  }
  items[code] = o;
}

const outStructures = {};
for (const [code, s] of Object.entries(structures).sort(([a], [b]) => a.localeCompare(b))) {
  if (!s.name) throw new Error(`structure ${code} has no name`);
  const o = { n: s.name, c: s.category, m: s.materials };
  if (s.icon && copyIcon(s.icon)) o.i = s.icon;
  if (s.techLevel != null) o.l = s.techLevel;
  outStructures[code] = o;
}

const out = { items, structures: outStructures };
const dst = path.join(root, "src/data/items.json");
fs.writeFileSync(dst, JSON.stringify(out));

if (missingIcons.length) console.log(`missing icons (${missingIcons.length}): ${missingIcons.join(", ")}`);
const craftable = Object.values(items).filter((i) => i.rec).length;
console.log(
  `${Object.keys(items).length} items (${craftable} craftable), ${Object.keys(outStructures).length} structures, ${Math.round(fs.statSync(dst).size / 1024)}KB -> src/data/items.json`
);
