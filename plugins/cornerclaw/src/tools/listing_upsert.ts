import { checkStock, newId } from "./shared.js";
import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import { clean, keywords, minor, InputError } from "../sanitize.js";

export const kind = Type.Union([
  Type.Literal("product"),
  Type.Literal("service"),
  Type.Literal("buyback"),
]);
export const money = Type.Union([
  Type.Number({ exclusiveMinimum: 0 }),
  Type.String({ minLength: 1, maxLength: 32 }),
]);
export const upsertSchema = Type.Object(
  {
    listing_id: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    kind,
    title: Type.String({ minLength: 1, maxLength: 120 }),
    price: money,
    currency: Type.Optional(Type.String({ pattern: "^[A-Z]{3}$" })),
    qty: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
    turnaround_hours: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 8760 }),
    ),
    condition: Type.Optional(Type.String({ maxLength: 100 })),
    tags: Type.Optional(
      Type.String({
        maxLength: 250,
        description: "Comma-separated search terms",
      }),
    ),
    status: Type.Optional(
      Type.Union([
        Type.Literal("draft"),
        Type.Literal("active"),
        Type.Literal("paused"),
      ]),
    ),
    from_photo: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
type Listing = Static<typeof upsertSchema>;
type Previous = {
  kind: Listing["kind"];
  qty: number | null;
  turnaround_hours: number | null;
  tags: string;
  condition: string;
  status: string;
};

export function upsert(
  db: DB,
  vendor: string,
  currency: string,
  p: Listing,
  now: string,
) {
  if (p.currency && p.currency !== currency)
    throw new InputError("Use " + currency + " for this registry.");
  const id = p.listing_id ?? newId();
  const old = db
    .prepare("SELECT * FROM listings WHERE id=? AND vendor_id=?")
    .get(id, vendor) as Previous | undefined;
  if (p.listing_id && !old)
    throw new InputError("Listing not found in your shop.");
  if (old && old.kind !== p.kind)
    throw new InputError("Create a separate listing to change its kind.");
  const title = clean(p.title, 120);
  if (!keywords(title))
    throw new InputError("Give the listing a searchable title.");
  const qty = p.kind === "product" ? (p.qty ?? old?.qty ?? null) : null;
  if (p.kind === "product" && qty === null)
    throw new InputError("Include the number of items in stock.");
  const tags = clean(p.tags ?? old?.tags ?? "", 250);
  const status =
    p.from_photo || old?.status === "draft"
      ? "draft"
      : (p.status ?? old?.status ?? "active");
  if (old && qty !== null) checkStock(db, id, qty, status, now);
  const row = {
    id,
    vendor,
    kind: p.kind,
    title,
    normalized: keywords(title + " " + tags),
    tags,
    price_minor: minor(p.price),
    currency,
    qty,
    turnaround_hours:
      p.kind === "service"
        ? (p.turnaround_hours ?? old?.turnaround_hours ?? null)
        : null,
    condition: clean(p.condition ?? old?.condition ?? "", 100),
    status,
    now,
  };
  db.prepare(
    `INSERT INTO listings
    (id,vendor_id,kind,title,normalized,tags,price_minor,currency,qty,turnaround_hours,condition,status,last_confirmed_at,created_at,updated_at)
    VALUES (@id,@vendor,@kind,@title,@normalized,@tags,@price_minor,@currency,@qty,@turnaround_hours,@condition,@status,@now,@now,@now)
    ON CONFLICT(id) DO UPDATE SET title=excluded.title, normalized=excluded.normalized,tags=excluded.tags,
    price_minor=excluded.price_minor,qty=excluded.qty,turnaround_hours=excluded.turnaround_hours,
    condition=excluded.condition,status=excluded.status,last_confirmed_at=excluded.last_confirmed_at,updated_at=excluded.updated_at
    WHERE listings.vendor_id=excluded.vendor_id`,
  ).run(row);
  return {
    listing_id: id,
    title,
    price_minor: row.price_minor,
    currency,
    qty,
    status,
  };
}
