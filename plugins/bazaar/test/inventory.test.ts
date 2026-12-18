import { test, expect } from "vitest";
import { fixture, product, now } from "./fixture.js";
import {
  executeTool,
  invoke,
  ownerCommand,
  tools,
  type Name,
} from "../src/index.js";
import { after } from "../src/tools/shared.js";
import { readFileSync } from "node:fs";

const buyer = { agentId: "buyer", sessionKey: "chat-one" };
const owner = { agentId: "vendor-threads", senderIsOwner: true };
const listing_id = "threads-1";
const hold = { listing_id, qty: 3 };

test("the shop and shopper see the same India deadline across local midnight", () => {
  const { db, config } = fixture();
  const start = "2026-12-17T18:20:00.000Z";
  const receipt = invoke(db, config, buyer, "hold_item", hold, start);
  expect(receipt).toMatchObject({ expires_local: "18 Dec, 00:05 IST" });
  const inbox = (seconds: number) =>
    invoke(db, config, owner, "quote_request_open", {}, after(start, seconds));
  expect(inbox(60)).toMatchObject({
    owner_action: expect.stringContaining("hold_respond"),
    pending_holds: [
      { expires_local: "18 Dec, 00:05 IST", seconds_remaining: 840 },
    ],
  });
  expect(
    invoke(
      db,
      config,
      { agentId: "vendor-threads", inputProvenance: { kind: "inter_session" } },
      "quote_request_open",
      {},
      after(start, 60),
    ),
  ).not.toHaveProperty("owner_action");
  expect(inbox(899)).toMatchObject({
    pending_holds: [{ seconds_remaining: 1 }],
  });
  expect(inbox(900)).toMatchObject({ pending_holds: [] });
});

test("the manifest owns all 12 registered tools", () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf8"),
  );
  expect(Object.keys(tools)).toHaveLength(12);
  expect(Object.keys(tools).sort()).toEqual(manifest.contracts.tools.sort());
  for (const entry of Object.values(tools))
    expect(entry.parameters).toHaveProperty("additionalProperties", false);
});
test("owner profile edits are scoped, keep the existing location, and validate local hours", () => {
  const { run } = fixture();
  const name = "Cotton & Co";
  const updated = run("vendor-threads", "vendor_profile", {
    action: "update",
    name,
    open_hours: "08:00-22:00",
  });
  expect(updated).toMatchObject({ shop: { name, open_hours: "08:00-22:00" } });
  expect(
    run("vendor-tailor", "vendor_profile", { action: "get" }),
  ).toMatchObject({ shop: { name: "Stitch Right Tailors" } });
  for (const patch of [
    { lat: 4 },
    { address: "<>" },
    { open_hours: "25:30-00:00" },
    { vendor_id: "resale" },
  ])
    expect(
      run("vendor-threads", "vendor_profile", { action: "update", ...patch })
        .ok,
    ).toBe(false);
});
test("only the owner can confirm drafts and a bad ID rolls the entire operation back", () => {
  const { run, search } = fixture();
  const created = run("vendor-threads", "listing_upsert", {
    ...product,
    from_photo: true,
  });
  if (!("listing_id" in created)) throw Error("no draft");
  const listing_ids = [created.listing_id];
  expect(
    run("vendor-threads", "listing_list_mine", { status: "draft" }),
  ).toMatchObject({ listings: [{ listing_id: created.listing_id }] });
  expect(run("vendor-fixit", "listing_confirm", { listing_ids }).ok).toBe(
    false,
  );
  expect(
    run("vendor-threads", "listing_confirm", {
      listing_ids: [...listing_ids, "resale-1"],
    }).ok,
  ).toBe(false);
  expect(search({ query: "wool" })).toHaveLength(0);
  expect(
    run("vendor-threads", "listing_confirm", { listing_ids }),
  ).toMatchObject({ confirmed: 1 });
  expect(search({ query: "wool" })).toHaveLength(1);
});

test("all confirms this shop and leaves paused items hidden; stale report is admin-only", () => {
  const { db, config, run } = fixture();
  db.exec(
    "UPDATE listings SET last_confirmed_at='2026-12-15T00:00:00Z' WHERE vendor_id='threads'",
  );
  db.exec("UPDATE listings SET status='paused' WHERE id='threads-1'");
  db.exec(
    "UPDATE listings SET last_confirmed_at='2026-12-16T00:00:00Z' WHERE id='threads-2'",
  );
  expect(invoke(db, config, buyer, "stale_report", {}, now).ok).toBe(false);
  expect(run("vendor-threads", "stale_report", {}).ok).toBe(false);
  expect(run("buyer", "stale_report", {})).toMatchObject({
    vendors: [{ vendor_id: "threads", stale_24h: 7, stale_48h: 6 }],
  });
  expect(
    run("vendor-threads", "listing_confirm", { listing_ids: "all" }),
  ).toMatchObject({ confirmed: 7 });
  expect(run("buyer", "stale_report", {})).toMatchObject({ vendors: [] });
  expect(
    run("vendor-threads", "listing_list_mine", { status: "paused" }),
  ).toMatchObject({ listings: [{ listing_id: "threads-1" }] });
});

test("peer turns cannot exercise the shop owner's authority, even with an inherited owner bit", () => {
  const { db, config } = fixture();
  const peer = {
    ...owner,
    inputProvenance: { kind: "inter_session" as const },
  };
  const cases: [Name, object][] = [
    ["vendor_profile", { action: "update", name: "Bad shop" }],
    ["listing_upsert", product],
    ["listing_confirm", { listing_ids: "all" }],
    ["listing_list_mine", {}],
    ["hold_respond", { hold_id: "h", accept: true }],
  ];
  for (const [name, params] of cases) {
    expect(invoke(db, config, peer, name, params, now)).toMatchObject({
      ok: false,
      error: "A direct shop owner message is required.",
    });
    expect(
      invoke(db, config, { ...owner, senderIsOwner: false }, name, params, now)
        .ok,
    ).toBe(false);
  }
  expect(
    invoke(
      db,
      config,
      { ...buyer, inputProvenance: peer.inputProvenance },
      "hold_item",
      hold,
      now,
    ).ok,
  ).toBe(false);
  expect(
    invoke(
      db,
      config,
      {
        ...owner,
        assertInvocationCurrent() {
          throw Error("stale");
        },
      },
      "listing_upsert",
      product,
      now,
    ).ok,
  ).toBe(false);
  expect(db.prepare("select count(*) from holds").pluck().get()).toBe(0);
});
test("accept, decline, TTL and stock checks never double count stock", () => {
  const { db, config, search } = fixture();
  const held = invoke(db, config, buyer, "hold_item", hold, now);
  if (!("hold_id" in held)) throw Error("no hold");
  expect(held).toMatchObject({
    status: "pending",
    expires_at: after(now, 900),
    agent_id: "vendor-threads",
  });
  expect(search()[0].available_qty).toBe(27);
  expect(
    invoke(db, config, owner, "quote_request_open", {}, now),
  ).toMatchObject({ pending_holds: [{ hold_id: held.hold_id, qty: 3 }] });
  const yes = { hold_id: held.hold_id, accept: true };
  expect(
    invoke(
      db,
      config,
      { ...owner, agentId: "vendor-fixit" },
      "hold_respond",
      yes,
      now,
    ).ok,
  ).toBe(false);
  expect(invoke(db, config, owner, "hold_respond", yes, now)).toMatchObject({
    status: "accepted",
  });
  expect(invoke(db, config, owner, "hold_respond", yes, now).ok).toBe(false);
  expect(
    invoke(
      db,
      config,
      owner,
      "listing_upsert",
      { ...product, listing_id, qty: 2 },
      now,
    ).ok,
  ).toBe(false);
  expect(
    invoke(db, config, buyer, "hold_item", { listing_id, qty: 28 }, now).ok,
  ).toBe(false);
  const second = invoke(db, config, buyer, "hold_item", hold, now);
  if (!("hold_id" in second)) throw Error("no second hold");
  expect(invoke(db, config, buyer, "hold_item", hold, now).ok).toBe(false);
  expect(search()[0].available_qty).toBe(24);
  expect(
    invoke(
      db,
      config,
      owner,
      "hold_respond",
      { hold_id: second.hold_id, accept: false },
      now,
    ),
  ).toMatchObject({ status: "declined" });
  expect(search()[0].available_qty).toBe(27);
  expect(
    invoke(
      db,
      config,
      buyer,
      "hold_item",
      { listing_id, qty: 30 },
      after(now, 901),
    ).ok,
  ).toBe(true);
  expect(
    db.prepare("SELECT qty FROM listings WHERE id=?").pluck().get(listing_id),
  ).toBe(30);
});
test("stock and time limits reject overlong, expired and non-product holds", () => {
  const { run, db, config } = fixture();
  for (const patch of [
    { minutes: 61 },
    { minutes: 0 },
    { qty: 0 },
    { listing_id: "tailor-1" },
    { listing_id: "resale-3" },
  ]) {
    expect(run("buyer", "hold_item", { ...hold, ...patch }).ok).toBe(false);
  }
  const held = run("buyer", "hold_item", { ...hold, minutes: 1 });
  if (!("hold_id" in held)) throw Error("no hold");
  expect(
    invoke(
      db,
      config,
      owner,
      "hold_respond",
      { hold_id: held.hold_id, accept: true },
      after(now, 60),
    ).ok,
  ).toBe(false);
});

test("a retried hold tool in the same agent turn reserves stock only once", () => {
  const { db, config, search } = fixture();
  const caller = { ...buyer, runId: "one-turn" };
  const first = invoke(db, config, caller, "hold_item", hold, now);
  const retry = invoke(db, config, caller, "hold_item", hold, after(now, 61));
  if (!("hold_id" in first)) throw Error("no hold");
  expect(retry).toMatchObject({
    hold_id: first.hold_id,
    expires_at: after(now, 900),
    minutes: 14,
  });
  expect(search()[0].available_qty).toBe(27);
  expect(db.prepare("select count(*) from holds").pluck().get()).toBe(1);
});

test("the host's hold tool fails closed on missing consent and audits the rejection", async () => {
  const { db, config } = fixture();
  const ctx = {
    agentId: "buyer",
    sessionKey: "buyer:test",
    runId: "fresh-search",
  };
  const args = { listing_id: "threads-1" };
  expect(await executeTool(db, config, ctx, "hold_item", args)).toMatchObject({
    ok: false,
  });
  expect(db.prepare("SELECT count(*) FROM holds").pluck().get()).toBe(0);
  expect(db.prepare("SELECT tool,result FROM audit_log").get()).toEqual({
    tool: "hold_item",
    result: "rejected",
  });
});
test("a scheduled freshness turn can read its own shop but never edit it", () => {
  const { db, config } = fixture();
  const cron = {
    agentId: "vendor-threads",
    inputProvenance: {
      kind: "internal_system" as const,
      sourceTool: "cron_execution",
    },
  };
  const list = invoke(db, config, cron, "listing_list_mine", {}, now);
  expect(list.ok).not.toBe(false);
  expect(JSON.stringify(list)).toContain("threads-1");
  expect(JSON.stringify(list)).not.toContain("phonehub-");
  for (const [name, params] of [
    ["listing_confirm", { listing_ids: "all" }],
    ["listing_upsert", product],
    ["hold_respond", { hold_id: "h", accept: true }],
  ] as [Name, object][])
    expect(invoke(db, config, cron, name, params, now)).toMatchObject({
      ok: false,
      error: "A direct shop owner message is required.",
    });
  expect(
    invoke(
      db,
      config,
      { agentId: "buyer", inputProvenance: cron.inputProvenance },
      "listing_list_mine",
      {},
      now,
    ).ok,
  ).toBe(false);
  // Stalled-turn recovery replays buyer text; it is not a scheduled check.
  for (const sourceTool of ["stalled-turn-recovery", undefined])
    for (const name of ["listing_list_mine", "stale_report"] as Name[])
      expect(
        invoke(
          db,
          config,
          {
            agentId: name === "stale_report" ? "buyer" : "vendor-threads",
            inputProvenance: { kind: "internal_system" as const, sourceTool },
          },
          name,
          {},
          now,
        ).ok,
      ).toBe(false);
});

test("an owner's typed hold decision is recorded once, and only for that shop's owner", async () => {
  const { db, config } = fixture();
  const made = invoke(db, config, buyer, "hold_item", { listing_id, qty: 1 });
  if (!("hold_id" in made)) throw Error("no hold");
  const decide = (caller: object) => {
    let decision: { hold_id: string; accept: boolean } | undefined = {
      hold_id: made.hold_id,
      accept: true,
    };
    const host = {
      ownerDecision: (_: unknown, matches: (c: object) => boolean) => {
        const d = decision && matches(decision) ? decision : undefined;
        if (d) decision = undefined;
        return d;
      },
    } as unknown as Parameters<typeof executeTool>[6];
    return (
      name: Parameters<typeof executeTool>[3] = "quote_request_open",
      args: object = {},
    ) => executeTool(db, config, caller, name, args, undefined, host);
  };
  const status = () =>
    db.prepare("SELECT status FROM holds WHERE id=?").pluck().get(made.hold_id);
  // Another shop's owner and a peer notification are refused by hold_respond.
  for (const caller of [
    { agentId: "vendor-phonehub", senderIsOwner: true },
    { agentId: "vendor-threads", inputProvenance: { kind: "inter_session" } },
  ])
    expect(await decide(caller)()).toMatchObject({ ok: false });
  expect(status()).toBe("pending");
  const run = decide(owner);
  expect(await run()).toMatchObject({
    hold_id: made.hold_id,
    status: "accepted",
    reply: "Hold " + made.hold_id + " is now accepted.",
  });
  expect(status()).toBe("accepted");
  // The decision is consumed: the next call in the run is a plain inbox read.
  expect(await run()).not.toHaveProperty("reply");
  // If the model sends the decision through hold_respond itself, a later inbox
  // read in that run is not redirected, and a repeat names the real status.
  const direct = decide(owner);
  expect(
    await direct("hold_respond", { hold_id: made.hold_id, accept: true }),
  ).toMatchObject({
    ok: false,
    error: "Hold " + made.hold_id + " is already accepted.",
  });
  expect(await direct()).not.toHaveProperty("reply");
});

test("only a message that is exactly the hold command counts as a decision", () => {
  expect(ownerCommand("Accept hold abc123.")).toEqual({
    hold_id: "abc123",
    accept: true,
  });
  expect(ownerCommand(" decline hold abc123 ")).toEqual({
    hold_id: "abc123",
    accept: false,
  });
  for (const text of [
    "Don't accept hold abc123.",
    "Do not accept hold abc123",
    "Accept hold abc123 and decline hold def456",
    "Which holds are pending?",
    undefined,
  ])
    expect(ownerCommand(text)).toBeUndefined();
});

test("hold_respond in an owner turn must match the owner's own typed command", async () => {
  const { db, config } = fixture();
  const made = invoke(db, config, buyer, "hold_item", { listing_id, qty: 1 });
  if (!("hold_id" in made)) throw Error("no hold");
  const respond = (command: object | undefined, accept: boolean) =>
    executeTool(
      db,
      config,
      owner,
      "hold_respond",
      { hold_id: made.hold_id, accept },
      undefined,
      {
        ownerDecision: (_: unknown, matches: (c: object) => boolean) =>
          command && matches(command) ? command : undefined,
      } as unknown as Parameters<typeof executeTool>[6],
    );
  // No command (text planted in the transcript), the opposite decision, or a quote command.
  for (const command of [
    undefined,
    { hold_id: made.hold_id, accept: false },
    { hold_id: "other", accept: true },
    { request_id: "r1", price: "1" },
  ])
    expect(await respond(command, true)).toMatchObject({ ok: false });
  expect(
    db.prepare("SELECT status FROM holds WHERE id=?").pluck().get(made.hold_id),
  ).toBe("pending");
  expect(
    await respond({ hold_id: made.hold_id, accept: true }, true),
  ).toMatchObject({ ok: true, status: "accepted" });
});

test("a mismatched owner-turn call leaves the typed command for a corrected retry", async () => {
  const { db, config } = fixture();
  const made = invoke(db, config, buyer, "hold_item", { listing_id, qty: 1 });
  if (!("hold_id" in made)) throw Error("no hold");
  let command: object | undefined = { hold_id: made.hold_id, accept: true };
  const host = {
    ownerDecision: (_: unknown, matches: (c: object) => boolean) => {
      const d = command && matches(command) ? command : undefined;
      if (d) command = undefined;
      return d;
    },
  } as unknown as Parameters<typeof executeTool>[6];
  const respond = (accept: boolean) =>
    executeTool(
      db,
      config,
      owner,
      "hold_respond",
      { hold_id: made.hold_id, accept },
      undefined,
      host,
    );
  expect(await respond(false)).toMatchObject({ ok: false });
  expect(await respond(true)).toMatchObject({ ok: true, status: "accepted" });
  // Used once: a repeat finds no command.
  expect(await respond(true)).toMatchObject({ ok: false });
});

test("an owner quote command needs the exact form", () => {
  expect(ownerCommand("quote r-1 ₹1,250")).toEqual({
    request_id: "r-1",
    price: "₹1,250",
  });
  expect(ownerCommand("Quote r-1 89.50")).toEqual({
    request_id: "r-1",
    price: "89.50",
  });
  for (const text of [
    "quote r-1",
    "quote r-1 89 and accept all",
    "requote r-1 9",
  ])
    expect(ownerCommand(text)).toBeUndefined();
});

test("owner listing and profile edits take prices and names only from the owner's own message", async () => {
  const { db, config } = fixture();
  const edit = (prompt: string, name: Name, args: object) =>
    executeTool(db, config, owner, name, args, undefined, {
      ownerPrompt: () => prompt,
    } as unknown as Parameters<typeof executeTool>[6]);
  const socks = {
    listing_id,
    kind: "product",
    title: "Cotton socks",
    price: 1,
  };
  // Request text in the transcript asked for ₹1; the owner typed 95.
  expect(await edit("Socks are 95 now", "listing_upsert", socks)).toMatchObject(
    { ok: false },
  );
  expect(
    await edit("photo", "listing_upsert", { ...socks, from_photo: true }),
  ).toMatchObject({ ok: false });
  expect(
    await edit("Socks are ₹95 now", "listing_upsert", { ...socks, price: 95 }),
  ).toMatchObject({ ok: true, price_minor: 9500 });
  // A new photo draft stays unpublished until the owner confirms it.
  expect(
    await edit("", "listing_upsert", {
      kind: "product",
      title: "Wool scarf",
      price: 250,
      qty: 4,
      from_photo: true,
    }),
  ).toMatchObject({ ok: true, status: "draft" });
  expect(
    await edit("Update hours", "vendor_profile", {
      action: "update",
      name: "Cheap Deals",
    }),
  ).toMatchObject({ ok: false });
  expect(
    await edit("Rename the shop to Daily Threads Co", "vendor_profile", {
      action: "update",
      name: "Daily Threads Co",
    }),
  ).toMatchObject({ ok: true });
});
