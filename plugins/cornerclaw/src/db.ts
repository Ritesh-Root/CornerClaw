import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type DB = Database.Database;
export function openDb(path: string): DB {
  if (path !== ":memory:")
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path, { timeout: 3000 });
  try {
    db.pragma("foreign_keys = ON");
    db.pragma("journal_mode = WAL");
    if (db.pragma("user_version", { simple: true }) !== 2)
      db.transaction(() => {
        const version = db.pragma("user_version", { simple: true }) as number;
        if (version > 2)
          throw new Error("Unsupported CornerClaw database version");
        if (version === 0) {
          db.exec(
            readFileSync(new URL("./schema.sql", import.meta.url), "utf8"),
          );
        }
        if (version < 2) {
          // Local key for opaque, stable buyer references across Gateway restarts.
          db.exec(`
            CREATE TABLE registry_key (id INTEGER PRIMARY KEY CHECK(id=1), secret BLOB NOT NULL) STRICT;
            INSERT INTO registry_key VALUES (1, randomblob(32));
            CREATE INDEX targets_by_shop ON quote_targets(vendor_id,responded_at);
            CREATE INDEX requests_by_buyer ON quote_requests(buyer_ref,created_at);
            CREATE INDEX holds_by_buyer ON holds(buyer_ref,status,expires_at);
            PRAGMA user_version=2;
          `);
        }
      }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
