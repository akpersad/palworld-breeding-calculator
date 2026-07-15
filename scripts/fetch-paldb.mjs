// Scrapes per-pal element types and partner skills from paldb.cc, which the
// PalCalc dump (data/db.json) lacks — its PartnerSkill field is null for every
// pal and it carries no element assignments at all.
//   node scripts/fetch-paldb.mjs
// Output: data/paldb-extras.json — { [InternalName]: { elements, partner: { name, desc } } }
// Re-run only when the game data version changes; build-data.mjs reads the
// checked-in output so normal builds never hit the network.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const db = JSON.parse(fs.readFileSync(path.join(root, "data/db.json"), "utf8"));

const CONCURRENCY = 5;
const ELEMENTS = new Set(db.Elements.map((e) => e.Name));

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ");

const stripTags = (s) => decode(s.replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();

function parse(html, name) {
  // The pal's own element badge(s) sit between the x-large name header and the
  // "Partner Skill" section anchor. Element icons elsewhere on the page (per
  // active skill) fall outside this slice.
  const start = html.indexOf('style="font-size: x-large"');
  const end = html.indexOf('href="Partner_Skill"', start);
  if (start < 0 || end < 0) throw new Error(`${name}: page layout not recognized`);
  const header = html.slice(start, end);
  const elements = [
    ...header.matchAll(/T_prt_palstatus_element_\d+\.webp[^>]*><span style="padding-left: 35px">([^<]+)<\/span>/g),
  ].map((m) => m[1].trim());
  if (elements.length < 1 || elements.length > 2)
    throw new Error(`${name}: expected 1-2 elements, got [${elements}]`);
  for (const el of elements)
    if (!ELEMENTS.has(el)) throw new Error(`${name}: unknown element "${el}"`);

  const nameMatch = html.match(/border-left: solid white"><span class="ms-2">([^<]+)<\/span>/);
  if (!nameMatch) throw new Error(`${name}: no partner skill name`);
  // Stop at the first nested <div>: mount skills embed a tech-unlock badge
  // block inside the description container.
  const descMatch = html
    .slice(nameMatch.index)
    .match(/<div class="flex-grow-1 ms-2">([\s\S]*?)(?:<div|<\/div>)/);
  if (!descMatch) throw new Error(`${name}: no partner skill description`);
  const desc = stripTags(descMatch[1]);
  if (!desc) throw new Error(`${name}: empty partner skill description`);
  return { elements, partner: { name: decode(nameMatch[1].trim()), desc } };
}

async function fetchPal(pal, attempt = 1) {
  const url = `https://paldb.cc/en/${pal.Name.replace(/ /g, "_")}`;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${pal.Name}: HTTP ${res.status}`);
    return parse(await res.text(), pal.Name);
  } catch (err) {
    if (attempt >= 3) throw err;
    await new Promise((r) => setTimeout(r, 1500 * attempt));
    return fetchPal(pal, attempt + 1);
  }
}

const pals = db.Pals;
const out = {};
const failures = [];
let done = 0;

const queue = [...pals];
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    for (let pal = queue.shift(); pal; pal = queue.shift()) {
      try {
        out[pal.InternalName] = await fetchPal(pal);
      } catch (err) {
        failures.push(String(err.message ?? err));
      }
      if (++done % 50 === 0) console.log(`${done}/${pals.length}`);
    }
  })
);

if (failures.length) {
  console.error(`\n${failures.length} failures:\n${failures.join("\n")}`);
  process.exit(1);
}

// Stable key order (db.json pal order) so re-runs diff cleanly.
const sorted = {};
for (const p of pals) sorted[p.InternalName] = out[p.InternalName];
fs.writeFileSync(path.join(root, "data/paldb-extras.json"), JSON.stringify(sorted, null, 1));
console.log(`${pals.length} pals -> data/paldb-extras.json`);
