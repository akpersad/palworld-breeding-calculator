// Scrapes craftable-item and structure data for the Items tab:
//   - paldb.cc /en/Items index: internal code -> slug, display name, icon URL, rarity
//   - palworld.kimpton.io per-item pages: recipe materials, batch yield, work amount,
//     crafting stations, tech unlock level. kimpton carries the datamined batch yield
//     (e.g. one Arrow craft produces 10), which paldb.cc omits entirely.
//   - paldb.cc building category pages + per-building pages: build costs, tech level.
//     kimpton has no structures, so those come from paldb.
//   node scripts/fetch-items.mjs
// Output: data/items.json, icons in data/item-icons/<code>.webp
// Re-run only when the game data version changes; build-data.mjs reads the checked-in
// output so normal builds never hit the network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CONCURRENCY = 6;

const BUILDING_CATEGORIES = [
  "Production",
  "Pal",
  "Storage",
  "Food",
  "Infrastructure",
  "Lighting",
  "Foundations",
  "Defenses",
  "Furniture",
  "Other",
];

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ");

const stripTags = (s) => decode(s.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

// The paldb CDN 403s bare high-volume clients; browsery headers + patience.
const HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  referer: "https://paldb.cc/en/",
};

async function get(url, attempt = 1) {
  try {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    return await res.text();
  } catch (err) {
    if (attempt >= 3) throw err;
    await new Promise((r) => setTimeout(r, 1500 * attempt));
    return get(url, attempt + 1);
  }
}

async function getBinary(url, attempt = 1) {
  try {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (attempt >= 5) throw err;
    await new Promise((r) => setTimeout(r, 3000 * attempt));
    return getBinary(url, attempt + 1);
  }
}

// Run `jobs` (array of async thunks) with a shared worker pool, logging progress.
async function pool(label, jobs, concurrency = CONCURRENCY, spacingMs = 0) {
  let done = 0;
  const failures = [];
  const queue = jobs.map((fn, i) => [fn, i]);
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          await job[0]();
        } catch (err) {
          failures.push(`${label}[${job[1]}]: ${String(err.message ?? err)}`);
        }
        if (++done % 100 === 0) console.log(`${label}: ${done}/${jobs.length}`);
        if (spacingMs) await new Promise((r) => setTimeout(r, spacingMs));
      }
    })
  );
  return failures;
}

// ---------------------------------------------------------------------------
// 1. paldb.cc item index: internal code -> slug/name/icon/rarity
// ---------------------------------------------------------------------------
// No single page lists everything (/en/Items lacks e.g. Honey and the
// accessories), so merge every item-type page. Anchors come in two shapes,
// icon-only and text-only, plus combined icon+text table rows; merge fields
// per code across all occurrences.
const ITEM_PAGES = [
  "Items",
  "Material",
  "Accessory",
  "Ammo",
  "Armor",
  "Consumable",
  "Food",
  "Ingredient",
  "Key_Items",
  "Glider",
  "Schematic",
  "Sphere_Module",
  "Sphere",
  "Weapon",
];
console.log("fetching paldb item index pages...");
const palIndex = {}; // code -> { slug, name, iconUrl, rarity }
const anchor =
  /<a[^>]*data-hover="\?s=Items%2F([^"]+)"[^>]*href="([^"#?]+)">(?:<img[^>]*src="([^"]+)"[^>]*bg_rarity(\d+)"[^>]*\/>)?([^<]*)</g;
// paldb randomly serves opaque /cache/... hover anchors that omit the item
// code; collect their slugs so items linked ONLY that way (Hyper Sphere) can
// be recovered from their own pages below.
const cacheAnchor =
  /<a[^>]*data-hover="\/cache\/[^"]*"[^>]*href="([^"#?\/]+)">(?:<img[^>]*src="([^"]+)"[^>]*bg_rarity(\d+)"[^>]*\/>)?([^<]*)</g;
const cacheOnly = {}; // slug -> { iconUrl, rarity, name }
for (const page of ITEM_PAGES) {
  // A transient interstitial can serve a page with no anchors; refetch once.
  let matches = [];
  let html = "";
  for (let attempt = 0; attempt < 2 && matches.length < 30; attempt++) {
    html = await get(`https://paldb.cc/en/${page}`);
    matches = [...html.matchAll(anchor)];
  }
  if (matches.length < 30) throw new Error(`${page}: only ${matches.length} item anchors`);
  for (const m of matches) {
    const code = decodeURIComponent(m[1]);
    const e = (palIndex[code] ??= { slug: m[2], name: "", iconUrl: null, rarity: 0, count: 0 });
    e.count++;
    if (m[3] && !e.iconUrl) {
      e.iconUrl = m[3];
      e.rarity = +m[4];
    }
    const name = decode(m[5]).trim();
    if (name && !e.name) e.name = name;
  }
  for (const m of html.matchAll(cacheAnchor)) {
    const e = (cacheOnly[m[1]] ??= { iconUrl: null, rarity: 0, name: "" });
    if (m[2] && !e.iconUrl) {
      e.iconUrl = m[2];
      e.rarity = +m[3];
    }
    const name = decode(m[4]).trim();
    if (name && !e.name) e.name = name;
  }
}
// Recover cache-only items: their own page's Code stat row has the id.
{
  const known = new Set(Object.values(palIndex).map((e) => e.slug));
  const misses = Object.entries(cacheOnly).filter(([slug]) => !known.has(slug));
  if (misses.length) {
    console.log(`recovering ${misses.length} cache-only index entries...`);
    const failures = await pool(
      "cache-only",
      misses.map(([slug, e]) => async () => {
        const html = await get(`https://paldb.cc/en/${slug}`);
        const code = html.match(/>Code<\/div>\s*<div>([^<]+)<\/div>/)?.[1]?.trim();
        if (!code) throw new Error(`${slug}: no Code row`);
        const icon = html.match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? e.iconUrl;
        palIndex[code] ??= { slug, name: e.name, iconUrl: icon, rarity: e.rarity, count: 1 };
        console.log(`  recovered ${code} <- ${slug}`);
      })
    );
    if (failures.length)
      console.log(`cache-only recoveries skipped:\n  ${failures.join("\n  ")}`);
  }
}
// paldb itself is case-sloppy across pages ("Stone" on most, "stone" in some
// build costs). Merge case-variant codes into the most-referenced casing so
// one material never splits into two ledger entries.
{
  const groups = {};
  for (const code of Object.keys(palIndex)) (groups[code.toLowerCase()] ??= []).push(code);
  for (const codes of Object.values(groups)) {
    if (codes.length < 2) continue;
    codes.sort((a, b) => (palIndex[b].count ?? 0) - (palIndex[a].count ?? 0));
    const survivor = palIndex[codes[0]];
    for (const dup of codes.slice(1)) {
      const e = palIndex[dup];
      if (!survivor.iconUrl && e.iconUrl) {
        survivor.iconUrl = e.iconUrl;
        survivor.rarity = e.rarity;
      }
      if (!survivor.name && e.name) survivor.name = e.name;
      delete palIndex[dup];
    }
  }
}
{
  const n = Object.keys(palIndex).length;
  if (n < 500) throw new Error(`paldb item index parse produced only ${n} items; layout changed?`);
  console.log(`paldb index: ${n} items`);
}
// Case-insensitive code lookup: the datamined ids are case-sloppy (kimpton
// says "cloth", paldb says "Cloth"; the game itself ships "FIber").
const lcIndex = {};
for (const code of Object.keys(palIndex)) lcIndex[code.toLowerCase()] ??= code;
const toCode = (raw) => (palIndex[raw] ? raw : lcIndex[raw?.toLowerCase?.()] ?? null);

const byName = {};
for (const [code, e] of Object.entries(palIndex)) if (e.name) (byName[e.name] ??= []).push(code);
// Slug lookup: paldb tiers one display item into several codes
// (Accessory_AT_1/2/3, ClothArmor_2...); the base tier is the shortest code,
// tie-broken lexicographically (_1 before _2).
const normSlug = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const slugCodes = {};
for (const [code, e] of Object.entries(palIndex)) (slugCodes[normSlug(e.slug)] ??= []).push(code);
const bySlug = {};
for (const [k, codes] of Object.entries(slugCodes))
  bySlug[k] = codes.sort((a, b) => a.length - b.length || a.localeCompare(b))[0];

/** Resolve an item anchor to an index code. paldb serves two hover forms:
 * `?s=Items%2F<code>` and an opaque `/cache/...` hash; for the latter, fall
 * back to the page slug, then the display name. */
function resolveRef(hover, href, text) {
  if (hover.startsWith("?s=Items%2F")) {
    const raw = decodeURIComponent(hover.slice("?s=Items%2F".length));
    return toCode(raw) ?? raw;
  }
  const viaSlug = bySlug[normSlug(href)];
  if (viaSlug) return viaSlug;
  const named = byName[decode(text).trim()];
  return named?.length === 1 ? named[0] : null;
}

// ---------------------------------------------------------------------------
// 2. kimpton item pages: recipes with batch yields
// ---------------------------------------------------------------------------
console.log("fetching kimpton sitemap...");
const sitemap = await get("https://palworld.kimpton.io/sitemap.xml");
const itemSlugs = [...sitemap.matchAll(/<loc>https:\/\/palworld\.kimpton\.io\/items\/([^<]+)<\/loc>/g)].map(
  (m) => m[1]
);
if (itemSlugs.length < 500) throw new Error(`kimpton sitemap listed only ${itemSlugs.length} items`);
console.log(`kimpton sitemap: ${itemSlugs.length} items`);

// The item detail rides in the RSC flight payload as {"slug":...,"initial":{...}}.
// Chunks arrive as self.__next_f.push([1,"<escaped>"]) script tags; concatenate,
// then balanced-brace parse the object after "initial":.
function extractInitial(html, slug) {
  let flight = "";
  for (const m of html.matchAll(/self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)/g)) {
    flight += JSON.parse(m[1])[1];
  }
  const key = '"initial":';
  const i = flight.indexOf(key);
  if (i < 0) throw new Error(`${slug}: no initial payload`);
  const start = flight.indexOf("{", i);
  let depth = 0;
  let inStr = false;
  for (let j = start; j < flight.length; j++) {
    const c = flight[j];
    if (inStr) {
      if (c === "\\") j++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      return JSON.parse(flight.slice(start, j + 1));
    }
  }
  throw new Error(`${slug}: unterminated initial payload`);
}

const kimpton = {}; // slug -> initial
{
  const failures = await pool(
    "kimpton",
    itemSlugs.map((slug) => async () => {
      const html = await get(`https://palworld.kimpton.io/items/${slug}`);
      kimpton[slug] = extractInitial(html, slug);
    })
  );
  if (failures.length) {
    console.error(`\n${failures.length} kimpton failures:\n${failures.join("\n")}`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 3. Join kimpton items onto paldb internal codes
// ---------------------------------------------------------------------------
// kimpton's `icon` field is the datamined item id in nearly every case and its
// material lists reference ids directly. Join by icon code when paldb knows it,
// else by exact display name; report anything unmatched so drift is visible.
const items = {}; // code -> item record
const unmatched = [];
for (const [slug, d] of Object.entries(kimpton)) {
  // Join by slug first: both sites derive slugs from display names, and when
  // the game reissues an item under a new internal id (Circuit Board:
  // ElectronicCircuit -> MachineParts2), kimpton's icon still carries the
  // LEGACY id, which paldb keeps as a stale slug===code leftover page. The
  // slug tracks the display name and therefore the current code. Icon, then
  // unique display name, remain as fallbacks.
  let code = bySlug[normSlug(slug)] ?? null;
  if (!code) code = toCode(d.icon);
  if (!code && byName[d.name]?.length === 1) code = byName[d.name][0];
  if (!code) {
    unmatched.push(`${slug} (name=${d.name}, icon=${d.icon})`);
    continue;
  }
  const p = palIndex[code];
  items[code] = {
    slug: p.slug,
    name: p.name || d.name,
    desc: d.desc || "",
    type: d.type || "",
    rarity: p.rarity,
    recipe: d.recipe
      ? {
          yield: d.recipe.yield ?? 1,
          work: d.recipe.work ?? 0,
          unlockLevel: d.recipe.unlockLevel ?? null,
          stations: d.recipe.stations ?? [],
          // Normalize material codes to paldb casing; unknowns pass through
          // raw so the validation step reports them.
          materials: Object.fromEntries(
            d.recipe.materials.map((m) => [toCode(m.item) ?? m.item, m.count])
          ),
        }
      : null,
  };
}
console.log(
  `joined ${Object.keys(items).length}/${itemSlugs.length} kimpton items onto paldb codes` +
    (unmatched.length ? `; ${unmatched.length} unmatched:\n  ${unmatched.join("\n  ")}` : "")
);

// ---------------------------------------------------------------------------
// 4. paldb building pages: build costs
// ---------------------------------------------------------------------------
console.log("fetching building categories...");
const buildingList = {}; // code -> { slug, name, category }
for (const cat of BUILDING_CATEGORIES) {
  const html = await get(`https://paldb.cc/en/${cat}`);
  const row = /<a[^>]*data-hover="\?s=MapObjects%2F([^"]+)"[^>]*href="([^"#?]+)">(?:<img[^>]*\/>)?([^<]*)</g;
  for (const m of html.matchAll(row)) {
    const code = decodeURIComponent(m[1]);
    const name = decode(m[3]).trim();
    const e = (buildingList[code] ??= { slug: m[2], name: "", category: cat });
    if (name && !e.name) e.name = name;
  }
}
for (const [code, b] of Object.entries(buildingList)) if (!b.name) delete buildingList[code];
console.log(`building index: ${Object.keys(buildingList).length} structures`);

function parseBuilding(html, slug) {
  const rec = html.indexOf('class="recipes"');
  const materials = {};
  const unresolved = [];
  if (rec >= 0) {
    // The recipes block sits inside the header card; cut at the next card.
    const next = html.indexOf('<div class="card mt-3"', rec);
    const seg = html.slice(rec, next > rec ? next : rec + 12000);
    const row =
      /<a class="itemname" data-hover="([^"]+)"\s+href="([^"]*)"><img[^>]*\/>([^<]*)<\/a><\/div>\s*<div>(\d+)<\/div>/g;
    for (const m of seg.matchAll(row)) {
      const code = resolveRef(m[1], m[2], m[3]);
      if (code) materials[code] = +m[4];
      else unresolved.push(`${slug}: ${m[2]} (${m[3].trim()})`);
    }
  }
  const tech = html.match(
    /data-hover="\?s=Technology[^"]*">Technology<\/span><\/span><span class="border p-1">(\d+)<\/span>/
  );
  const icon = html.match(/<meta property="og:image" content="([^"]+)"/);
  const descM = html.match(/<div class="card-body py-2">\s*<div>([\s\S]*?)<\/div>/);
  return {
    materials,
    unresolved,
    techLevel: tech ? +tech[1] : null,
    iconUrl: icon ? icon[1] : null,
    desc: descM ? stripTags(descM[1]) : "",
  };
}

const structures = {}; // code -> record
{
  const entries = Object.entries(buildingList);
  const unresolvedRefs = [];
  const failures = await pool(
    "buildings",
    entries.map(([code, b]) => async () => {
      const html = await get(`https://paldb.cc/en/${b.slug}`);
      const { unresolved, ...parsed } = parseBuilding(html, b.slug);
      unresolvedRefs.push(...unresolved);
      structures[code] = { slug: b.slug, name: b.name, category: b.category, ...parsed };
    })
  );
  if (failures.length || unresolvedRefs.length) {
    console.error(
      `\n${failures.length} building failures:\n${failures.join("\n")}` +
        `\n${unresolvedRefs.length} unresolved build-cost refs:\n${unresolvedRefs.join("\n")}`
    );
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 5. Authoritative materials from paldb item pages
// ---------------------------------------------------------------------------
// kimpton recipes lag the current patch on tiered items (saddles, support
// whistles, schematic upgrades), so paldb owns the material lists; kimpton
// contributes what paldb doesn't render: batch yield, work, stations, level.
// Tiered pages stack one recipes block per tier; the first is the base tier,
// which matches the joined base-tier code.
{
  const craftables = Object.entries(items).filter(([, it]) => it.recipe);
  console.log(`fetching ${craftables.length} paldb item pages for authoritative recipes...`);
  let overridden = 0;
  const diffs = [];
  const failures = await pool(
    "recipes",
    craftables.map(([code, it]) => async () => {
      const html = await get(`https://paldb.cc/en/${it.slug}`);
      const { materials, unresolved } = parseBuilding(html, it.slug);
      if (unresolved.length) {
        // A partial material list would be silently wrong; keep kimpton's.
        diffs.push(`${code}: unresolved refs (${unresolved.join("; ")}); keeping kimpton materials`);
        return;
      }
      if (Object.keys(materials).length === 0) {
        diffs.push(`${code}: no paldb recipe block; keeping kimpton materials`);
        return;
      }
      const a = JSON.stringify(Object.entries(materials).sort());
      const b = JSON.stringify(Object.entries(it.recipe.materials).sort());
      if (a !== b) {
        diffs.push(`${code}: paldb ${a} != kimpton ${b}`);
        it.recipe.materials = materials;
        overridden++;
      }
    })
  );
  if (failures.length) {
    console.error(`\n${failures.length} recipe failures:\n${failures.join("\n")}`);
    process.exit(1);
  }
  console.log(`paldb overrode ${overridden} recipes; ${diffs.length} notes:`);
  for (const d of diffs) console.log(`  ${d}`);
}

// ---------------------------------------------------------------------------
// 6. Validate: every referenced material must resolve to a known item
// ---------------------------------------------------------------------------
const missing = new Set();
for (const it of Object.values(items))
  for (const c of Object.keys(it.recipe?.materials ?? {})) if (!items[c]) missing.add(c);
for (const st of Object.values(structures))
  for (const c of Object.keys(st.materials)) if (!items[c]) missing.add(c);
if (missing.size) {
  // Materials paldb knows but kimpton lacks a page for: fall back to index-only records.
  let recovered = 0;
  for (const c of [...missing]) {
    if (palIndex[c]) {
      items[c] = { slug: palIndex[c].slug, name: palIndex[c].name, desc: "", type: "", rarity: palIndex[c].rarity, recipe: null };
      missing.delete(c);
      recovered++;
    }
  }
  console.log(`recovered ${recovered} index-only material records`);
}
if (missing.size) {
  console.error(`unresolvable material codes:\n  ${[...missing].join("\n  ")}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// 7. Icons for every kept item + structure
// ---------------------------------------------------------------------------
// Index anchors served in cache-hover form never carry an <img>, so a few
// items (Ore, Leather...) reach here iconless; their own pages' og:image
// fills the gap.
{
  const missing = Object.entries(items).filter(([code]) => !palIndex[code]?.iconUrl);
  if (missing.length) {
    console.log(`backfilling ${missing.length} icons from item pages...`);
    await pool(
      "icon-backfill",
      missing.map(([code, it]) => async () => {
        const html = await get(`https://paldb.cc/en/${it.slug}`);
        const m = html.match(/<meta property="og:image" content="([^"]+)"/);
        if (m) palIndex[code].iconUrl = m[1];
      })
    );
  }
}
const iconDir = path.join(root, "data/item-icons");
fs.mkdirSync(iconDir, { recursive: true });
const iconJobs = [];
for (const [code, it] of Object.entries(items)) {
  const url = palIndex[code]?.iconUrl;
  if (!url) continue;
  it.icon = `${code}.webp`;
  iconJobs.push(async () => {
    const file = path.join(iconDir, `${code}.webp`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, await getBinary(url));
  });
}
for (const [code, st] of Object.entries(structures)) {
  if (!st.iconUrl) continue;
  st.icon = `S_${code}.webp`;
  iconJobs.push(async () => {
    const file = path.join(iconDir, `S_${code}.webp`);
    if (!fs.existsSync(file)) fs.writeFileSync(file, await getBinary(st.iconUrl));
  });
}
{
  const failures = await pool("icons", iconJobs, 3, 120);
  if (failures.length) {
    console.error(`\n${failures.length} icon failures:\n${failures.join("\n")}`);
    process.exit(1);
  }
}
for (const st of Object.values(structures)) delete st.iconUrl;

// Stable key order so re-runs diff cleanly.
const sortObj = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const out = {
  sources: {
    items: "paldb.cc (codes, icons, materials) + palworld.kimpton.io (yields, work, stations, levels)",
    structures: "paldb.cc",
  },
  items: sortObj(items),
  structures: sortObj(structures),
};
fs.writeFileSync(path.join(root, "data/items.json"), JSON.stringify(out, null, 1));
const craftableCount = Object.values(items).filter((it) => it.recipe).length;
console.log(
  `${Object.keys(items).length} items (${craftableCount} craftable), ${Object.keys(structures).length} structures -> data/items.json`
);
