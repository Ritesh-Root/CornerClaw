// Exercise the emitted tool factories with synthetic OpenClaw contexts and an isolated DB.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../plugins/bazaar/dist/index.js";
import { openDb } from "../plugins/bazaar/dist/db.js";
import { seed, center } from "./fixtures.ts";
import { rank } from "../plugins/bazaar/dist/ranking.js";

const temp = mkdtempSync(join(tmpdir(), "clawbazaar-"));
const config = JSON.parse(
  readFileSync("config/openclaw.config.example.json", "utf8"),
).plugins.entries.bazaar.config;
config.dbPath = join(temp, "smoke.db");
try {
  const now = new Date("2026-12-17T07:30:00Z");
  const db = openDb(config.dbPath);
  seed(db, config.currency);
  db.close();
  const factories = new Map();
  plugin.register({
    pluginConfig: config,
    registerTool(factory, { name }) {
      factories.set(name, factory);
    },
  });
  async function call(agentId, name, params) {
    const result = await factories
      .get(name)({ agentId })
      .execute("fixture", params);
    assert.deepEqual(JSON.parse(result.content[0].text), result.details);
    return result.details;
  }
  const args = { kind: "product", query: "socks", ...center };
  assert.equal((await call(undefined, "search_nearby", args)).ok, false);
  const listing = {
    listing_id: "threads-1",
    kind: "product",
    title: "Cotton socks",
    price: 95,
    qty: 20,
  };
  assert.equal(
    (await call("vendor-fixit", "listing_upsert", listing)).ok,
    false,
  );
  assert.equal(
    (await call("vendor-threads", "listing_upsert", listing)).ok,
    true,
  );
  const result = await call("buyer", "search_nearby", args);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].price_minor, 9500);
  const candidates = result.results.map((row) => ({
    ...row,
    trust_score: 0.8,
    source: "listing_fallback",
    valid_until: "2026-12-17T08:30:00Z",
  }));
  const { top } = rank("product", candidates, now, undefined, config.ranking);
  assert.equal(top[0].vendor_id, "threads");
  console.log("Offline fixture • socks • 1 PM IST • listing prices only");
  for (const item of top)
    console.log(
      item.name +
        " — ₹" +
        item.price_minor / 100 +
        " · " +
        item.distance_km +
        " km · " +
        item.label,
    );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
