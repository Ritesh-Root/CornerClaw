import { Type } from "typebox";
import { randomBytes } from "node:crypto";
import type { DB } from "../db.js";
import { InputError } from "../sanitize.js";

export const id = Type.String({
  minLength: 1,
  maxLength: 80,
  pattern: "^[A-Za-z0-9_-]+$",
});
export const empty = Type.Object({}, { additionalProperties: false });
export const newId = () => randomBytes(10).toString("hex");
export const after = (now: string, seconds: number) =>
  new Date(Date.parse(now) + 1000 * seconds).toISOString();
export const hoursSince = (at: string, now: string) =>
  Math.max(0, Math.floor((Date.parse(now) - Date.parse(at)) / 36000) / 100);
export const directions = (lat: number, lng: number) =>
  "https://www.google.com/maps/dir/?api=1&destination=" + lat + "," + lng;

// All callers use one stock calculation, including searches and fallback quotes.
export const availableSQL = `l.qty-COALESCE((SELECT SUM(h.qty) FROM holds h
  WHERE h.listing_id=l.id AND h.status IN ('pending','accepted') AND h.expires_at>@now),0)`;

export function reserved(db: DB, listing: string, now: string) {
  return db
    .prepare(
      `SELECT COALESCE(SUM(qty),0) FROM holds WHERE listing_id=?
    AND status IN ('pending','accepted') AND expires_at>?`,
    )
    .pluck()
    .get(listing, now) as number;
}

export function checkStock(
  db: DB,
  listing: string,
  qty: number,
  status: string,
  now: string,
) {
  const held = reserved(db, listing, now);
  if (held > qty || (held > 0 && status !== "active"))
    throw new InputError(
      "Resolve active holds before removing reserved stock.",
    );
}

const ist = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  hourCycle: "h23",
  hour: "2-digit",
  minute: "2-digit",
});
export const localTime = (at: string) => ist.format(new Date(at)) + " IST";
