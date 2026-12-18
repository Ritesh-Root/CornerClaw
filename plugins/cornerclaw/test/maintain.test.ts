import { test, expect } from "vitest";
import { fixture, now } from "./fixture.js";
import { invoke } from "../src/index.js";
import { maintain } from "../src/maintain.js";
import { after } from "../src/tools/shared.js";
import { center } from "../../../scripts/fixtures.js";

const buyer = { agentId: "buyer", sessionKey: "chat-one" };
const owner = { agentId: "vendor-threads", senderIsOwner: true };
const holdOf = (db: ReturnType<typeof fixture>["db"], id: string) =>
  db.prepare("SELECT status FROM holds WHERE id=?").pluck().get(id);
const trust = (db: ReturnType<typeof fixture>["db"]) =>
  db
    .prepare("SELECT trust_score FROM vendors WHERE id='threads'")
    .pluck()
    .get() as number;

function held(f: ReturnType<typeof fixture>, at = now) {
  const r = invoke(
    f.db,
    f.config,
    buyer,
    "hold_item",
    { listing_id: "threads-1", qty: 2 },
    at,
  );
  if (!("hold_id" in r)) throw Error(JSON.stringify(r));
  return r.hold_id;
}

test("a silent owner auto-accepts after two minutes and loses a little trust", () => {
  const f = fixture();
  const id = held(f);
  const before = trust(f.db);
  expect(maintain(f.db, after(now, 119)).auto_accepted).toBe(0);
  expect(holdOf(f.db, id)).toBe("pending");
  expect(maintain(f.db, after(now, 120))).toMatchObject({ auto_accepted: 1 });
  expect(holdOf(f.db, id)).toBe("accepted");
  expect(trust(f.db)).toBeCloseTo(before - 0.02);
  // Idempotent: a second tick changes nothing.
  expect(maintain(f.db, after(now, 121)).auto_accepted).toBe(0);
});

test("no auto-accept for declined holds or when stock no longer covers the hold", () => {
  const f = fixture();
  const declined = held(f);
  expect(
    invoke(
      f.db,
      f.config,
      owner,
      "hold_respond",
      { hold_id: declined, accept: false },
      now,
    ),
  ).toMatchObject({ status: "declined" });
  const short = held(f, after(now, 1));
  f.db.prepare("UPDATE listings SET qty=1 WHERE id='threads-1'").run();
  expect(maintain(f.db, after(now, 300)).auto_accepted).toBe(0);
  expect(holdOf(f.db, declined)).toBe("declined");
  expect(holdOf(f.db, short)).toBe("pending");
  // It still expires on time and frees the stock.
  expect(maintain(f.db, after(now, 901))).toMatchObject({ expired: 1 });
  expect(holdOf(f.db, short)).toBe("expired");
});

test("accepted holds past expiry become no-shows", () => {
  const f = fixture();
  const id = held(f);
  invoke(
    f.db,
    f.config,
    owner,
    "hold_respond",
    { hold_id: id, accept: true },
    now,
  );
  expect(maintain(f.db, after(now, 899)).no_show).toBe(0);
  expect(maintain(f.db, after(now, 900))).toMatchObject({ no_show: 1 });
  expect(holdOf(f.db, id)).toBe("no_show");
});

test("quote requests and buyer locations are purged after 24 hours", () => {
  const f = fixture();
  const created = invoke(
    f.db,
    f.config,
    buyer,
    "quote_request_create",
    {
      kind: "service",
      query: "iPhone 12 screen",
      ...center,
      vendor_ids: ["fixit"],
    },
    now,
  );
  expect(created.ok).not.toBe(false);
  const count = () =>
    f.db.prepare("SELECT COUNT(*) FROM quote_requests").pluck().get();
  expect(maintain(f.db, after(now, 24 * 3600 - 1)).purged_requests).toBe(0);
  expect(count()).toBe(1);
  expect(maintain(f.db, after(now, 24 * 3600)).purged_requests).toBe(1);
  expect(count()).toBe(0);
  expect(f.db.prepare("SELECT COUNT(*) FROM quote_targets").pluck().get()).toBe(
    0,
  );
});

test("scores stop at zero and audit rows are kept for seven days", () => {
  const f = fixture();
  f.db
    .prepare(
      "UPDATE vendors SET trust_score=0.01, response_rate=0 WHERE id='threads'",
    )
    .run();
  held(f);
  maintain(f.db, after(now, 120));
  expect(
    f.db
      .prepare(
        "SELECT trust_score, response_rate FROM vendors WHERE id='threads'",
      )
      .get(),
  ).toEqual({ trust_score: 0, response_rate: 0 });
  f.db.prepare("DELETE FROM audit_log").run();
  const audit = f.db.prepare("INSERT INTO audit_log (at) VALUES (?)");
  audit.run(now);
  audit.run(after(now, 1));
  const week = 7 * 24 * 3600;
  expect(maintain(f.db, after(now, week)).purged_audit).toBe(1);
  expect(f.db.prepare("SELECT COUNT(*) FROM audit_log").pluck().get()).toBe(1);
});

test("one buyer's repeated silent holds cost a shop at most one penalty a day", () => {
  const f = fixture();
  const before = trust(f.db);
  for (let i = 0; i < 5; i++) {
    const at = after(now, i * 1000);
    held(f, at);
    maintain(f.db, after(at, 120));
    maintain(f.db, after(at, 901));
  }
  expect(trust(f.db)).toBeCloseTo(before - 0.02);
  held(f, after(now, 24 * 3600 + 1));
  maintain(f.db, after(now, 24 * 3600 + 121));
  expect(trust(f.db)).toBeCloseTo(before - 0.04);
});

test("finished holds are purged a day after they expire; live holds stay", () => {
  const f = fixture();
  const done = held(f);
  invoke(
    f.db,
    f.config,
    owner,
    "hold_respond",
    { hold_id: done, accept: false },
    now,
  );
  const open = held(f, after(now, 3600 * 30));
  const expiry = f.db
    .prepare("SELECT expires_at FROM holds WHERE id=?")
    .pluck()
    .get(done) as string;
  expect(maintain(f.db, after(expiry, 24 * 3600 - 1)).purged_holds).toBe(0);
  expect(maintain(f.db, after(expiry, 24 * 3600))).toMatchObject({
    purged_holds: 1,
  });
  expect(holdOf(f.db, done)).toBeUndefined();
  expect(holdOf(f.db, open)).toBe("pending");
});
