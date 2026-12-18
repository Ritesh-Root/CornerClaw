import { test, expect } from "vitest";
import { rank, type Candidate } from "../src/ranking.js";
import { km, rounded } from "../src/geo.js";
import { clean, minor } from "../src/sanitize.js";

const now = new Date("2026-12-17T07:30:00Z"); // 13:00 IST
function offer(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    vendor_id: id,
    price_minor: 10000,
    distance_km: 1,
    freshness_hours: 1,
    trust_score: 1,
    open_hours: "10:00-20:00",
    valid_until: "2026-12-17T08:00:00Z",
    source: "live_agent",
    ...overrides,
  };
}
test("a short walk can outweigh a small saving", () => {
  const items = [
    offer("far", { distance_km: 3 }),
    offer("near", { distance_km: 0.2, price_minor: 11000 }),
  ];
  expect(rank("product", items, now).top[0].vendor_id).toBe("near");
  expect(
    rank("product", items, now, undefined, { distance: 0 }).top[0].vendor_id,
  ).toBe("far");
});
test("stale fallbacks are labelled and penalized", () => {
  const items = [
    offer("old", {
      price_minor: 8000,
      source: "listing_fallback",
      freshness_hours: 50,
    }),
    offer("live"),
  ];
  const { top } = rank("product", items, now);
  expect(top[0].vendor_id).toBe("live");
  expect(top[1].label).toBe("unconfirmed");
  expect(top[1].score).toBeCloseTo(1.12 * 1.6);
});
test.each([
  [23, 1.1],
  [24, 1.25],
  [48, 1.25],
  [49, 1.6],
])("fallback penalty at %i hours", (age, factor) => {
  const candidate = offer("a", {
    source: "listing_fallback",
    freshness_hours: age,
  });
  expect(rank("product", [candidate], now).top[0].score).toBeCloseTo(
    1.12 * factor,
  );
});
test("buyback maximizes offer", () => {
  expect(
    rank("buyback", [offer("low"), offer("high", { price_minor: 12000 })], now)
      .top[0].vendor_id,
  ).toBe("high");
});
test("budget, expired prices and depleted stock are filtered", () => {
  const items = [
    offer("expensive", { price_minor: 10001 }),
    offer("ok"),
    offer("expired", { valid_until: now.toISOString() }),
    offer("empty", { available_qty: 0 }),
  ];
  expect(
    rank("product", items, now, 10000).top.map((x) => x.vendor_id),
  ).toEqual(["ok"]);
});
test("shop hours use local time including overnight intervals", () => {
  const x = rank(
    "product",
    [
      offer("night", { open_hours: "21:00-04:00" }),
      offer("day", { open_hours: "13:00-18:00" }),
    ],
    now,
  );
  expect(x.closed[0].label).toBe("opens at 21:00");
  expect(x.top.map((x) => x.vendor_id)).toEqual(["day"]);
});
test("service speed, trust, near tie-break and three result cap", () => {
  const set = [
    offer("slow", { turnaround_hours: 120 }),
    offer("express", { price_minor: 11000, turnaround_hours: 1 }),
    offer("poor", { trust_score: 0.2 }),
    offer("ok"),
    offer("near", { distance_km: 0 }),
  ];
  const x = rank("service", set, now, undefined, { distance: 0 });
  expect(x.top.map((x) => x.vendor_id)).toEqual(["near", "ok", "express"]);
  expect(x.more).toBe(2);
});
test("haversine km and coarse coordinate rounding", () => {
  expect(km({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111.195, 2);
  expect(rounded({ lat: 12.93489, lng: 77.62371 })).toEqual({
    lat: 12.935,
    lng: 77.624,
  });
});
test("integer paise for decimal, grouped and shorthand prices", () => {
  expect(["8,999", "₹8999", "8.9k", "1,23,456.70", 0.29].map(minor)).toEqual([
    899900, 899900, 890000, 12345670, 29,
  ]);
  for (const invalid of [
    0,
    -1,
    Infinity,
    ".001",
    "8,99",
    "2e3",
    "nine",
    "9".repeat(20),
  ])
    expect(() => minor(invalid)).toThrow();
});
test("strip controls and cap Unicode text", () => {
  expect(clean("a\n<b>\u202e c")).toBe("a b c");
  expect(Array.from(clean("🍏".repeat(500)))).toHaveLength(200);
});
