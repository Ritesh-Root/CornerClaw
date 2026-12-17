import { Type, type Static } from "typebox";
import { kind, money } from "./listing_upsert.js";
import { km, rounded, type Point } from "../geo.js";
import { keywords, minor, InputError } from "../sanitize.js";
import type { DB } from "../db.js";
export const searchSchema = Type.Object(
  {
    kind,
    query: Type.String({
      minLength: 1,
      maxLength: 160,
      description:
        "Item keywords only. Put budget and distance in their own fields.",
    }),
    lat: Type.Number({ minimum: -90, maximum: 90 }),
    lng: Type.Number({ minimum: -180, maximum: 180 }),
    radius_km: Type.Optional(Type.Number({ exclusiveMinimum: 0, maximum: 15 })),
    max_budget: Type.Optional(money),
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

export function search(db: DB, currency: string, p: Params, now: string) {
  const words = [...new Set(keywords(p.query).split(" ").filter(Boolean))];
  if (!words.length) throw new InputError("Enter item or service keywords.");
  const budget =
    p.max_budget === undefined ? Number.MAX_SAFE_INTEGER : minor(p.max_budget);
  const origin = rounded(p);
  const matches = words
    .map(() => "instr(' ' || l.normalized || ' ', ?) > 0")
    .join(" AND ");
  const rows = db
    .prepare(
      `SELECT l.id listing_id,l.vendor_id,v.name,v.lat,v.lng,v.open_hours,
    l.title,l.price_minor,l.currency,l.turnaround_hours,l.last_confirmed_at,
    l.qty-COALESCE((SELECT SUM(qty) FROM holds WHERE listing_id=l.id AND status IN ('pending','accepted') AND expires_at>?),0) available_qty
    FROM listings l JOIN vendors v ON l.vendor_id=v.id
    WHERE l.kind=? AND l.status='active' AND l.currency=? AND l.price_minor<=?
    AND (l.kind!='buyback' OR v.verified=1) AND ${matches}`,
    )
    .all(
      now,
      p.kind,
      currency,
      budget,
      ...words.map((w) => " " + w + " "),
    ) as Row[];
  return rows
    .flatMap(({ lat, lng, last_confirmed_at, ...item }) => {
      const distance = km(origin, { lat, lng });
      if (distance > (p.radius_km ?? 3) || (item.available_qty ?? 1) <= 0)
        return [];
      return [
        {
          ...item,
          distance_km: Math.round(distance * 100) / 100,
          freshness_hours: Math.max(
            0,
            Math.floor(
              (Date.parse(now) - Date.parse(last_confirmed_at)) / 36000,
            ) / 100,
          ),
        },
      ];
    })
    .sort(
      (a, b) =>
        a.distance_km - b.distance_km ||
        a.listing_id.localeCompare(b.listing_id),
    )
    .slice(0, p.limit ?? 10);
}
