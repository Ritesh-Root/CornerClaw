import { quoteNotice, quoteSend } from "../notifications.js";
import { randomBytes } from "node:crypto";
import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import { km, rounded } from "../geo.js";
import type { Config } from "../identity.js";
import type { Kind } from "../ranking.js";
import { InputError, minor, publicText, requireInput } from "../sanitize.js";
import { matching, requestFields } from "./search_nearby.js";
import { pendingHolds } from "./holds.js";
import { after, id } from "./shared.js";

const detail = Type.String({ maxLength: 160 });
export const createSchema = Type.Object(
  {
    ...requestFields,
    details: Type.Optional(
      Type.Union([
        Type.String({ maxLength: 300 }),
        Type.Object(
          {
            model: Type.Optional(detail),
            size: Type.Optional(detail),
            problem: Type.Optional(detail),
            photo_description: Type.Optional(detail),
            urgency: Type.Optional(detail),
            condition: Type.Optional(detail),
          },
          { additionalProperties: false },
        ),
      ]),
    ),
    vendor_ids: Type.Array(id, {
      minItems: 1,
      maxItems: 10,
      uniqueItems: true,
      description:
        "Matching shop IDs returned by search_nearby, without the vendor- prefix.",
    }),
  },
  { additionalProperties: false },
);

export type RequestRow = {
  id: string;
  kind: Kind;
  query: string;
  details_json: string;
  lat_rounded: number;
  lng_rounded: number;
  radius_km: number;
  max_budget_minor: number | null;
  status: "open" | "closed" | "expired";
  deadline_at: string;
  created_at: string;
};
export type Shop = {
  id: string;
  agent_id: string;
  name: string;
  lat: number;
  lng: number;
  verified: number;
  open_hours: string;
  trust_score: number;
};
export function candidates(
  db: DB,
  currency: string,
  r: RequestRow,
  now: string,
) {
  return matching(
    db,
    currency,
    {
      kind: r.kind,
      query: r.query,
      lat: r.lat_rounded,
      lng: r.lng_rounded,
      radius_km: r.radius_km,
      max_budget_minor: r.max_budget_minor,
    },
    now,
  ).sort(
    (a, b) =>
      (r.kind === "buyback" ? -1 : 1) * (a.price_minor - b.price_minor) ||
      (a.turnaround_hours ?? 0) - (b.turnaround_hours ?? 0) ||
      a.freshness_hours - b.freshness_hours,
  );
}
export function distance(r: RequestRow, v: Shop) {
  return km({ lat: r.lat_rounded, lng: r.lng_rounded }, v);
}
export function createRequest(
  db: DB,
  config: Config,
  buyer: string,
  p: Static<typeof createSchema>,
  now: string,
) {
  const { lat, lng } = rounded(p);
  const query = publicText(p.query, 160);
  const details = p.details ?? {};
  const safe =
    typeof details === "string"
      ? publicText(details, 300)
      : Object.fromEntries(
          Object.entries(details).map(([k, v]) => [k, publicText(v, 160)]),
        );
  const r: RequestRow = {
    // A decimal reference takes fewer tokens to copy across agent messages.
    // The prefix keeps it a string even in clients with limited integer precision.
    id: "q" + randomBytes(8).readBigUInt64BE(),
    kind: p.kind,
    query,
    details_json: JSON.stringify(safe),
    lat_rounded: lat,
    lng_rounded: lng,
    radius_km: p.radius_km ?? 3,
    max_budget_minor: p.max_budget === undefined ? null : minor(p.max_budget),
    status: "open",
    deadline_at: after(now, 60),
    created_at: now,
  };
  const found = candidates(db, config.currency, r, now);
  const shops = db.prepare("SELECT * FROM vendors WHERE id=?");
  const targets = p.vendor_ids.map((vendor_id) => {
    const v = shops.get(vendor_id) as Shop | undefined;
    const binding = v && config.roleMap[v.agent_id];
    if (
      !v ||
      binding?.role !== "vendor" ||
      binding.vendor_id !== vendor_id ||
      distance(r, v) > r.radius_km
    )
      throw new InputError("Choose shops returned by the nearby search.");
    // Service specialists may also issue an owner-approved custom quote.
    const custom =
      p.kind === "service" &&
      db
        .prepare(
          `SELECT 1 FROM listings
     WHERE vendor_id=? AND kind='service' AND currency=? AND status='active'`,
        )
        .get(vendor_id, config.currency);
    if (!found.some((item) => item.vendor_id === vendor_id) && !custom)
      throw new InputError("This shop has no eligible listing. Search again.");
    return v;
  });
  db.prepare(
    `INSERT INTO quote_requests
   (id,buyer_ref,kind,query,details_json,lat_rounded,lng_rounded,radius_km,max_budget_minor,status,deadline_at,created_at)
   VALUES (@id,@buyer,@kind,@query,@details_json,@lat_rounded,@lng_rounded,@radius_km,@max_budget_minor,@status,@deadline_at,@created_at)`,
  ).run({ ...r, buyer });
  const insert = db.prepare(
    "INSERT INTO quote_targets(request_id,vendor_id) VALUES (?,?)",
  );
  for (const v of targets) insert.run(r.id, v.id);
  return {
    request_id: r.id,
    deadline_at: r.deadline_at,
    agent_ids: targets.map((v) => v.agent_id),
    notification: quoteNotice(r.id),
    next_tool: "sessions_send",
    next_calls: targets.map((v) => quoteSend(r.id, v.agent_id)),
  };
}

export function openRequests(
  db: DB,
  vendor: string,
  currency: string,
  now: string,
) {
  const v = db.prepare("SELECT * FROM vendors WHERE id=?").get(vendor) as Shop;
  const rows = db
    .prepare(
      `SELECT r.id, r.kind,r.query,r.details_json,r.lat_rounded,r.lng_rounded,
   r.radius_km,r.max_budget_minor,r.status,r.deadline_at,r.created_at FROM quote_requests r
   JOIN quote_targets t ON t.request_id=r.id WHERE t.vendor_id=? AND t.responded_at IS NULL
   AND r.status='open' AND r.deadline_at>? AND (r.kind!='buyback' OR ?=1)
   ORDER BY r.deadline_at LIMIT 10`,
    )
    .all(vendor, now, v.verified) as RequestRow[];
  const mark = db.prepare(
    "UPDATE quote_targets SET notified_at=COALESCE(notified_at,?) WHERE request_id=? AND vendor_id=?",
  );
  return {
    requests: rows.map((r) => {
      mark.run(now, r.id, vendor);
      const listings = candidates(db, currency, r, now)
        .filter((l) => l.vendor_id === vendor)
        .slice(0, 3)
        .map(
          ({
            listing_id,
            title,
            price,
            available_qty,
            turnaround_hours,
            freshness_hours,
          }) => ({
            listing_id,
            title,
            price,
            currency,
            ...(available_qty != null ? { available_qty } : {}),
            ...(turnaround_hours != null ? { turnaround_hours } : {}),
            freshness_hours,
          }),
        );
      return {
        request_id: r.id,
        kind: r.kind,
        query: r.query,
        details: JSON.parse(r.details_json),
        seconds_remaining: Math.ceil(
          (Date.parse(r.deadline_at) - Date.parse(now)) / 1000,
        ),
        distance_km: Math.round(distance(r, v) * 10) / 10,
        listings,
      };
    }),
    pending_holds: pendingHolds(db, vendor, now),
  };
}

export function ownRequest(db: DB, buyer: string, id: string) {
  const r = db
    .prepare("SELECT * FROM quote_requests WHERE id=? AND buyer_ref=?")
    .get(id, buyer) as RequestRow | undefined;
  requireInput(r, "No such request in this buyer session.");
  return r;
}
