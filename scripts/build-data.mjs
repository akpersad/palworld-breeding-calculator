// Builds the app's compact dataset from the raw PalCalc v1.18.3 dumps in data/,
// plus the paldb.cc scrape (elements + partner skills, see fetch-paldb.mjs).
//   node scripts/build-data.mjs
// Outputs:
//   src/data/pals.json   — pal roster + base64 upper-triangular child matrix + gendered exceptions
//   src/data/paldex.json — per-pal dossier (stats, work, passives, partner skill) for the pal
//                          info pages; kept separate so it only loads server-side, never in
//                          the client bundle
//   src/data/dex.json    — compact stats/work/element table for the Pals directory tab; only
//                          that screen's lazy-loaded chunk imports it
//   src/data/passives.json — every standard passive skill (name + rank) for the Traits tab
//                          picker; a few KB, ships in the main bundle
//   public/pals/*.png    — icons copied from data/pal-icons with slugified names
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const db = JSON.parse(fs.readFileSync(path.join(root, "data/db.json"), "utf8"));
const breeding = JSON.parse(fs.readFileSync(path.join(root, "data/breeding.json"), "utf8"));
const extras = JSON.parse(fs.readFileSync(path.join(root, "data/paldb-extras.json"), "utf8"));

const ELEMENT_NAMES = db.Elements.map((e) => e.Name);

// Egg item name stem by the pal's PRIMARY element ("Huge <stem> Egg" etc.).
// Verified against paldb.cc pal pages 2026-08-03: dual-element pals take the
// first element (Chillet Ice/Dragon → Frozen Egg, Penking Water/Ice → Damp).
const EGG_STEMS = {
  Neutral: "Common",
  Fire: "Scorching",
  Water: "Damp",
  Grass: "Verdant",
  Electric: "Electric",
  Ice: "Frozen",
  Ground: "Rocky",
  Dark: "Dark",
  Dragon: "Dragon",
};

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

// Sort: numbered paldex first (base before variants), Terraria pals (dex >= 10000) last.
const pals = [...db.Pals].sort((a, b) => {
  const da = a.Id.PalDexNo, dbn = b.Id.PalDexNo;
  if (da !== dbn) return da - dbn;
  if (a.Id.IsVariant !== b.Id.IsVariant) return a.Id.IsVariant ? 1 : -1;
  return a.InternalIndex - b.InternalIndex;
});

// Dex label: base keeps the number, variants get B, C… in sort order. Terraria pals get "✦".
const byDex = new Map();
for (const p of pals) {
  if (!byDex.has(p.Id.PalDexNo)) byDex.set(p.Id.PalDexNo, []);
  byDex.get(p.Id.PalDexNo).push(p);
}
const labelOf = new Map();
for (const [dex, group] of byDex) {
  group.forEach((p, i) => {
    if (dex >= 10000) labelOf.set(p.InternalName, "✦");
    else labelOf.set(p.InternalName, i === 0 ? String(dex) : `${dex}${String.fromCharCode(65 + i)}`);
  });
}

const indexOf = new Map(pals.map((p, i) => [p.InternalName, i]));
const N = pals.length;

// Symmetric child matrix, upper triangle (i <= j), Uint16. 0xFFFF = gendered exception.
const SENTINEL = 0xffff;
const tri = new Uint16Array((N * (N + 1)) / 2);
tri.fill(SENTINEL);
const triIdx = (i, j) => (i <= j ? (j * (j + 1)) / 2 + i : (i * (i + 1)) / 2 + j);

const exceptions = [];
let filled = 0;
for (const e of breeding.Breeding) {
  const a = indexOf.get(e.Parent1InternalName);
  const b = indexOf.get(e.Parent2InternalName);
  const c = indexOf.get(e.ChildInternalName);
  if (a === undefined || b === undefined || c === undefined)
    throw new Error(`unknown pal in combo: ${JSON.stringify(e)}`);
  if (e.Parent1Gender !== "WILDCARD" || e.Parent2Gender !== "WILDCARD") {
    exceptions.push({
      a, aGender: e.Parent1Gender, b, bGender: e.Parent2Gender, child: c,
    });
    continue;
  }
  if (tri[triIdx(a, b)] !== SENTINEL) throw new Error(`duplicate pair ${e.Parent1InternalName}+${e.Parent2InternalName}`);
  tri[triIdx(a, b)] = c;
  filled++;
}

// Every pair must be either filled or covered by a gendered exception.
const exceptionPairs = new Set(exceptions.map((e) => triIdx(e.a, e.b)));
let holes = 0;
for (let j = 0; j < N; j++)
  for (let i = 0; i <= j; i++)
    if (tri[triIdx(i, j)] === SENTINEL && !exceptionPairs.has(triIdx(i, j))) holes++;
if (holes > 0) throw new Error(`${holes} unfilled pairs with no exception`);

// Copy icons with slug names; every pal must have one.
const iconSrc = path.join(root, "data/pal-icons");
const iconDst = path.join(root, "public/pals");
fs.mkdirSync(iconDst, { recursive: true });
for (const p of pals) {
  const src = path.join(iconSrc, `${p.Name}.png`);
  if (!fs.existsSync(src)) throw new Error(`missing icon for ${p.Name}`);
  fs.copyFileSync(src, path.join(iconDst, `${slug(p.Name)}.png`));
}

const out = {
  version: db.Version,
  pals: pals.map((p) => ({
    name: p.Name,
    internal: p.InternalName,
    dex: p.Id.PalDexNo,
    label: labelOf.get(p.InternalName),
    variant: p.Id.IsVariant,
    icon: slug(p.Name),
    // probability a hatched/wild one is male
    male: db.BreedingGenderProbability[p.InternalName].MALE,
    // in-game rarity tier: 1-10, 20 for legendaries
    rarity: p.Rarity,
    // egg name stem from the primary element; size derives from rarity at
    // runtime (src/lib/hatch.ts)
    egg: (() => {
      const stem = EGG_STEMS[extras[p.InternalName]?.elements?.[0]];
      if (!stem) throw new Error(`no egg stem for ${p.Name}`);
      return stem;
    })(),
    // cosmetic duplicate of Gumoss; selectable as owned, hidden from results
    dup: p.InternalName === "PlantSlime_Flower" || undefined,
  })),
  matrix: Buffer.from(tri.buffer).toString("base64"),
  exceptions,
};

fs.mkdirSync(path.join(root, "src/data"), { recursive: true });
fs.writeFileSync(path.join(root, "src/data/pals.json"), JSON.stringify(out));

// Per-pal dossier for /pal/[slug]. CraftSpeed is 0 for every pal in the dump, so it's dropped.
const passiveByInternal = new Map(db.PassiveSkills.map((s) => [s.InternalName, s]));
const WORK_KEYS = {
  Kindling: "kindling",
  Watering: "watering",
  Planting: "planting",
  GenerateElectricity: "electricity",
  Handiwork: "handiwork",
  Gathering: "gathering",
  Lumbering: "lumbering",
  Mining: "mining",
  MedicineProduction: "medicine",
  Cooling: "cooling",
  Transporting: "transporting",
  Farming: "farming",
};

const extraOf = (p) => {
  const e = extras[p.InternalName];
  if (!e) throw new Error(`no paldb extras for ${p.Name}; run scripts/fetch-paldb.mjs`);
  if (e.elements.length < 1 || e.elements.length > 2 || e.elements.some((el) => !ELEMENT_NAMES.includes(el)))
    throw new Error(`bad elements for ${p.Name}: ${e.elements}`);
  if (!e.partner?.name || !e.partner?.desc) throw new Error(`bad partner skill for ${p.Name}`);
  return e;
};

const dossiers = {};
for (const p of pals) {
  const work = {};
  for (const [key, short] of Object.entries(WORK_KEYS)) {
    if (p.WorkSuitability[key] > 0) work[short] = p.WorkSuitability[key];
  }
  const extra = extraOf(p);
  dossiers[p.InternalName] = {
    elements: extra.elements,
    partner: extra.partner,
    hp: p.Hp,
    atk: p.Attack,
    def: p.Defense,
    food: p.FoodAmount,
    stamina: p.Stamina,
    run: p.RunSpeed,
    // -1 marks unrideable; normalize to 0 so the UI can just test truthiness
    ride: p.RideSprintSpeed > 0 ? p.RideSprintSpeed : 0,
    price: p.Price,
    power: p.BreedingPower,
    size: p.Size,
    nocturnal: p.Nocturnal,
    wild: p.MaxWildLevel > 0 ? [p.MinWildLevel, p.MaxWildLevel] : null,
    work,
    passives: (p.GuaranteedPassivesInternalIds ?? []).map((id) => {
      const s = passiveByInternal.get(id);
      if (!s) throw new Error(`unknown passive ${id} on ${p.Name}`);
      return { name: s.Name, desc: s.Description ?? "" };
    }),
  };
}
fs.writeFileSync(path.join(root, "src/data/paldex.json"), JSON.stringify(dossiers));

// Compact directory table for the Pals tab, aligned with the pals.json roster
// order. Work levels pack into a 12-digit string (WORK_KEYS order), elements
// into a bitmask over ELEMENT_NAMES order.
const dex = {
  work: Object.values(WORK_KEYS),
  elements: ELEMENT_NAMES,
  pals: pals.map((p) => {
    const extra = extraOf(p);
    const levels = Object.keys(WORK_KEYS).map((k) => p.WorkSuitability[k]);
    if (levels.some((l) => l < 0 || l > 9)) throw new Error(`work level out of range for ${p.Name}`);
    const mask = extra.elements.reduce((m, el) => m | (1 << ELEMENT_NAMES.indexOf(el)), 0);
    return [
      p.Hp,
      p.Attack,
      p.Defense,
      p.Stamina,
      p.FoodAmount,
      p.RunSpeed,
      p.RideSprintSpeed > 0 ? p.RideSprintSpeed : 0,
      levels.join(""),
      mask,
    ];
  }),
};
fs.writeFileSync(path.join(root, "src/data/dex.json"), JSON.stringify(dex));

// Standard (player-visible) passive skills for the Traits tab picker. Rank is
// the in-game tier: positive = beneficial, negative = detrimental.
const passives = db.PassiveSkills.filter((s) => s.IsStandardPassiveSkill)
  .map((s) => ({ internal: s.InternalName, name: s.Name, rank: s.Rank }))
  .sort((a, b) => a.name.localeCompare(b.name));
if (passives.length < 100) throw new Error(`suspiciously few passives: ${passives.length}`);
if (new Set(passives.map((s) => s.name)).size !== passives.length)
  throw new Error("duplicate passive names");
fs.writeFileSync(path.join(root, "src/data/passives.json"), JSON.stringify({ passives }));

console.log(
  `${N} pals, ${filled} pairs, ${exceptions.length} gendered exceptions, matrix ${Math.round(tri.byteLength / 1024)}KB raw, dossier ${Math.round(fs.statSync(path.join(root, "src/data/paldex.json")).size / 1024)}KB`
);
