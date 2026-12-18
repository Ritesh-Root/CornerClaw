import { Type, type Static } from "typebox";
import { kind, money } from "./listing_upsert.js";
import { km, rounded, type Point } from "../geo.js";
import { keywords, minor, InputError } from "../sanitize.js";
import type { DB } from "../db.js";
import { availableSQL, hoursSince } from "./shared.js";

export const requestFields = {
  kind,
  query: Type.String({
    minLength: 1,
    maxLength: 160,
    description:
      "Item keywords only, e.g. iphone 12 screen. Omit intent, urgency, price and location.",
  }),
  lat: Type.Number({ minimum: -90, maximum: 90 }),
  lng: Type.Number({ minimum: -180, maximum: 180 }),
  radius_km: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 15 })),
  max_budget: Type.Optional(money),
};
export const searchSchema = Type.Object(
  {
    ...requestFields,
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 30 })),
  },
  { additionalProperties: false },
);
type Params = Static<typeof searchSchema>;
type Row = Point & {
  listing_id: string;
  vendor_id: string;
  name: string;
  title: string;
  price_minor: number;
  currency: string;
  available_qty: number | null;
  turnaround_hours: number | null;
  last_confirmed_at: string;
  open_hours: string;
};
export type Criteria = Pick<
  Params,
  "kind" | "query" | "radius_km" | "lat" | "lng"
> & { max_budget_minor?: number | null };

export function matching(db: DB, currency: string, p: Criteria, now: string) {
  const words = [...new Set(keywords(p.query).split(" ").filter(Boolean))];
  if (!words.length) throw new InputError("Enter item or service keywords.");
  const origin = rounded(p);
  const rows = db
    .prepare(
      `SELECT l.id listing_id, l.vendor_id, v.name, v.lat, v.lng, v.open_hours,
    l.title,l.price_minor,l.currency,l.turnaround_hours,l.last_confirmed_at,l.normalized,
    ${availableSQL} available_qty FROM listings l JOIN vendors v ON l.vendor_id=v.id
    WHERE l.kind=@kind AND l.status='active' AND l.currency=@currency AND l.price_minor<=@budget
    AND (l.kind!='buyback' OR v.verified=1)`,
    )
    .all({
      now,
      kind: p.kind,
      currency,
      budget: p.max_budget_minor ?? Number.MAX_SAFE_INTEGER,
    }) as (Row & { normalized: string })[];
  return rows
    .flatMap(({ lat, lng, normalized, last_confirmed_at, ...item }) => {
      const tokens = new Set(normalized.split(" "));
      if (!words.every((w) => tokens.has(w))) return [];
      const distance = km(origin, { lat, lng });
      if (distance > (p.radius_km ?? 3) || (item.available_qty ?? 1) <= 0)
        return [];
      return [
        {
          ...item,
          price: item.price_minor / 100,
          distance_km: Math.round(distance * 100) / 100,
          freshness_hours: hoursSince(last_confirmed_at, now),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.distance_km - b.distance_km ||
        a.listing_id.localeCompare(b.listing_id),
    );
}
export function search(db: DB, currency: string, p: Params, now: string) {
  const max_budget_minor =
    p.max_budget === undefined ? null : minor(p.max_budget);
  return matching(db, currency, { ...p, max_budget_minor }, now).slice(
    0,
    p.limit ?? 10,
  );
}

// The buyer model needs routing information here. Showing listing prices at
// this point lets a model mistake a nearby search for a finished quote round.
export function searchHandoff(p: Params, text: string) {
  let data: { ok?: boolean; results?: ReturnType<typeof search> };
  try {
    data = JSON.parse(text);
  } catch {
    return;
  }
  if (!data?.ok || !Array.isArray(data.results) || !data.results.length) return;
  const { limit, ...request } = p;
  return JSON.stringify({
    ok: true,
    next_tool: "quote_request_create",
    next_arguments: {
      ...request,
      ...rounded(p),
      vendor_ids: [...new Set(data.results.map((x) => x.vendor_id))].slice(
        0,
        10,
      ),
    },
    results: data.results.map(
      ({ vendor_id, distance_km, freshness_hours }) => ({
        vendor_id,
        distance_km,
        freshness_hours,
      }),
    ),
  });
}
