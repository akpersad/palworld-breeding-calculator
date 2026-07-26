/**
 * One-off migration: copy the pre-accounts box record (hatchery:box) to a
 * per-account key (hatchery:box:<user>:default). Copies, never deletes or
 * overwrites; the old key stays behind as a backup.
 *
 * Deliberately does NOT read .env.local: pass the production credentials
 * explicitly so running this against prod is always a conscious act.
 *
 *   UPSTASH_REDIS_REST_URL=... UPSTASH_REDIS_REST_TOKEN=... \
 *     npx tsx scripts/migrate-box.mts --user <username> [--yes]
 *
 * Without --yes it is a dry run: prints the record (save it as a backup) and
 * what it would do. Refuses to run if the target key already exists.
 */
import { Redis } from "@upstash/redis";

const OLD_KEY = "hatchery:box";

function arg(flag: string): string | null {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

const user = arg("--user");
const yes = process.argv.includes("--yes");
const url = process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.UPSTASH_REDIS_REST_TOKEN;

if (!url || !token) {
  console.error("Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN explicitly (this script does not read .env.local).");
  process.exit(1);
}
if (!user || !/^[a-z0-9][a-z0-9_-]{1,19}$/.test(user)) {
  console.error("Pass --user <username> (the account that should own the existing box).");
  process.exit(1);
}

const newKey = `hatchery:box:${user}:default`;
const redis = new Redis({ url, token });

const record = await redis.get(OLD_KEY);
if (!record) {
  console.error(`Nothing at ${OLD_KEY}; nothing to migrate.`);
  process.exit(1);
}

console.log(`Record at ${OLD_KEY} (save this as a backup):\n`);
console.log(JSON.stringify(record, null, 2));
console.log();

const existing = await redis.get(newKey);
if (existing) {
  console.error(`${newKey} already exists; refusing to overwrite. Delete it manually first if this is intended.`);
  process.exit(1);
}

const userRecord = await redis.get(`hatchery:user:${user}`);
if (!userRecord) {
  console.error(`No account record at hatchery:user:${user}. Create the account through the app first so the box has an owner.`);
  process.exit(1);
}

if (!yes) {
  console.log(`Dry run: would copy ${OLD_KEY} -> ${newKey}. Re-run with --yes to write.`);
  process.exit(0);
}

const result = await redis.set(newKey, record, { nx: true });
if (result !== "OK") {
  console.error(`Write to ${newKey} was skipped (key appeared concurrently). Nothing changed.`);
  process.exit(1);
}
console.log(`Copied ${OLD_KEY} -> ${newKey}. The old key was left in place as a backup.`);
