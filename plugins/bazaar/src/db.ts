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
    db.transaction(() => {
      const version = db.pragma("user_version", { simple: true });
      if (version === 0) {
        db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
        db.pragma("user_version = 1");
      } else if (version !== 1)
        throw new Error("Unsupported Bazaar database version");
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
