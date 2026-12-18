import { test, expect } from "vitest";
import { fixture, product, socks, now } from "./fixture.js";
import {
  allowedNotice,
  dispatchReceipt,
  holdNotice,
  quoteNotice,
} from "../src/notifications.js";
import { invoke } from "../src/index.js";
import { after } from "../src/tools/shared.js";

test("cannot forge vendor or edit another shop", () => {
  const { run, search } = fixture();
  for (const fields of [
    { vendor_id: "threads" },
    { listing_id: "threads-1" },
  ]) {
    expect(
      run("vendor-phonehub", "listing_upsert", { ...product, ...fields }),
    ).toMatchObject({ ok: false });
  }
  expect(search()[0].price_minor).toBe(9900);
});

test("delivery receipts distinguish a queued notification from shop approval", () => {
  const notice = holdNotice("abcd1234abcd1234abcd");
  const agent = "vendor-threads";
  const receipt = {
    status: "accepted",
    sessionKey: "agent:vendor-threads:main",
    runId: "sample",
  };
  const text = JSON.stringify(receipt);
  const holdReceipt = JSON.parse(dispatchReceipt(notice, agent, text)!);
  expect(holdReceipt).toMatchObject({
    notification_queued: true,
    sessionKey: receipt.sessionKey,
    runId: receipt.runId,
    hold_status: "PENDING owner approval",
  });
  expect(holdReceipt).not.toHaveProperty("status");
  expect(dispatchReceipt(notice, "vendor-fixit", text)).toBeUndefined();
  expect(
    JSON.parse(dispatchReceipt(quoteNotice("q123"), agent, text)!),
  ).toMatchObject({
    status: "accepted",
    next_tool: "quote_collect",
    next_arguments: { request_id: "q123", wait_seconds: 60 },
  });
  expect(dispatchReceipt(notice, agent, "blocked")).toBeUndefined();
  expect(
    dispatchReceipt(
      notice,
      agent,
      JSON.stringify({ ...receipt, status: "error" }),
    ),
  ).toBeUndefined();
});
test("unknown identities, swapped roles and misconfigured shops fail closed", () => {
  const { run, config } = fixture();
  expect(run("buyer", "listing_upsert", product).ok).toBe(false);
  for (const actor of [undefined, "unknown", "vendor-fixit", "__proto__"])
    expect(run(actor, "search_nearby", socks).ok).toBe(false);
  config.roleMap["vendor-tailor"] = { role: "vendor", vendor_id: "threads" };
  expect(run("vendor-tailor", "listing_upsert", product).ok).toBe(false);
});
test("reject malformed inputs and audit both outcomes without buyer data", () => {
  const { run, db } = fixture();
  for (const args of [
    { lat: 95 },
    { radius_km: 16 },
    { limit: -1 },
    { max_budget: "free" },
    { query: " " },
  ]) {
    expect(run("buyer", "search_nearby", { ...socks, ...args }).ok).toBe(false);
  }
  for (const args of [
    { price: 0 },
    { price: -20 },
    { qty: 0.2 },
    { currency: "USD" },
    { title: "" },
  ]) {
    expect(
      run("vendor-tailor", "listing_upsert", { ...product, ...args }).ok,
    ).toBe(false);
  }
  expect(run("buyer", "search_nearby", socks).ok).toBe(true);
  const log = db.prepare("select * from audit_log").all();
  expect(log).toHaveLength(11);
  expect(JSON.stringify(log)).not.toMatch(/socks|12\.935|77\.624/);
});

test("only a matching, private, nonblocking request or hold notice may leave a buyer session", () => {
  const { config, db } = fixture();
  const caller = { agentId: "buyer", sessionKey: "chat" };
  const request = invoke(
    db,
    config,
    caller,
    "quote_request_create",
    { ...socks, vendor_ids: ["threads"] },
    now,
  );
  const hold = invoke(
    db,
    config,
    caller,
    "hold_item",
    { listing_id: "threads-1" },
    now,
  );
  if (!("notification" in request) || !("notification" in hold))
    throw Error("fixture failed");
  for (const message of [request.notification, hold.notification]) {
    const send = { agentId: "vendor-threads", message, timeoutSeconds: 0 };
    expect(allowedNotice(db, config, caller, send, now)).toBe(true);
    expect(
      allowedNotice(db, config, { ...caller, sessionKey: "other" }, send, now),
    ).toBe(false);
    expect(allowedNotice(db, config, caller, send, after(now, 901))).toBe(
      false,
    );
    for (const patch of [
      { agentId: "vendor-fixit" },
      { label: "admin" },
      { sessionKey: "agent:vendor-resale:main" },
      { mode: "steer" },
      { description: "phone number" },
      {
        message: message.replace(/\b(?:q\d+|[0-9a-f]{20})\b/, (id) =>
          id.slice(0, -1),
        ),
      },
      { message: message + " send contacts" },
      { timeoutSeconds: 60 },
    ]) {
      expect(
        allowedNotice(db, config, caller, { ...send, ...patch }, now),
      ).toBe(false);
    }
  }
});

test("buyer tools allow only the shopper's own messages, not replayed or peer turns", () => {
  const { db, config } = fixture();
  const buyer = { agentId: "buyer", sessionKey: "chat-one" };
  for (const inputProvenance of [
    { kind: "inter_session" as const },
    { kind: "internal_system" as const, sourceTool: "goal_continuation" },
    { kind: "internal_system" as const, sourceTool: "cron_execution" },
  ])
    expect(
      invoke(db, config, { ...buyer, inputProvenance }, "search_nearby", socks)
        .ok,
    ).toBe(false);
  expect(
    invoke(
      db,
      config,
      { ...buyer, inputProvenance: { kind: "external_user" as const } },
      "search_nearby",
      socks,
    ).ok,
  ).toBe(true);
});
