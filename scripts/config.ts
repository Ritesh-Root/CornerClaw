import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Config } from "../plugins/bazaar/src/identity.js";
export function settings() {
  const template = JSON.parse(
    readFileSync(
      new URL("../config/openclaw.config.example.json", import.meta.url),
      "utf8",
    ),
  );
  const plugin: Config = template.plugins.entries.bazaar.config;
  plugin.dbPath = resolve(process.env.BAZAAR_DB_PATH || plugin.dbPath);
  plugin.currency = process.env.BAZAAR_CURRENCY || plugin.currency;
  if (!["INR", "USD"].includes(plugin.currency))
    throw new Error("Expected INR or USD");
  template.plugins.load.paths = [resolve("plugins/bazaar")];
  return { template, plugin };
}
