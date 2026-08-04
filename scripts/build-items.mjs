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

// --- Gunpowder legacy-code merge (data audit 2026-08-04) --------------------
// The game reissued Gunpowder under a new internal id (Gunpowder -> Gunpowder2,
// same display name). Every ammo recipe references Gunpowder2, but the kimpton
// join keyed on the shared paldb slug and attached the Charcoal 2 + Sulfur 1
// recipe to the LEGACY code. Carry the recipe on the current code and drop the
// legacy one: nothing references it as a material and it is not separately
// obtainable in 1.0 (paldb.cc/en/Gunpowder's Code row reads Gunpowder2 and
// flags the old id unobtainable). Guarded so a re-scrape that fixes the join
// upstream makes this fall through cleanly.
{
  const legacy = raw.items.Gunpowder;
  const current = raw.items.Gunpowder2;
  if (legacy && current) {
    if (legacy.name !== current.name)
      throw new Error(`Gunpowder merge: names diverged (${legacy.name} vs ${current.name})`);
    if (current.recipe) throw new Error("Gunpowder merge: Gunpowder2 already has a recipe; drop this fix-up");
    if (!legacy.recipe) throw new Error("Gunpowder merge: legacy Gunpowder lost its recipe; re-check the scrape");
    current.recipe = legacy.recipe;
    if (!current.desc) current.desc = legacy.desc;
    const referenced = Object.values(raw.items).some((it) => it.recipe?.materials?.Gunpowder)
      || Object.values(raw.structures).some((s) => s.materials?.Gunpowder);
    if (referenced) throw new Error("Gunpowder merge: legacy code is still referenced; keep it");
    delete raw.items.Gunpowder;
  }
}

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
    // Stations (`rec.s`) were dropped 2026-08-04: the scraped station data
    // collapses station tiers and is systematically wrong. The raw scrape in
    // data/items.json still carries it for future re-sourcing.
    const { yield: y, work, materials, unlockLevel } = it.recipe;
    if (!(y >= 1)) throw new Error(`item ${code} has bad yield ${y}`);
    if (Object.keys(materials).length === 0) throw new Error(`item ${code} has empty recipe`);
    o.rec = { y, w: work, m: materials };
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

// --- Sanity checks (data audit 2026-08-04): fail the build on violation. ----
// (a) No duplicate display names: a duplicate means a legacy/reissued internal
//     id slipped through the join (that is exactly how the Gunpowder recipe
//     ended up on a dead code).
{
  const byName = {};
  for (const [code, it] of Object.entries(items)) (byName[it.n] ??= []).push(code);
  const dups = Object.entries(byName).filter(([, codes]) => codes.length > 1);
  if (dups.length)
    throw new Error(
      `duplicate item display names: ${dups.map(([n, c]) => `${n} (${c.join(", ")})`).join("; ")}`
    );
}
// (b) Every material referenced by any recipe or build cost either has its own
//     recipe or is a known raw (gathered/dropped) material. A recipe-less,
//     non-whitelisted material is a sign the recipe landed on the wrong code.
const RAW_MATERIALS = new Set([
  "AncientParts2", "AncientParts3", "BeastBone_Ancient", "Berries", "BerrySeeds", "Bone",
  "Carrot", "CarrotSeeds", "CaveMushroom", "Chromium", "Coal", "CopperOre", "CrudeOil",
  "Egg", "ElectricOrgan", "FireOrgan", "Honey", "Horn", "IceOrgan", "Lava_Ancient",
  "Leather", "Lettuce", "LettuceSeeds", "Lotus_attack_01", "Lotus_attack_02",
  "Lotus_hp_01", "Lotus_hp_02", "Lotus_stamina_01", "Lotus_stamina_02",
  "Lotus_weight_01", "Lotus_weight_02", "Lotus_workspeed_01", "Lotus_workspeed_02",
  "ManganeseOre", "Meat_BerryGoat", "Meat_Boar", "Meat_ChickenPal", "Meat_CowPal",
  "Meat_Deer", "Meat_Eagle", "Meat_GrassMammoth", "Meat_IceCrocodile", "Meat_IceDeer",
  "Meat_JellyfishFairy", "Meat_JellyfishGhost", "Meat_Kelpie", "Meat_LazyCatfish",
  "Meat_OctopusGirl", "Meat_SakuraSaurus", "Meat_SheepBall", "Meat_SwordCutlassFish",
  "MeteorDrop", "Milk", "Mushroom", "NightStone", "Onion", "OnionSeeds",
  "PalAwakening_Material_Dark", "PalAwakening_Material_Dragon",
  "PalAwakening_Material_Electric", "PalAwakening_Material_Fire",
  "PalAwakening_Material_Grass", "PalAwakening_Material_Ground",
  "PalAwakening_Material_Ice", "PalAwakening_Material_Neutral",
  "PalAwakening_Material_Water", "PalCrystal_Ex", "PalDarkParts", "PalFluid",
  "PalItem_CatMage", "PalItem_LizardMan", "PalItem_MopBaby", "PalItem_NegativeOctopus",
  "PalItem_PinkRabbit", "PalItem_PlantSlime", "PalItem_RaijinDaughter", "PalOil",
  "PalSummon_DarkMechaDragon_Parts", "PalSummon_DarkMechaDragon_Parts_2",
  "PalSummon_KingBahamut_Dragon_Parts", "PalSummon_KingBahamut_Dragon_Parts_2",
  "PalSummon_LegendDeer_Parts", "PalSummon_LegendDeer_Parts_2",
  "PalSummon_NightLady_Dark_Parts", "PalSummon_NightLady_Dark_Parts_2",
  "PalSummon_NightLady_Parts", "PoisonMushroom", "Poppy", "Potato", "PotatoSeeds",
  "PredatorCrystal", "Quartz", "RainbowCrystal", "SkyIslandOre", "Stone", "Sulfur",
  "Sweet", "Sweet_Caramel", "Tomato", "TomatoSeeds", "UniqueMaterial_FlowerPrince",
  "UniqueMaterial_Mothman", "Venom", "Wheat", "WheatSeeds", "Wood", "Wood_Ancient",
  "Wood_Fine", "Wood_WorldTree", "Wool", "WorldTreeHolyWater", "WorldTreeOre",
  "YakushimaIngot001",
]);
{
  const referenced = new Set();
  for (const it of Object.values(items)) for (const m of Object.keys(it.rec?.m ?? {})) referenced.add(m);
  for (const st of Object.values(outStructures)) for (const m of Object.keys(st.m)) referenced.add(m);
  // (c) No dangling material codes: everything referenced ships in the catalog.
  const dangling = [...referenced].filter((m) => !items[m]);
  if (dangling.length) throw new Error(`dangling material codes: ${dangling.join(", ")}`);
  const orphans = [...referenced].filter((m) => !items[m].rec && !RAW_MATERIALS.has(m));
  if (orphans.length)
    throw new Error(
      `materials with no recipe and not on the raw-materials whitelist: ${orphans.join(", ")}`
    );
  // Keep the whitelist honest: flag entries that stopped being raw or vanished.
  const stale = [...RAW_MATERIALS].filter((m) => !items[m] || items[m].rec);
  if (stale.length)
    throw new Error(`raw-materials whitelist entries no longer raw/kept: ${stale.join(", ")}`);
}

const out = { items, structures: outStructures };
const dst = path.join(root, "src/data/items.json");
fs.writeFileSync(dst, JSON.stringify(out));

if (missingIcons.length) console.log(`missing icons (${missingIcons.length}): ${missingIcons.join(", ")}`);
const craftable = Object.values(items).filter((i) => i.rec).length;
console.log(
  `${Object.keys(items).length} items (${craftable} craftable), ${Object.keys(outStructures).length} structures, ${Math.round(fs.statSync(dst).size / 1024)}KB -> src/data/items.json`
);
