// Replay one day of housekeeping on a temporary copy of the demo database.
// The real database is never written.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { openDb } from "../plugins/cornerclaw/src/db.js";
import { invoke } from "../plugins/cornerclaw/src/index.js";
import { maintain } from "../plugins/cornerclaw/src/maintain.js";
import { staleReport } from "../plugins/cornerclaw/src/tools/inventory.js";
import { after } from "../plugins/cornerclaw/src/tools/shared.js";
import { center } from "./fixtures.js";
import { settings } from "./config.js";

const { plugin } = settings();
const temp = mkdtempSync(join(tmpdir(), "cornerclaw-day-"));
const copy = join(temp, "day.db");
const source = new Database(plugin.dbPath, {
  readonly: true,
  fileMustExist: true,
});
source.prepare("VACUUM INTO ?").run(copy);
source.close();
const db = openDb(copy);
process.on("exit", () => {
  db.close();
  rmSync(temp, { recursive: true, force: true });
});
const t0 = new Date().toISOString();
const buyer = (n: number) => ({ agentId: "buyer", sessionKey: "sim-" + n });
const failures: string[] = [];
let attempted = 0;
function step(label: string, result: { ok?: boolean; error?: string }) {
  attempted++;
  if (result.ok === false) failures.push(label + ": " + result.error);
  return result;
}

// Morning traffic: two holds and one repair quote request.
const silent = step(
  "hold left unanswered",
  invoke(db, plugin, buyer(1), "hold_item", { listing_id: "threads-1" }, t0),
);
const accepted = step(
  "hold accepted by owner",
  invoke(db, plugin, buyer(2), "hold_item", { listing_id: "phonehub-5" }, t0),
);
if ("hold_id" in accepted)
  step(
    "owner accepts",
    invoke(
      db,
      plugin,
      { agentId: "vendor-phonehub", senderIsOwner: true },
      "hold_respond",
      { hold_id: accepted.hold_id, accept: true },
      t0,
    ),
  );
step(
  "repair quote request",
  invoke(
    db,
    plugin,
    buyer(3),
    "quote_request_create",
    {
      kind: "service",
      query: "iPhone 12 screen",
      ...center,
      vendor_ids: ["fixit"],
    },
    t0,
  ),
);

const timeline: [string, number][] = [
  ["+2 min", 120],
  ["+15 min", 900],
  ["+24 h", 24 * 3600],
];
for (const [label, seconds] of timeline)
  console.log(label.padEnd(8), maintain(db, after(t0, seconds)));
const holds = db
  .prepare("SELECT status, COUNT(*) n FROM holds GROUP BY status")
  .all();
console.log(
  "holds",
  holds,
  "silent hold",
  "hold_id" in silent ? "made" : "failed",
);
console.log("+24 h 15 min", maintain(db, after(t0, 24 * 3600 + 900)));
console.log("stale listings 26 hours after the simulation started:");
for (const v of staleReport(db, after(t0, 26 * 3600)).vendors)
  console.log(
    `  ${v.vendor_id}: ${v.stale_24h} over 24 h, ${v.stale_48h} over 48 h`,
  );
console.log(
  `setup steps: ${attempted - failures.length} ok, ${failures.length} failed`,
);
for (const f of failures) console.log("  failed", f);
if (failures.length) process.exitCode = 1;
