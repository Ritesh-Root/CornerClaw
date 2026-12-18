import { openDb } from "../plugins/cornerclaw/src/db.js";
import { seed } from "./fixtures.js";
import { settings } from "./config.js";
const { plugin } = settings();
const db = openDb(plugin.dbPath);
try {
  seed(db, plugin.currency);
  console.log(
    db
      .prepare(
        "SELECT (SELECT count(*) FROM vendors) shops, count(*) listings FROM listings",
      )
      .get(),
  );
} finally {
  db.close();
}
