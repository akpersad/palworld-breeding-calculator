/**
 * End-to-end drive of the Traits tab against a throwaway dev server, same
 * safety posture as e2e-smoke.mts: persistence forced in-memory
 * (BOX_STORE=memory) so nothing can touch real Redis (see AGENTS.md).
 *
 *   npx tsx scripts/e2e-traits.mts
 *
 * Covers: goal + desired-trait entry, cataloging carrier copies through the
 * staged sheet, plan odds that price the junk (40% for a 2-wanted 1-junk
 * pool), per-copy IV entry surfacing the child's per-stat ceiling, goal IV
 * floors repricing pairings with the inheritance roll, the plan staying put
 * while a sheet is mid-edit (the old per-chip replan bug), the Other-routes
 * sheet, logging a hatch at a checkpoint, the replan reaching "done",
 * persistence across reload, and Start over.
 */
import { spawn } from "node:child_process";
import { chromium, type Page } from "playwright";

const PORT = 3878;
const BASE = `http://localhost:${PORT}`;
const INVITE = "test-invite";
const PASSWORD = "hunter2hunter2";

function fail(msg: string): never {
  throw new Error(msg);
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 240; i++) {
    try {
      const res = await fetch(`${BASE}/api/login`, { method: "POST", body: "{}" });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  fail("dev server never came up");
}

async function signUp(page: Page, username: string) {
  await page.goto(`${BASE}/login`);
  await page.getByRole("button", { name: /Create account$/ }).click();
  await page.fill("#username", username);
  await page.fill("#password", PASSWORD);
  await page.fill("#invite", INVITE);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.waitForURL(BASE + "/");
}

async function openTraitsTab(page: Page) {
  await page.getByRole("navigation", { name: "Main" }).getByText("Traits").click();
}

async function pickInDialog(page: Page, name: string) {
  const dlg = page.locator("dialog[open]").last();
  await dlg.getByRole("searchbox").fill(name);
  await dlg
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .first()
    .click();
}

const server = spawn("npx", ["next", "dev", "-p", String(PORT)], {
  env: {
    ...process.env,
    BOX_STORE: "memory", // hard guard: no Redis, ever, in this run
    AUTH_SECRET: "e2e-test-secret",
    INVITE_CODE: INVITE,
  },
  stdio: "ignore",
  detached: true,
});
let stopped = false;
const stop = () => {
  if (stopped || !server.pid) return;
  stopped = true;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    // already gone
  }
};
process.on("exit", stop);

try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage();

  await signUp(page, "traits-tester");
  await openTraitsTab(page);
  console.log("ok: signed up, Traits tab open");

  // Goal: Teafant, the direct child of Lamball x Chikipi, wanting Swift + Artisan.
  await page.getByRole("button", { name: /Where should the traits end up/ }).click();
  await pickInDialog(page, "Teafant");
  await page.getByRole("button", { name: "+ trait" }).click();
  await pickInDialog(page, "Swift");
  await page.getByRole("button", { name: "+ trait" }).click();
  await pickInDialog(page, "Artisan");
  await page.getByText("No pal you've entered carries", { exact: false }).waitFor();
  console.log("ok: goal set with two desired traits, coverage hint shows");

  // Carrier 1: a male Lamball carrying Swift plus Coward riding along,
  // entered all at once in the staged sheet.
  await page.getByRole("button", { name: "Add a pal that carries these traits" }).click();
  await pickInDialog(page, "Lamball");
  await page.getByRole("button", { name: "Add a copy" }).click();
  // the passive picker auto-opens for the fresh copy
  await pickInDialog(page, "Swift");
  await page.getByRole("button", { name: "+ passive" }).click();
  await pickInDialog(page, "Coward");
  await page.getByRole("button", { name: "Save" }).click();
  console.log("ok: carrier cataloged with a wanted and a ride-along passive");

  // Carrier 2: a female Chikipi carrying Artisan.
  await page.getByRole("button", { name: "Add another carrier" }).click();
  await pickInDialog(page, "Chikipi");
  await page.getByRole("button", { name: "Add a copy" }).click();
  await pickInDialog(page, "Artisan");
  await page
    .getByRole("radiogroup", { name: "Chikipi copy 1 gender" })
    .getByRole("radio", { name: "female" })
    .click();
  await page.getByRole("button", { name: "Save" }).click();

  // One pairing; pool = Swift + Artisan wanted, Coward junk -> 40% per egg.
  await page.getByText("1 pairing", { exact: false }).waitFor();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  await page.getByText("1 unwanted in the pool", { exact: false }).waitFor();
  console.log("ok: plan prices the diluted pool at 40% per egg");

  // IVs (1.9): measure both carriers; the pairing shows the per-stat ceiling
  // (the better parent per stat) and the odds stay put, IVs only tiebreak.
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.getByRole("button", { name: "+ IVs" }).click();
  await page.getByLabel("Lamball copy 1 HP IV").fill("80");
  await page.getByLabel("Lamball copy 1 ATK IV").fill("70");
  await page.getByLabel("Lamball copy 1 DEF IV").fill("60");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).nth(1).click();
  await page.getByRole("button", { name: "+ IVs" }).click();
  await page.getByLabel("Chikipi copy 1 HP IV").fill("50");
  await page.getByLabel("Chikipi copy 1 ATK IV").fill("90");
  await page.getByLabel("Chikipi copy 1 DEF IV").fill("40");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("can inherit IVs up to HP 80 · ATK 90 · DEF 60").waitFor();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  console.log("ok: measured IVs surface the child's per-stat ceiling");

  // An ATK 80 floor on the goal: Chikipi (ATK 90) carries it, Lamball (70)
  // does not, so the covering final multiplies by 5/18 + (4/9)(21/101):
  // 0.4 x 0.3702 = 14.8% -> "15% per egg". Clearing the floor restores 40%.
  await page.getByRole("button", { name: "+ IV floors" }).click();
  await page.getByLabel("Goal minimum ATK IV").fill("80");
  await page.getByText("ATK 80+", { exact: false }).first().waitFor();
  await page.getByText("15% per egg", { exact: false }).waitFor();
  console.log("ok: IV floor reprices the pairing with the inheritance roll");
  await page.getByLabel("Goal minimum ATK IV").fill("");
  await page.getByText("40% per egg", { exact: false }).waitFor();
  console.log("ok: clearing the floor restores the plain odds");

  // Special Cakes on: every pairing says which cake to bake. This final
  // pool (2 wanted + 1 junk = 3) fits the forced pick, so it becomes a
  // guarantee; toggling back restores the plain odds.
  await page.getByRole("switch", { name: /Special Cakes/ }).click();
  await page.getByText("Special Cake · 100% per egg", { exact: false }).waitFor();
  await page.getByRole("switch", { name: /Special Cakes/ }).click();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  console.log("ok: cake toggle reprices the pairing and names the cake");

  // The old bug: adding a passive replanned instantly. Now edits stage in the
  // sheet and the plan must not move until Save.
  await page.getByRole("button", { name: "Edit" }).first().click();
  await page.getByRole("button", { name: "+ passive" }).click();
  await pickInDialog(page, "Brave");
  await page.getByText("40% per egg", { exact: false }).waitFor();
  await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).click();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  console.log("ok: mid-edit passives don't replan; cancel discards them");

  // The child ("Hatched it") line is editable too: the copy sheet opens for
  // the child species so an almost-right hatch can be noted directly.
  await page.getByRole("button", { name: "edit", exact: true }).click();
  await page.getByText("You don't own any right now.").waitFor();
  await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).click();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  console.log("ok: the pairing's child line opens the copy editor");

  // Other routes: with only these two carriers there is nothing to swap to.
  await page.getByRole("button", { name: "Other routes" }).click();
  await page.getByText("No other route to offer", { exact: false }).waitFor();
  await page.locator("dialog[open]").last().getByRole("button", { name: "Close" }).click();
  console.log("ok: alternatives sheet reports no other route for a two-pal box");

  // Log the hatch: female, expected passives kept as-is -> the goal is done.
  await page.getByRole("button", { name: "Hatched it" }).click();
  await page
    .getByRole("radiogroup", { name: "hatched gender" })
    .getByRole("radio", { name: "female" })
    .click();
  await page.getByRole("button", { name: "Add to the plan" }).click();
  await page.getByText("Hatched along the way").waitFor();
  await page.getByText("already is the goal", { exact: false }).waitFor();
  console.log("ok: hatch logged into the box, replan reaches done");

  // Reload: everything persists (session locally, copies through the box).
  await page.reload();
  await openTraitsTab(page);
  await page.getByText("Hatched along the way").waitFor();
  await page.getByText("already is the goal", { exact: false }).waitFor();
  console.log("ok: state survives a reload");

  // Start over needs a second tap, then clears the session (not the box).
  await page.getByRole("button", { name: "Start over" }).click();
  await page.getByRole("button", { name: "Tap again to clear" }).click();
  await page.getByText("Move traits, not just species").waitFor();
  console.log("ok: start over clears the session");

  await browser.close();
  console.log("\ntraits e2e passed");
} finally {
  stop();
}
