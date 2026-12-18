import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import { minor, InputError, publicText, requireInput } from "../sanitize.js";
import { money } from "./listing_upsert.js";
import { candidates, type RequestRow } from "./quote_requests.js";
import { newId, id, after } from "./shared.js";

export const submitSchema = Type.Object(
  {
    request_id: id,
    listing_id: Type.Optional(id),
    price: money,
    available_qty: Type.Optional(
      Type.Integer({ minimum: 0, maximum: 1000000 }),
    ),
    turnaround_hours: Type.Optional(
      Type.Integer({
        minimum: 0,
        maximum: 8760,
        description:
          "Service hours only. Omit this field for products and buyback.",
      }),
    ),
    valid_minutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 1440 })),
    note: Type.Optional(Type.String({ maxLength: 4096 })),
  },
  { additionalProperties: false },
);

export function submit(
  db: DB,
  vendor: string,
  currency: string,
  owner: boolean,
  p: Static<typeof submitSchema>,
  now: string,
) {
  const r = db
    .prepare(
      `SELECT r.* FROM quote_requests r JOIN quote_targets t ON t.request_id=r.id
   JOIN vendors v ON t.vendor_id=v.id WHERE v.id=? AND r.id=? AND r.status='open' AND r.deadline_at>?
   AND (r.kind!='buyback' OR v.verified=1)`,
    )
    .get(vendor, p.request_id, now) as RequestRow | undefined;
  requireInput(
    r,
    "No open request matches that ID for this shop. Check quote_request_open once and retry only if the matching request is still listed. Copy its exact request_id.",
  );
  const price = minor(p.price);
  const matches = candidates(db, currency, r, now).filter(
    (x) => x.vendor_id === vendor,
  );
  const listing = p.listing_id
    ? matches.find((x) => x.listing_id === p.listing_id)
    : matches.find((x) => x.price_minor === price);
  if (!listing && (p.listing_id || r.kind !== "service" || !owner))
    throw new InputError("Select one of this request's active shop listings.");
  if (!owner && listing?.price_minor !== price)
    throw new InputError("Use the exact listed price in major currency units.");
  if (r.kind !== "service" && (p.turnaround_hours ?? 0) !== 0)
    throw new InputError(
      "Omit turnaround_hours for a product or buyback offer.",
    );
  if (
    r.kind === "service" &&
    !owner &&
    p.turnaround_hours !== undefined &&
    listing?.turnaround_hours !== p.turnaround_hours
  )
    throw new InputError(
      "Use the listed service time or omit turnaround_hours.",
    );
  if (r.max_budget_minor !== null && price > r.max_budget_minor)
    throw new InputError("This price exceeds the requested budget.");
  const qty = p.available_qty ?? listing?.available_qty ?? null;
  if (
    listing?.available_qty != null &&
    qty !== null &&
    qty > listing.available_qty
  )
    throw new InputError("Stock changed. Check availability again.");
  const hours =
    r.kind === "service"
      ? (p.turnaround_hours ?? listing?.turnaround_hours ?? null)
      : null;
  if (r.kind === "service" && hours === null)
    throw new InputError("Include a service turnaround in hours.");
  const source = owner ? "owner_confirmed" : "live_agent";
  const valid_until = after(now, 60 * (p.valid_minutes ?? 60));
  const quote = db
    .prepare(
      `INSERT INTO quotes
  (id,request_id,vendor_id,listing_id,price_minor,currency,available_qty,turnaround_hours,valid_until,note,source,created_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(request_id,vendor_id) DO UPDATE SET listing_id=excluded.listing_id,price_minor=excluded.price_minor,
   available_qty=excluded.available_qty,turnaround_hours=excluded.turnaround_hours,valid_until=excluded.valid_until,
   note=excluded.note,source=excluded.source,created_at=excluded.created_at
  WHERE quotes.source!='owner_confirmed' OR excluded.source='owner_confirmed' RETURNING id`,
    )
    .pluck()
    .get(
      newId(),
      r.id,
      vendor,
      listing?.listing_id ?? null,
      price,
      currency,
      qty,
      hours,
      valid_until,
      p.note ? publicText(p.note) : null,
      source,
      now,
    );
  requireInput(quote, "A confirmed owner quote already exists.");
  db.prepare(
    `UPDATE quote_targets SET responded_at=?,notified_at=coalesce(notified_at,?)
    WHERE request_id=? AND vendor_id=?`,
  ).run(now, now, r.id, vendor);
  return { quote_id: quote, request_id: r.id, source, valid_until };
}
