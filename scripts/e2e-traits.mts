/**
 * End-to-end drive of the Traits tab against a throwaway dev server, same
 * safety posture as e2e-smoke.mts: persistence forced in-memory
 * (BOX_STORE=memory) so nothing can touch real Redis (see AGENTS.md).
 *
 *   npx tsx scripts/e2e-traits.mts
 *
 * Covers: full passive entry with wanted/riding-along toggling, plan odds
 * that price the junk (40% for a 2-wanted 1-junk pool), logging a hatch at a
 * checkpoint, the replan reaching "done", persistence across reload, and
 * Start over.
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

  // Carrier 1: Lamball (male), Swift wanted + Coward riding along.
  await page.getByRole("button", { name: "Add a pal with passives you want" }).click();
  await pickInDialog(page, "Lamball");
  // the passive picker auto-opens for a fresh carrier
  await pickInDialog(page, "Swift");
  await page.getByRole("button", { name: "+ passive" }).first().click();
  await pickInDialog(page, "Coward");
  // Coward comes in wanted; one tap flips it to riding along.
  await page.getByRole("button", { name: "Coward: passes to the goal" }).click();
  await page.getByRole("button", { name: "Coward: rides along" }).waitFor();
  console.log("ok: carrier with a wanted and a riding-along passive");

  // Carrier 2: Chikipi (female), Artisan wanted.
  await page.getByRole("button", { name: "Add another carrier" }).click();
  await pickInDialog(page, "Chikipi");
  await pickInDialog(page, "Artisan");
  await page
    .getByRole("radiogroup", { name: "Chikipi gender" })
    .getByRole("radio", { name: "female" })
    .click();

  // Goal: Teafant, the direct child of Lamball x Chikipi.
  await page.getByRole("button", { name: /Where should the traits end up/ }).click();
  await pickInDialog(page, "Teafant");

  // One pairing; pool = Swift + Artisan wanted, Coward junk -> 40% per egg.
  await page.getByText("1 pairing", { exact: false }).waitFor();
  await page.getByText("40% per egg", { exact: false }).waitFor();
  await page.getByText("1 unwanted in the pool", { exact: false }).waitFor();
  console.log("ok: plan prices the diluted pool at 40% per egg");

  // Log the hatch: female, expected passives kept as-is.
  await page.getByRole("button", { name: "Hatched it" }).click();
  await page.getByRole("radiogroup", { name: "hatched gender" }).getByRole("radio", { name: "female" }).click();
  await page.getByRole("button", { name: "Add to the plan" }).click();
  await page.getByText("Hatched along the way").waitFor();
  await page.getByText("already is the goal", { exact: false }).waitFor();
  console.log("ok: hatch logged, replan reaches done");

  // Reload: everything persists.
  await page.reload();
  await openTraitsTab(page);
  await page.getByText("Hatched along the way").waitFor();
  await page.getByText("already is the goal", { exact: false }).waitFor();
  console.log("ok: state survives a reload");

  // Start over needs a second tap, then clears.
  await page.getByRole("button", { name: "Start over" }).click();
  await page.getByRole("button", { name: "Tap again to clear" }).click();
  await page.getByRole("button", { name: "Add a pal with passives you want" }).waitFor();
  await page.getByText("Move traits, not just species").waitFor();
  console.log("ok: start over clears the session");

  await browser.close();
  console.log("\ntraits e2e passed");
} finally {
  stop();
}
