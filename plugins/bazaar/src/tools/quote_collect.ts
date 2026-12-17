import { setTimeout as pause } from "node:timers/promises";
import { Type, type Static } from "typebox";
import type { DB } from "../db.js";
import type { Config } from "../identity.js";
import { rank, type Candidate } from "../ranking.js";
import { InputError, displayLabel } from "../sanitize.js";
import {
  localTime,
  after,
  availableSQL,
  directions,
  hoursSince,
  id,
  newId,
} from "./shared.js";
import {
  candidates,
  distance,
  ownRequest,
  type RequestRow,
  type Shop,
} from "./quote_requests.js";

export const collectSchema = Type.Object(
  {
    request_id: id,
    wait_seconds: Type.Optional(Type.Integer({ minimum: 0, maximum: 60 })),
  },
  { additionalProperties: false },
);
type Params = Static<typeof collectSchema>;

function outstanding(db: DB, id: string) {
  return db
    .prepare(
      "SELECT vendor_id FROM quote_targets WHERE request_id=? AND responded_at IS NULL",
    )
    .pluck()
    .all(id) as string[];
}

// Never keep a transaction open across an await. Vendor agents write via other connections.
export async function waitForReplies(
  db: DB,
  buyer: string,
  p: Params,
  signal?: AbortSignal,
) {
  const r = ownRequest(db, buyer, p.request_id);
  const budget = (p.wait_seconds ?? 60) * 1000;
  const end = Math.min(Date.parse(r.deadline_at), Date.now() + budget);
  // The registry compares wall-clock timestamps. Also cap time spent waiting if
  // the system clock moves backward during a request.
  const limit = performance.now() + budget;
  while (
    r.status === "open" &&
    Date.now() < end &&
    performance.now() < limit &&
    outstanding(db, r.id).length > 0
  ) {
    await pause(Math.min(200, Math.max(1, end - Date.now())), undefined, {
      signal,
    });
  }
}

function fallback(
  db: DB,
  currency: string,
  r: RequestRow,
  silent: string[],
  now: string,
) {
  const available = candidates(db, currency, r, now);
  const add =
    db.prepare(`INSERT INTO quotes(id,request_id,vendor_id,listing_id,price_minor,currency,available_qty,
    turnaround_hours,valid_until,source,created_at) VALUES(?,?,?,?,?,?,?,?,?,'listing_fallback',?)
    ON CONFLICT(request_id,vendor_id) DO NOTHING`);
  for (const vendor of silent) {
    const item = available.find((l) => l.vendor_id === vendor);
    if (item)
      add.run(
        newId(),
        r.id,
        vendor,
        item.listing_id,
        item.price_minor,
        currency,
        item.available_qty,
        item.turnaround_hours,
        after(now, 3600),
        now,
      );
  }
}

type Quote = Shop & {
  vendor_id: string;
  listing_id: string | null;
  title: string | null;
  price_minor: number;
  currency: string;
  source: Candidate["source"];
  valid_until: string;
  available_qty: number | null;
  current_qty: number | null;
  turnaround_hours: number | null;
  last_confirmed_at: string | null;
  note: string | null;
  created_at: string;
};

function offers(db: DB, r: RequestRow, now: string) {
  const rows = db
    .prepare(
      `SELECT q.*,v.name,v.open_hours,v.lat,v.lng,v.trust_score,v.agent_id,
    l.title,l.last_confirmed_at,${availableSQL} current_qty FROM quotes q
    JOIN vendors v ON v.id=q.vendor_id LEFT JOIN listings l ON l.id=q.listing_id
    WHERE q.request_id=@request AND (@kind!='buyback' OR v.verified=1)
    AND (q.listing_id IS NULL OR (l.status='active' AND l.kind=@kind))
    AND (q.source!='listing_fallback' OR q.price_minor=l.price_minor)`,
    )
    .all({ now, kind: r.kind, request: r.id }) as Quote[];
  return rows.map((q) => {
    const qty =
      q.current_qty === null
        ? q.available_qty
        : Math.min(q.current_qty, q.available_qty ?? q.current_qty);
    const age =
      q.source === "listing_fallback" ? q.last_confirmed_at : q.created_at;
    return {
      vendor_id: q.vendor_id,
      shop: displayLabel(q.name),
      listing_id: q.listing_id,
      title: q.title ?? r.query,
      price: q.price_minor / 100,
      price_minor: q.price_minor,
      currency: q.currency,
      distance_km: Math.round(distance(r, q) * 100) / 100,
      source: q.source,
      available_qty: qty,
      turnaround_hours: q.turnaround_hours,
      freshness_hours: hoursSince(age ?? q.created_at, now),
      open_hours: q.open_hours,
      trust_score: q.trust_score,
      valid_until: q.valid_until,
      directions_url: directions(q.lat, q.lng),
      ...(q.note ? { quoted_note: JSON.stringify(q.note) } : {}),
    };
  });
}
export function collect(
  db: DB,
  config: Config,
  buyer: string,
  p: Params,
  now: string,
) {
  const r = ownRequest(db, buyer, p.request_id);
  if (r.status === "expired")
    throw new InputError("This quote request expired. Please search again.");
  const silent = outstanding(db, r.id);
  const done = r.status === "closed" || !silent.length || r.deadline_at <= now;
  if (r.status === "open") {
    // A short poll may preview listing prices. Submissions supersede them until the deadline.
    db.prepare(
      "DELETE FROM quotes WHERE request_id=? AND source='listing_fallback'",
    ).run(r.id);
    if (silent.length) fallback(db, config.currency, r, silent, now);
    if (done)
      db.prepare("UPDATE quote_requests SET status='closed' WHERE id=?").run(
        r.id,
      );
  }
  const results = rank(
    r.kind,
    offers(db, r, now),
    new Date(now),
    r.max_budget_minor ?? undefined,
    config.ranking,
  );
  const top = results.top.map(
    ({ valid_until, trust_score, open_hours, score, ...item }) => ({
      ...item,
      valid_until_local: localTime(valid_until),
    }),
  );
  const reply = top.map((item, i) => {
    const money = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: item.currency,
      minimumFractionDigits: 0,
    }).format(item.price);
    const turnaround =
      item.turnaround_hours == null
        ? ""
        : " · ready in " + item.turnaround_hours + " h";
    const status =
      item.source === "listing_fallback"
        ? "⚠️ listed price, unconfirmed"
        : "✅ " + item.label;
    return (
      i +
      1 +
      ". " +
      item.shop +
      " — " +
      money +
      " · " +
      item.distance_km +
      " km" +
      turnaround +
      " · " +
      status
    );
  });
  if (results.more) reply.push("+" + results.more + " more offers");
  if (!top.length)
    reply.push(
      results.closed.length
        ? "No matching shops are open now."
        : "No valid offers are available.",
    );
  if (results.closed.length)
    reply.push(
      "Closed now",
      ...results.closed.map(
        (item) =>
          item.shop + " · " + item.distance_km + " km · " + item.label + " IST",
      ),
    );
  if (top.length)
    reply.push(
      r.kind === "product"
        ? 'Reply "hold 1" for a 15-minute hold or "map 1" for directions.'
        : 'Reply "map 1" for directions.',
    );
  return {
    reply: reply.join("\n"),
    request_id: r.id,
    kind: r.kind,
    complete: done,
    unanswered: silent.length,
    top,
    more: results.more,
    closed: results.closed.map(({ shop, label, distance_km }) => ({
      shop,
      label,
      distance_km,
    })),
  };
}
