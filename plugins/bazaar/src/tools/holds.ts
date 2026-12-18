import { createHash } from "node:crypto";
import { holdNotice } from "../notifications.js";
import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import { displayLabel, InputError, requireInput } from "../sanitize.js";
import {
  localTime,
  after,
  availableSQL,
  directions,
  id,
  newId,
} from "./shared.js";

export const holdSchema = Type.Object(
  {
    listing_id: id,
    qty: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000000 })),
    minutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 60 })),
  },
  { additionalProperties: false },
);
export function holdItem(
  db: DB,
  buyer: string,
  p: Static<typeof holdSchema>,
  now: string,
  runId?: string,
) {
  // A model revision can repeat a tool call in the same turn. Coalesce the
  // reservation without extending its deadline or consuming a second unit.
  const id = runId
    ? createHash("sha256")
        .update(JSON.stringify([buyer, runId, p.listing_id]))
        .digest("hex")
        .slice(0, 20)
    : newId();
  const existing = db
    .prepare(
      "SELECT qty,expires_at,status FROM holds WHERE id=? AND buyer_ref=?",
    )
    .get(id, buyer) as
    { qty: number; expires_at: string; status: string } | undefined;
  if (
    existing &&
    (existing.status !== "pending" ||
      existing.expires_at <= now ||
      existing.qty !== (p.qty ?? 1))
  )
    throw new InputError("Check your existing hold before making a new one.");
  const count = db
    .prepare(
      `SELECT COUNT(*) FROM holds WHERE buyer_ref=? AND status IN ('pending','accepted')
    AND expires_at>?`,
    )
    .pluck()
    .get(buyer, now) as number;
  if (!existing && count >= 2)
    throw new InputError("You already have two active holds.");
  const item = db
    .prepare(
      `SELECT l.title,l.vendor_id,v.agent_id,v.name,v.lat,v.lng,
    ${availableSQL} stock FROM listings l JOIN vendors v ON l.vendor_id=v.id
    WHERE l.id=@listing AND l.kind='product' AND l.status='active'`,
    )
    .get({ now, listing: p.listing_id }) as
    | {
        title: string;
        vendor_id: string;
        agent_id: string;
        name: string;
        lat: number;
        lng: number;
        stock: number | null;
      }
    | undefined;
  const qty = p.qty ?? 1;
  requireInput(item, "Select an active product for a hold.");
  if (!existing && (item.stock ?? 0) < qty)
    throw new InputError("There is not enough stock for this hold.");
  const expires = existing?.expires_at ?? after(now, (p.minutes ?? 15) * 60);
  const minutes = Math.ceil((Date.parse(expires) - Date.parse(now)) / 60000);
  if (!existing)
    db.prepare(
      `INSERT INTO holds(id,listing_id,vendor_id,buyer_ref,qty,status,expires_at,created_at)
    VALUES (?,?,?,?,?,'pending',?,?)`,
    ).run(id, p.listing_id, item.vendor_id, buyer, qty, expires, now);
  return {
    next_tool: "sessions_send",
    next_arguments: {
      agentId: item.agent_id,
      message: holdNotice(id),
      timeoutSeconds: 0,
    },
    reply:
      "Pending owner approval at " +
      displayLabel(item.name) +
      " for " +
      qty +
      " × " +
      displayLabel(item.title, "item") +
      ". Expires in " +
      minutes +
      " minutes (" +
      localTime(expires) +
      ").\n" +
      directions(item.lat, item.lng),
    hold_id: id,
    shop: item.name,
    title: item.title,
    qty,
    status: "pending" as const,
    expires_at: expires,
    expires_local: localTime(expires),
    minutes,
    directions_url: directions(item.lat, item.lng),
    agent_id: item.agent_id,
    notification: holdNotice(id),
  };
}

export const respondSchema = Type.Object(
  { hold_id: id, accept: Type.Boolean() },
  { additionalProperties: false },
);
export function respond(
  db: DB,
  vendor: string,
  p: Static<typeof respondSchema>,
  now: string,
) {
  const status: "accepted" | "declined" = p.accept ? "accepted" : "declined";
  const result = db
    .prepare(
      `UPDATE holds SET status=? WHERE id=? AND vendor_id=? AND status='pending' AND expires_at>?`,
    )
    .run(status, p.hold_id, vendor, now);
  if (!result.changes) {
    const held = db
      .prepare<[string, string], { status: string }>(
        "SELECT status FROM holds WHERE id=? AND vendor_id=?",
      )
      .get(p.hold_id, vendor);
    throw new InputError(
      held && held.status !== "pending"
        ? `Hold ${p.hold_id} is already ${held.status}.`
        : "This shop has no such pending hold or the hold expired.",
    );
  }
  return { hold_id: p.hold_id, status } as const;
}

export function pendingHolds(db: DB, vendor: string, now: string) {
  const rows = db
    .prepare<
      [string, string],
      { hold_id: string; title: string; qty: number; expires_at: string }
    >(
      `SELECT h.id hold_id,l.title,h.qty,h.expires_at FROM holds h JOIN listings l ON h.listing_id=l.id
    WHERE h.vendor_id=? AND h.status='pending' AND h.expires_at>? ORDER BY h.expires_at LIMIT 20`,
    )
    .all(vendor, now);
  // Use the same local clock as the shopper's receipt. The registry filters
  // expired holds in UTC, so the agent never has to compare time zones.
  return rows.map(({ expires_at, ...hold }) => ({
    ...hold,
    expires_local: localTime(expires_at),
    seconds_remaining: Math.ceil(
      (Date.parse(expires_at) - Date.parse(now)) / 1000,
    ),
  }));
}
