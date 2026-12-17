import { openDb } from "../src/db.js";
import { seed, center } from "../../../scripts/fixtures.js";
import { settings } from "../../../scripts/config.js";
import { invoke } from "../src/index.js";
import { onTestFinished } from "vitest";
export const now = "2026-12-17T07:30:00.000Z";
export const socks = { ...center, query: "socks", kind: "product" };
export const product = {
  title: "Wool socks",
  kind: "product",
  price: "₹149",
  qty: 4,
};
export function fixture() {
  const db = openDb(":memory:");
  onTestFinished(() => {
    db.close();
  });
  const config = { ...settings().plugin, dbPath: ":memory:", currency: "INR" };
  seed(db, config.currency, now);
  return {
    db,
    config,
    run: (
      actor: string | undefined,
      name: "search_nearby" | "listing_upsert",
      args: unknown,
    ) => invoke(db, config, actor, name, args, now),
    search: (params: object = {}) => {
      const response = invoke(
        db,
        config,
        "buyer",
        "search_nearby",
        { ...socks, ...params },
        now,
      );
      if (!("results" in response)) throw Error(JSON.stringify(response));
      return response.results!;
    },
  };
}
