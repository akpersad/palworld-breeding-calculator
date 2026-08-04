/**
 * End-to-end smoke of the auth + per-user sync flow against a throwaway dev
 * server. Persistence is forced in-memory (BOX_STORE=memory) so nothing can
 * touch real Redis (see AGENTS.md).
 *
 *   npm run e2e   (or: npx tsx scripts/e2e-smoke.mts)
 *
 * Covers: gate redirect, invite-code signup, box toggle syncing to the
 * server, a fresh browser state pulling it back, sign out, wrong password,
 * wrong invite, sign back in, a second account getting an empty box, the
 * Items and Settings tabs, the Plan tab's pinned checklist (pin, check
 * a step, one-tap add-to-box, progress syncing to the account), and the
 * Plan tab's Other-routes sheet (alternative chains, setting a pal aside,
 * set-asides persisting across a reload, bringing them back).
 */
import { spawn } from "node:child_process";
import { chromium, type Locator, type Page } from "playwright";

const PORT = 3877;
const BASE = `http://localhost:${PORT}`;
const INVITE = "test-invite";
const PASSWORD = "hunter2hunter2";

function fail(msg: string): never {
  throw new Error(msg);
}

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 120; i++) {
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

async function signIn(page: Page, username: string, password: string) {
  await page.goto(`${BASE}/login`);
  await page.fill("#username", username);
  await page.fill("#password", password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function signUp(page: Page, username: string, invite: string) {
  await page.goto(`${BASE}/login`);
  await page.getByRole("button", { name: /Create account$/ }).click();
  await page.fill("#username", username);
  await page.fill("#password", PASSWORD);
  await page.fill("#invite", invite);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
}

async function openBoxTab(page: Page) {
  await page.getByRole("navigation", { name: "Main" }).getByText("Box").click();
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: /^Account:/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
}

async function waitPressed(toggle: Locator) {
  for (let i = 0; i < 40; i++) {
    if ((await toggle.getAttribute("aria-pressed")) === "true") return;
    await new Promise((r) => setTimeout(r, 250));
  }
  fail("toggle never showed as pressed");
}

async function maleLamballToggle(page: Page) {
  await openBoxTab(page);
  // Role query, not label: inactive tabs stay mounted (hidden) and role
  // queries are the ones that skip them.
  await page.getByRole("searchbox", { name: "Search pals" }).fill("Lamball");
  return page.getByRole("button", { name: "Male Lamball" }).first();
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

  // 1. Gate: anonymous visit lands on /login.
  await page.goto(BASE);
  await page.waitForURL("**/login");
  console.log("ok: gate redirects to /login");

  // 2. Wrong invite code is rejected.
  await signUp(page, "andrew", "wrong-code");
  await page.getByRole("alert").waitFor();
  console.log("ok: wrong invite rejected");

  // 3. Signup with the real invite lands in the app.
  await signUp(page, "andrew", INVITE);
  await page.waitForURL(`${BASE}/`);
  console.log("ok: signup succeeds");

  // 4. Toggle a pal and let the debounced push flush.
  const toggle = await maleLamballToggle(page);
  await toggle.click();
  if ((await toggle.getAttribute("aria-pressed")) !== "true") fail("toggle did not press");
  await page.waitForTimeout(2500);
  console.log("ok: pal toggled");

  // 5. Wipe local state; a reload must pull the box back from the server.
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await waitPressed(await maleLamballToggle(page));
  console.log("ok: box pulled from server after local wipe");

  // 6. Sign out from the header account menu; the app is gated again.
  await signOut(page);
  await page.waitForURL("**/login");
  await page.goto(BASE);
  await page.waitForURL("**/login");
  console.log("ok: sign out gates the app");

  // 7. Wrong password is rejected, right one gets the box back.
  await signIn(page, "andrew", "not-the-password");
  await page.getByRole("alert").waitFor();
  console.log("ok: wrong password rejected");
  await signIn(page, "andrew", PASSWORD);
  await page.waitForURL(`${BASE}/`);
  await waitPressed(await maleLamballToggle(page));
  console.log("ok: sign back in restores the box");

  // 8. A second account does not see the first account's pals.
  await signOut(page);
  await page.waitForURL("**/login");
  await signUp(page, "friend", INVITE);
  await page.waitForURL(`${BASE}/`);
  await page.waitForTimeout(1000); // let the first pull settle
  const other = await maleLamballToggle(page);
  if ((await other.getAttribute("aria-pressed")) !== "false") {
    fail("second account saw the first account's box");
  }
  console.log("ok: second account starts with an empty box");

  // 9. Items tab: plan an Ancient Furnace, tree + raw totals render.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByText("Items").click();
  await page.getByRole("button", { name: /Choose an item or structure/ }).click();
  await page.getByRole("searchbox", { name: "Search items and structures" }).fill("Ancient Furnace");
  await page.getByRole("button", { name: /^Ancient Furnace/ }).click();
  await page.getByText("Raw materials").waitFor();
  console.log("ok: items tab plans a structure");

  // 10. Gather override: mark an intermediate as gathered, it leaves the tree.
  const gatherBtn = page.getByRole("button", { name: /^Gather / }).first();
  const gatherLabel = (await gatherBtn.getAttribute("aria-label"))!;
  await gatherBtn.click();
  await page.getByText("gathering").first().waitFor();
  console.log(`ok: gather override applies (${gatherLabel})`);

  // 11. Settings: swap the first two tabs; the nav reorders and the change
  // survives a local wipe (pulled back from the account record).
  await nav.getByText("Settings").click();
  const moveDown = page.getByRole("button", { name: /^Move .* down$/ }).first();
  const firstTab = (await moveDown.getAttribute("aria-label"))!.replace(/^Move | down$/g, "");
  await moveDown.click();
  const navLabels = () => nav.locator("button").allTextContents();
  if ((await navLabels())[1] !== firstTab) fail("nav did not reorder");
  await page.waitForTimeout(2500); // let the debounced settings push flush
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1500); // let the pull land
  if ((await navLabels())[1] !== firstTab) fail("tab order did not sync back");
  console.log("ok: settings reorder syncs to the account");

  // 11b. Hidden tabs open straight from the Settings list (the nav is just
  // a shortcut): Find is below the divider by default, tap its row.
  await nav.getByText("Settings").click();
  await page.getByRole("button", { name: "Open Find" }).click();
  await page.getByRole("heading", { name: "Find", exact: true }).waitFor();
  console.log("ok: hidden tab opens from the settings list");

  // 12. Plan tab: pin a one-step plan (Lamball ♂ × Chikipi ♀ → Teafant),
  // check the step off, add the child to the box in one tap, and see the
  // checklist progress survive a local wipe (pulled from the account).
  await openBoxTab(page);
  const search = page.getByRole("searchbox", { name: "Search pals" });
  await search.fill("Lamball");
  await page.getByRole("button", { name: "Male Lamball" }).first().click();
  await search.fill("Chikipi");
  await page.getByRole("button", { name: "Female Chikipi" }).first().click();
  await nav.getByText("Plan").click();
  await page.getByRole("button", { name: /Which pal do you want/ }).click();
  await page.getByRole("searchbox", { name: "Search pals" }).last().fill("Teafant");
  await page.getByRole("button", { name: /Teafant/ }).last().click();
  await page.getByText("eggs expected", { exact: false }).waitFor();
  await page.getByText("Damp Egg", { exact: false }).first().waitFor();
  console.log("ok: plan renders egg + time annotations");
  await page.getByRole("button", { name: "Pin plan" }).click();
  await page.getByText("Pinned plans").waitFor();
  await page.getByText("0 of 1 steps done", { exact: false }).click(); // expand the card
  await page.getByRole("checkbox", { name: "Step done: breed Teafant" }).click();
  const addChip = page.getByRole("button", { name: /^Add ♂ Teafant to box$/ });
  await addChip.click();
  await addChip.waitFor({ state: "detached" }); // gender now in the box, chip gone
  console.log("ok: pinned checklist checks off and adds the child to the box");
  await page.waitForTimeout(2500); // let the debounced pins + box pushes flush
  await page.evaluate(() => window.localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1500); // let the pull land
  await nav.getByText("Plan").click();
  await page.getByText("1 of 1 steps done", { exact: false }).waitFor();
  console.log("ok: pinned plan progress syncs to the account");

  // 13. Other routes (1.3): Mau breeds from two disjoint pairs of this box
  // (Lamball ♂ × Lifmunk ♀ and Foxparks ♂ × Chikipi ♀), so whichever chain
  // the planner shows, one alternative exists behind the sheet.
  await openBoxTab(page);
  await search.fill("Lifmunk");
  await page.getByRole("button", { name: "Female Lifmunk" }).first().click();
  await search.fill("Foxparks");
  await page.getByRole("button", { name: "Male Foxparks" }).first().click();
  await nav.getByText("Plan").click();
  await page.getByRole("button", { name: /Which pal do you want/ }).click();
  await page.getByRole("searchbox", { name: "Search pals" }).last().fill("Mau");
  await page.getByRole("button", { name: /^Mau #/ }).last().click();
  const firstStep = () => page.locator("li").filter({ hasText: "step 1" }).first();
  await firstStep().waitFor();
  const stepBefore = await firstStep().innerText();
  await page.getByRole("button", { name: "Other routes" }).click();
  let sheet = page.locator("dialog[open]").last();
  await sheet.getByText("Each option starts the chain", { exact: false }).waitFor();
  await sheet.locator("ol").first().getByRole("button").first().click();
  await page.getByText("Set aside from your box:", { exact: false }).waitFor();
  if ((await firstStep().innerText()) === stepBefore) {
    fail("picking an alternative route did not change the plan");
  }
  console.log("ok: alternative route swaps the chain and sets the starters aside");

  // Set-asides persist on the device: still active after a reload.
  await page.reload();
  await page.waitForTimeout(1500); // let hydration land so the nav click sticks
  await nav.getByText("Plan").click();
  await page.getByRole("button", { name: /Which pal do you want/ }).click();
  await page.getByRole("searchbox", { name: "Search pals" }).last().fill("Mau");
  await page.getByRole("button", { name: /^Mau #/ }).last().click();
  await page.getByText("Set aside from your box:", { exact: false }).waitFor();
  console.log("ok: set-aside pals persist across a reload");

  // "Use them again" clears the set-asides and the note.
  await page.getByRole("button", { name: "Use them again" }).click();
  await page.getByText("Set aside from your box:", { exact: false }).waitFor({ state: "detached" });
  console.log("ok: set-aside pals come back in one tap");

  // Direct exclusion: set one of the chain's own box pals aside from the sheet.
  await page.getByRole("button", { name: "Other routes" }).click();
  sheet = page.locator("dialog[open]").last();
  await sheet.getByRole("button", { name: /Set aside$/ }).first().click();
  await page.getByText("Set aside from your box:", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Use them again" }).click();
  console.log("ok: a box pal can be set aside straight from the sheet");

  await browser.close();
  console.log("\nsmoke passed");
} finally {
  stop();
}
