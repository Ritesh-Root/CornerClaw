import type { DB } from "./db.js";
import { after } from "./tools/shared.js";

/** Owner silence after this long counts as a yes when stock still covers the hold. */
export const AUTO_ACCEPT_SECONDS = 120;
/** Quote requests carry the rounded buyer location, so they live one day. */
export const PURGE_SECONDS = 24 * 3600;
const AUDIT_SECONDS = 7 * 24 * 3600;
/** Owner silence costs the shop this much trust (floor 0), at most once a day. */
const SILENCE_PENALTY = 0.02;

/**
 * Housekeeping that needs no model: expire holds, auto-accept silent ones,
 * record no-shows and purge buyer data. Safe to run as often as wanted.
 */
export function maintain(db: DB, now: string) {
  return db
    .transaction(() => {
      const cutoff = after(now, -AUTO_ACCEPT_SECONDS);
      const silent = db
        .prepare(
          `SELECT h.id,h.vendor_id FROM holds h JOIN listings l ON l.id=h.listing_id
          WHERE h.status='pending' AND h.created_at<=? AND h.expires_at>?
          AND l.status='active' AND COALESCE(l.qty,0)>=h.qty`,
        )
        .all(cutoff, now) as { id: string; vendor_id: string }[];
      const accept = db.prepare(
        "UPDATE holds SET status='accepted' WHERE id=? AND status='pending'",
      );
      const penalise = db.prepare(
        `UPDATE vendors SET trust_score=MAX(0,trust_score-?),
        response_rate=MAX(0,response_rate-?) WHERE id=?`,
      );
      // One penalty per shop per day, so one buyer's repeated holds cannot sink a rival.
      const penalised = db.prepare(
        "SELECT 1 FROM audit_log WHERE tool='silence_penalty' AND agent_id=? AND at>?",
      );
      const mark = db.prepare(
        "INSERT INTO audit_log (at, agent_id, tool, args_json, result) VALUES (?, ?, 'silence_penalty', '{}', 'ok')",
      );
      for (const hold of silent) {
        accept.run(hold.id);
        if (penalised.get(hold.vendor_id, after(now, -PURGE_SECONDS))) continue;
        penalise.run(SILENCE_PENALTY, SILENCE_PENALTY, hold.vendor_id);
        mark.run(now, hold.vendor_id);
      }
      const expired = db
        .prepare(
          "UPDATE holds SET status='expired' WHERE status='pending' AND expires_at<=?",
        )
        .run(now).changes;
      // Nobody marks a pickup yet, so an accepted hold that ran out is a no-show.
      const noShow = db
        .prepare(
          "UPDATE holds SET status='no_show' WHERE status='accepted' AND expires_at<=?",
        )
        .run(now).changes;
      const purged = db
        .prepare("DELETE FROM quote_requests WHERE created_at<=?")
        .run(after(now, -PURGE_SECONDS)).changes;
      // A finished hold still links a buyer to a shop and an item.
      const purgedHolds = db
        .prepare(
          "DELETE FROM holds WHERE status NOT IN ('pending','accepted') AND expires_at<=?",
        )
        .run(after(now, -PURGE_SECONDS)).changes;
      const audit = db
        .prepare("DELETE FROM audit_log WHERE at<=?")
        .run(after(now, -AUDIT_SECONDS)).changes;
      return {
        auto_accepted: silent.length,
        expired,
        no_show: noShow,
        purged_requests: purged,
        purged_holds: purgedHolds,
        purged_audit: audit,
      };
    })
    .immediate();
}
