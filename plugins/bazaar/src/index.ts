import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { Check } from "typebox/value";
import { openDb, type DB } from "./db.js";
import { identify, type Config } from "./identity.js";
import { InputError } from "./sanitize.js";
import { search, searchSchema } from "./tools/search_nearby.js";
import { upsert, upsertSchema } from "./tools/listing_upsert.js";

const tools = {
  search_nearby: {
    description:
      "Find active nearby listings by item keywords and optional budget in major currency units. Buyer only.",
    parameters: searchSchema,
  },
  listing_upsert: {
    description:
      "Add or edit your shop's listing. Price in major units, qty required for new products. Set from_photo for price boards.",
    parameters: upsertSchema,
  },
};
type Name = keyof typeof tools;
export function invoke(
  db: DB,
  config: Config,
  agent: string | undefined,
  name: Name,
  args: unknown,
  now = new Date().toISOString(),
) {
  return db
    .transaction(() => {
      function run() {
        const actor = identify(db, config, agent);
        if (name === "search_nearby") {
          if (actor.role !== "buyer")
            throw new InputError("Only the buyer agent can search.");
          if (!Check(searchSchema, args))
            throw new InputError(
              "Check keywords, coordinates, budget and radius (up to 15 km).",
            );
          return { ok: true, results: search(db, config.currency, args, now) };
        }
        if (actor.role !== "vendor")
          throw new InputError("Only a shop agent can edit listings.");
        if (!Check(upsertSchema, args))
          throw new InputError(
            "Check the listing fields. Shop identity is set automatically.",
          );
        return {
          ok: true,
          ...upsert(db, actor.vendor_id, config.currency, args, now),
        };
      }
      let result;
      try {
        result = run();
      } catch (e) {
        result = {
          ok: false,
          error:
            e instanceof InputError
              ? e.message
              : "Could not process this request.",
        };
      }
      // Do not persist queries, coordinates, arbitrary keys or other untrusted input.
      db.prepare(
        "INSERT INTO audit_log(at,agent_id,tool,args_json,result) VALUES(?,?,?,'{}',?)",
      ).run(now, agent ?? null, name, result.ok ? "ok" : "rejected");
      return result;
    })
    .immediate();
}

export default definePluginEntry({
  id: "bazaar",
  name: "ClawBazaar",
  description: "Local shop inventory and nearby search.",
  register(api) {
    const config = api.pluginConfig as Config;
    for (const name of Object.keys(tools) as Name[]) {
      api.registerTool(
        (ctx) => ({
          name,
          label: name,
          ...tools[name],
          async execute(_id, params) {
            let db: DB | undefined;
            let details;
            try {
              db = openDb(config.dbPath);
              details = invoke(db, config, ctx.agentId, name, params);
            } catch {
              details = {
                ok: false,
                error: "Bazaar registry unavailable. Check setup.",
              };
            } finally {
              db?.close();
            }
            return {
              content: [
                { type: "text" as const, text: JSON.stringify(details) },
              ],
              details,
            };
          },
        }),
        { name },
      );
    }
  },
});
