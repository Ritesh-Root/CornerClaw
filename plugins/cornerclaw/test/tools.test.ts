import { test, expect } from "vitest";
import { fixture, product, now } from "./fixture.js";
import { seed } from "../../../scripts/fixtures.js";
test("seed is repeatable and preserves owner changes", () => {
  const { db, run, search } = fixture();
  expect(
    run("vendor-threads", "listing_upsert", {
      ...product,
      listing_id: "threads-1",
      price: 88,
    }),
  ).toMatchObject({ ok: true });
  seed(db);
  expect(db.prepare("select count(*) n from listings").get()).toEqual({
    n: 40,
  });
  expect(search()[0]).toMatchObject({ price_minor: 8800, title: "Wool socks" });
  expect(db.pragma("foreign_key_check")).toEqual([]);
});
test("nearby search uses bounds, keywords, tags, budget and limit", () => {
  const { search } = fixture();
  expect(search().map((x) => x.vendor_id)).toEqual(["threads", "phonehub"]);
  expect(search({ radius_km: 0.6 })).toHaveLength(1);
  expect(search({ limit: 1 })).toHaveLength(1);
  expect(search({ query: "5G phone", max_budget: "₹12,000" })).toHaveLength(4);
  expect(search({ kind: "service", query: "iphone 12 screen" })).toHaveLength(
    3,
  );
  expect(search({ max_budget: 98 })).toEqual([]);
});
test("buyback excludes unverified vendors", () => {
  const { search, db } = fixture();
  const params = { kind: "buyback", query: "broken redmi note 10" };
  expect(search(params)).toHaveLength(2);
  db.exec("UPDATE vendors SET verified=0 WHERE id='fixit'");
  expect(search(params).map((x) => x.vendor_id)).toEqual(["resale"]);
});
test("new listings are searchable and updates preserve stock and tags", () => {
  const { run, search } = fixture();
  const first = run("vendor-threads", "listing_upsert", {
    ...product,
    tags: "winter",
  });
  expect(first).toMatchObject({ ok: true, price_minor: 14900 });
  expect(search({ query: "winter" })).toHaveLength(1);
  const listing_id = search({ query: "winter" })[0].listing_id;
  expect(
    run("vendor-threads", "listing_upsert", {
      ...product,
      listing_id,
      qty: undefined,
      price: "95.99",
    }),
  ).toMatchObject({ qty: 4, price_minor: 9599 });
  expect(search({ query: "winter" })[0].price_minor).toEqual(9599);
});
test("photo drafts cannot be activated by upsert; hidden stock stays hidden", () => {
  const { run, search } = fixture();
  const result = run("vendor-threads", "listing_upsert", {
    ...product,
    from_photo: true,
    status: "active",
  });
  expect(result).toMatchObject({ status: "draft" });
  if (!("listing_id" in result)) throw Error("missing listing");
  expect(
    run("vendor-threads", "listing_upsert", {
      ...product,
      listing_id: result.listing_id,
      status: "active",
    }),
  ).toMatchObject({ status: "draft" });
  run("vendor-threads", "listing_upsert", { ...product, qty: 0 });
  run("vendor-threads", "listing_upsert", { ...product, status: "paused" });
  expect(search({ query: "wool" })).toHaveLength(0);
});
test("only active unexpired holds reduce available inventory", () => {
  const { db, search } = fixture();
  db.prepare(
    "insert into holds values ('h','threads-1','threads','anonymous',30,'pending',?,?)",
  ).run("2026-12-17T07:40:00.000Z", now);
  expect(search()).toHaveLength(1);
  db.prepare("update holds set expires_at=?").run(now);
  expect(search()[0].available_qty).toBe(30);
});
