// Put the demo database back to the seeded state. Three PhoneHub listings are
// made 50 hours old so the owner freshness check has something to ask about.
import { openDb } from "../plugins/cornerclaw/src/db.js";
import { seed } from "./fixtures.js";
import { settings } from "./config.js";

const STALE = ["phonehub-1", "phonehub-2", "phonehub-3"];
const { plugin } = settings();
const db = openDb(plugin.dbPath);
try {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 50 * 3600_000).toISOString();
  db.transaction(() => {
    for (const table of [
      "holds",
      "quotes",
      "quote_targets",
      "quote_requests",
      "audit_log",
      "listings",
      "vendors",
    ])
      db.prepare(`DELETE FROM ${table}`).run();
    seed(db, plugin.currency, now);
    const stale = db.prepare(
      "UPDATE listings SET last_confirmed_at=? WHERE id=?",
    );
    for (const id of STALE)
      if (!stale.run(old, id).changes) throw new Error("Missing listing " + id);
  })();
  console.log(
    db
      .prepare(
        `SELECT (SELECT count(*) FROM vendors) shops, count(*) listings,
        SUM(last_confirmed_at<?) stale_48h FROM listings`,
      )
      .get(new Date(Date.now() - 48 * 3600_000).toISOString()),
  );
} finally {
  db.close();
}
