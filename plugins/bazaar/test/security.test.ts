import { test, expect } from "vitest";
import { fixture, product, socks } from "./fixture.js";
test("cannot forge vendor or edit another shop", () => {
  const { run, search } = fixture();
  for (const fields of [
    { vendor_id: "threads" },
    { listing_id: "threads-1" },
  ]) {
    expect(
      run("vendor-phonehub", "listing_upsert", { ...product, ...fields }),
    ).toMatchObject({ ok: false });
  }
  expect(search()[0].price_minor).toBe(9900);
});
test("unknown identities, swapped roles and misconfigured shops fail closed", () => {
  const { run, config } = fixture();
  expect(run("buyer", "listing_upsert", product).ok).toBe(false);
  for (const actor of [undefined, "unknown", "vendor-fixit", "__proto__"])
    expect(run(actor, "search_nearby", socks).ok).toBe(false);
  config.roleMap["vendor-tailor"] = { role: "vendor", vendor_id: "threads" };
  expect(run("vendor-tailor", "listing_upsert", product).ok).toBe(false);
});
test("reject malformed inputs and audit both outcomes without buyer data", () => {
  const { run, db } = fixture();
  for (const args of [
    { lat: 95 },
    { radius_km: 16 },
    { limit: -1 },
    { max_budget: "free" },
    { query: " " },
  ]) {
    expect(run("buyer", "search_nearby", { ...socks, ...args }).ok).toBe(false);
  }
  for (const args of [
    { price: 0 },
    { price: -20 },
    { qty: 0.2 },
    { currency: "USD" },
    { title: "" },
  ]) {
    expect(
      run("vendor-tailor", "listing_upsert", { ...product, ...args }).ok,
    ).toBe(false);
  }
  expect(run("buyer", "search_nearby", socks).ok).toBe(true);
  const log = db.prepare("select * from audit_log").all();
  expect(log).toHaveLength(11);
  expect(JSON.stringify(log)).not.toMatch(/socks|12\.935|77\.624/);
});
