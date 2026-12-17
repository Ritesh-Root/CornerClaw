import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import { clean, publicText, InputError } from "../sanitize.js";
import { availableSQL, hoursSince, id } from "./shared.js";

const hours = Type.String({
  pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]-(?:[01][0-9]|2[0-3]):[0-5][0-9]$",
});
export const profileSchema = Type.Object(
  {
    action: Type.Union([Type.Literal("get"), Type.Literal("update")]),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
    open_hours: Type.Optional(hours),
    address: Type.Optional(Type.String({ minLength: 1, maxLength: 180 })),
  },
  { additionalProperties: false },
);

export function profile(
  db: DB,
  vendor: string,
  p: Static<typeof profileSchema>,
) {
  if (p.action === "update") {
    const name = p.name === undefined ? null : publicText(p.name, 80);
    const address = p.address === undefined ? null : clean(p.address, 180);
    if (name === "" || address === "" || !(name || address || p.open_hours))
      throw new InputError("Include a shop name, opening hours or address.");
    db.prepare(
      `UPDATE vendors SET name=coalesce(?,name),open_hours=coalesce(?,open_hours),
      address=coalesce(?,address) WHERE id=?`,
    ).run(name, p.open_hours ?? null, address, vendor);
  }
  return {
    shop: db
      .prepare(
        "SELECT name, category, open_hours, address, verified FROM vendors WHERE id=?",
      )
      .get(vendor) as {
      name: string;
      category: string;
      open_hours: string;
      address: string | null;
      verified: number;
    },
  };
}

export const listSchema = Type.Object(
  {
    status: Type.Optional(
      Type.Union([
        Type.Literal("draft"),
        Type.Literal("active"),
        Type.Literal("paused"),
      ]),
    ),
    offset: Type.Optional(Type.Integer({ minimum: 0, maximum: 1000000 })),
  },
  { additionalProperties: false },
);
export function listMine(
  db: DB,
  vendor: string,
  p: Static<typeof listSchema>,
  now: string,
) {
  const rows = db
    .prepare(
      `SELECT id listing_id,kind,title,price_minor,price_minor/100.0 price,currency,qty,
    ${availableSQL} available_qty,turnaround_hours,status,last_confirmed_at
    FROM listings l WHERE vendor_id=@vendor AND (@status IS NULL OR status=@status)
    ORDER BY last_confirmed_at,id LIMIT 21 OFFSET @offset`,
    )
    .all({ vendor, now, status: p.status ?? null, offset: p.offset ?? 0 }) as {
    last_confirmed_at: string;
  }[];
  return {
    listings: rows.slice(0, 20).map(({ last_confirmed_at, ...row }) => ({
      ...row,
      freshness_hours: hoursSince(last_confirmed_at, now),
    })),
    next_offset: rows.length > 20 ? (p.offset ?? 0) + 20 : null,
  };
}

export const confirmSchema = Type.Object(
  {
    listing_ids: Type.Union([
      Type.Literal("all"),
      Type.Array(id, { minItems: 1, maxItems: 50, uniqueItems: true }),
    ]),
  },
  { additionalProperties: false },
);
export function confirm(
  db: DB,
  vendor: string,
  p: Static<typeof confirmSchema>,
  now: string,
) {
  const ids = p.listing_ids;
  const all = ids === "all";
  const filter = all
    ? "status!='paused'"
    : "id IN (SELECT value FROM json_each(@ids))";
  const result = db
    .prepare(
      `UPDATE listings SET status=CASE WHEN status='draft' THEN 'active' ELSE status END,
    last_confirmed_at=@now, updated_at=@now WHERE vendor_id=@vendor AND ${filter}`,
    )
    .run({ now, vendor, ids: JSON.stringify(ids) });
  if (!all && result.changes !== ids.length)
    throw new InputError("Check the listing IDs in your shop.");
  return { confirmed: result.changes };
}

export function staleReport(db: DB, now: string) {
  const groups = db
    .prepare(
      `SELECT vendor_id,COUNT(*) stale_24h,
    SUM(last_confirmed_at < ?) stale_48h FROM listings
    WHERE status='active' AND last_confirmed_at < ? GROUP BY vendor_id ORDER BY vendor_id`,
    )
    .all(
      new Date(Date.parse(now) - 48 * 3600000).toISOString(),
      new Date(Date.parse(now) - 24 * 3600000).toISOString(),
    ) as { vendor_id: string; stale_24h: number; stale_48h: number }[];
  const list =
    db.prepare(`SELECT id listing_id,title,last_confirmed_at FROM listings
    WHERE vendor_id=? AND status='active' AND last_confirmed_at < ? ORDER BY last_confirmed_at,id LIMIT 10`);
  return {
    vendors: groups.map((g) => ({
      ...g,
      listings: list.all(
        g.vendor_id,
        new Date(Date.parse(now) - 24 * 3600000).toISOString(),
      ),
    })),
  };
}
