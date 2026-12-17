import type { DB } from "./db.js";
import type { Weights } from "./ranking.js";
import { InputError } from "./sanitize.js";
export type Config = {
  dbPath: string;
  currency: string;
  ranking?: Weights;
  roleMap: Record<
    string,
    { role: "buyer" } | { role: "vendor"; vendor_id: string }
  >;
};
export function identify(db: DB, config: Config, id: string | undefined) {
  if (id && Object.hasOwn(config.roleMap, id)) {
    const actor = config.roleMap[id];
    if (actor.role === "buyer") return actor;
    if (
      actor.role === "vendor" &&
      db
        .prepare("SELECT 1 FROM vendors WHERE id=? AND agent_id=?")
        .get(actor.vendor_id, id)
    )
      return actor;
  }
  throw new InputError("Unknown agent. Check the Bazaar role map.");
}
