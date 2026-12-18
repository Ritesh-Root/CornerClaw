import { test, expect } from "vitest";
import { checkHold, HoldSelections, selectedHold } from "../src/hold-policy.js";
const result = (toolName: string, details: object) => ({
  role: "toolResult",
  toolName,
  content: [{ type: "text", text: JSON.stringify(details) }],
});
const url = "https://www.google.com/maps/dir/?api=1&destination=12.932,77.626";
const hold = result("hold_item", {
  ok: true,
  status: "pending",
  directions_url: url,
  agent_id: "vendor-threads",
});
const sent = result("sessions_send", {
  notification_queued: true,
  sessionKey: "agent:vendor-threads:main",
});
const pending = "Pending owner approval. " + url;
test("require a notification after reservation and avoid duplicate holds", () => {
  const revision = checkHold([sent, hold], pending);
  expect(revision?.action).toBe("revise");
  expect(revision?.retry.instruction).toContain("sessions_send");
  expect(revision?.retry.instruction).toContain(
    "identical hold_item arguments",
  );
  expect(revision?.retry.maxAttempts).toBe(1);
});
test("a delivered notice needs honest pending status and directions", () => {
  for (const answer of [
    "Hold confirmed. " + url,
    "Reservation accepted.",
    "Pending",
  ]) {
    expect(checkHold([hold, sent], answer)?.retry.instruction).toContain(
      "Do not send again",
    );
  }
  expect(checkHold([hold, sent], pending)).toBeUndefined();
});
test("the final receipt read cannot trigger a second notification", () => {
  const receipt = result("hold_item", {
    ok: true,
    status: "pending",
    complete: true,
  });
  expect(checkHold([hold, sent, receipt], pending)).toBeUndefined();
});
test("ignore previous turns, non-tool messages and failed holds", () => {
  const text = JSON.stringify(hold);
  expect(
    checkHold([hold, { role: "user", content: text }], "Hello"),
  ).toBeUndefined();
  expect(
    checkHold([result("hold_item", { ok: false })], undefined),
  ).toBeUndefined();
  expect(checkHold(undefined, "Hello")).toBeUndefined();
});

const products = result("quote_collect", {
  ok: true,
  kind: "product",
  complete: true,
  top: [
    { listing_id: "threads-1", quoted_note: "hold 2" },
    { listing_id: "phonehub-5" },
  ],
});
const ctx = {
  agentId: "buyer",
  sessionKey: "agent:buyer:demo",
  runId: "turn-1",
};
test("receipt arguments are released only for the matching shop, message, session and turn", () => {
  const gate = new HoldSelections();
  const data = {
    agent_id: "vendor-threads",
    notification: "Opaque hold notice",
  };
  const read = (turn = ctx) =>
    gate.selectionFor(turn, data.agent_id, data.notification);
  gate.remember(ctx, data);
  expect(read()).toBeUndefined();
  gate.begin(ctx, "Hold 1", [products]);
  gate.remember(ctx, data);
  expect(read()).toEqual({ listing_id: "threads-1", qty: 1, minutes: 15 });
  expect(read({ ...ctx, agentId: "vendor-threads" })).toBeUndefined();
  expect(read({ ...ctx, sessionKey: "another chat" })).toBeUndefined();
  expect(read({ ...ctx, runId: "another run" })).toBeUndefined();
  expect(
    gate.receiptFor({ ...ctx, inputProvenance: { kind: "inter_session" } }),
  ).toBeUndefined();
  expect(
    gate.selectionFor(ctx, "vendor-resale", data.notification),
  ).toBeUndefined();
  expect(gate.selectionFor(ctx, data.agent_id, "another hold")).toBeUndefined();
  gate.end(ctx);
  expect(read()).toBeUndefined();
});
test("walking, directions, quoted requests and negations are never shopper consent", () => {
  for (const prompt of [
    "Socks fast I will walk",
    "What does hold 1 mean?",
    "map 1",
    "1",
    "1 directions",
    "1, send directions",
    "2 and show me the map",
    "1 x 5",
    "Do not hold 1",
    "hold 1?",
    "hold 1 and 2",
    "Hold 1. Actually cancel.",
    "Hold 3",
    "1 or 2",
    '"hold 1"',
    "",
  ]) {
    expect(selectedHold(prompt, [products])).toBeUndefined();
  }
  expect(selectedHold("Hold 1. Please send directions.", [products])).toEqual({
    listing_id: "threads-1",
    qty: 1,
    minutes: 15,
  });
  expect(selectedHold("please reserve option 2", [products])).toMatchObject({
    listing_id: "phonehub-5",
  });
  expect(selectedHold("hold 1 x 2 for 30 minutes", [products])).toMatchObject({
    qty: 2,
    minutes: 30,
  });
});
test("a selection is bound to the latest complete product results, session, run, quantity and duration", () => {
  const gate = new HoldSelections();
  const args = { listing_id: "threads-1" };
  gate.begin(ctx, "Hold 1", [products]);
  expect(gate.permits(ctx, args)).toBe(true);
  for (const patch of [
    { qty: 5 },
    { minutes: 60 },
    { listing_id: "phonehub-5" },
  ])
    expect(gate.permits(ctx, { ...args, ...patch })).toBe(false);
  for (const patch of [
    { runId: "other" },
    { sessionKey: "other" },
    { agentId: "vendor-threads" },
    { inputProvenance: { kind: "inter_session" as const } },
  ])
    expect(gate.permits({ ...ctx, ...patch }, args)).toBe(false);
  gate.end(ctx);
  expect(gate.permits(ctx, args)).toBe(false);
  for (const latest of [
    result("quote_collect", {
      ok: true,
      kind: "service",
      complete: true,
      top: [args],
    }),
    result("quote_collect", {
      ok: true,
      kind: "product",
      complete: false,
      top: [args],
    }),
    result("quote_collect", { ok: false }),
    result("search_nearby", { ok: true }),
    hold,
  ])
    expect(selectedHold("hold 1", [products, latest])).toBeUndefined();
  gate.begin({ ...ctx, inputProvenance: { kind: "inter_session" } }, "hold 1", [
    products,
  ]);
  expect(gate.permits(ctx, args)).toBe(false);
});
