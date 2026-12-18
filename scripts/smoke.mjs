// Exercise the emitted tool factories with synthetic OpenClaw contexts and an isolated DB.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../plugins/cornerclaw/dist/index.js";
import { openDb } from "../plugins/cornerclaw/dist/db.js";
import { seed, center } from "./fixtures.ts";
import { rank } from "../plugins/cornerclaw/dist/ranking.js";

const temp = mkdtempSync(join(tmpdir(), "cornerclaw-"));
const config = JSON.parse(
  readFileSync("config/openclaw.config.example.json", "utf8"),
).plugins.entries.cornerclaw.config;
config.dbPath = join(temp, "smoke.db");
try {
  const now = new Date("2026-12-17T07:30:00Z");
  const db = openDb(config.dbPath);
  seed(db, config.currency);
  db.exec("UPDATE vendors SET open_hours='00:00-00:00'");
  db.close();
  const factories = new Map();
  const hooks = new Map();
  let receipt;
  let tick;
  plugin.register({
    pluginConfig: config,
    registerService(service) {
      assert.equal(service.id, "cornerclaw-maintenance");
      service.start({
        scheduler: {
          schedule(job) {
            assert.equal(job.everyMs, 120_000);
            tick = job.run;
          },
        },
      });
    },
    registerAgentToolResultMiddleware(handler, options) {
      receipt = handler;
      assert.equal(typeof handler, "function");
      assert.deepEqual(options, {
        runtimes: ["openclaw"],
        matcher: ["sessions_send", "search_nearby"],
      });
    },
    on(event, handler) {
      hooks.set(event, handler);
      assert.ok(
        [
          "before_agent_run",
          "agent_end",
          "before_tool_call",
          "before_agent_finalize",
        ].includes(event),
      );
    },
    registerTool(factory, { name }) {
      factories.set(name, factory);
    },
  });
  assert.equal(factories.size, 12);
  assert.equal(hooks.size, 4);
  const buyer = { agentId: "buyer", runId: "search", sessionKey: "fixture" };
  const shop = {
    agentId: "vendor-threads",
    runId: "inbox",
    sessionKey: "shop",
    inputProvenance: { kind: "inter_session" },
  };
  const progress = [];
  async function call(agentId, name, params, context) {
    const result = await factories
      .get(name)(
        context ?? { agentId, senderIsOwner: true, sessionKey: "fixture" },
      )
      .execute("fixture", params, undefined, (update) => progress.push(update));
    const { sourceReply, ...details } = result.details;
    assert.equal(
      result.terminate === true,
      details.ok &&
        context?.inputProvenance?.kind === "inter_session" &&
        (name === "quote_submit" ||
          (name === "quote_request_open" && !details.requests.length)),
    );
    assert.deepEqual(JSON.parse(result.content[0].text), details);
    if (["quote_collect", "hold_item"].includes(name) && details.complete) {
      assert.deepEqual(sourceReply, { text: details.reply });
    } else assert.equal(sourceReply, undefined);
    return result.details;
  }
  const args = { kind: "product", query: "socks", ...center };
  assert.equal((await call(undefined, "search_nearby", args)).ok, false);
  const listing = {
    listing_id: "threads-1",
    kind: "product",
    title: "Cotton socks",
    price: 95,
    qty: 20,
  };
  assert.equal(
    (await call("vendor-fixit", "listing_upsert", listing)).ok,
    false,
  );
  const stock = {
    agentId: "vendor-threads",
    runId: "stock",
    sessionKey: "shop",
    senderIsOwner: true,
    inputProvenance: { kind: "external_user" },
  };
  hooks.get("before_agent_run")(
    { prompt: "Socks are 95 now", messages: [] },
    stock,
  );
  // A price the owner did not type is refused in the owner's own turn.
  assert.equal(
    (
      await call(
        stock.agentId,
        "listing_upsert",
        { ...listing, price: 1 },
        stock,
      )
    ).ok,
    false,
  );
  assert.equal(
    (await call(stock.agentId, "listing_upsert", listing, stock)).ok,
    true,
  );
  hooks.get("agent_end")({}, stock);
  const result = await call("buyer", "search_nearby", args);
  assert.equal(result.results.length, 2);
  assert.equal(result.results[0].price_minor, 9500);
  const routed = await receipt(
    {
      toolName: "search_nearby",
      args,
      result: { content: [{ type: "text", text: JSON.stringify(result) }] },
    },
    buyer,
  );
  const step = JSON.parse(routed.result.content[0].text);
  assert.deepEqual(step.next_arguments.vendor_ids, ["threads", "phonehub"]);
  assert.equal(step.next_tool, "quote_request_create");
  assert.equal(step.results[0].price, undefined);
  assert.equal(factories.get("listing_upsert")(shop), null);
  assert.equal(factories.get("hold_respond")(shop), null);
  const request = await call(
    "buyer",
    "quote_request_create",
    { ...args, vendor_ids: ["threads"] },
    buyer,
  );
  const send = hooks.get("before_tool_call");
  const privateMessage = {
    toolName: "sessions_send",
    params: { agentId: "buyer", message: "Owner approval needed" },
  };
  const inherited = { ...shop, requester: { senderIsOwner: true } };
  hooks.get("before_agent_run")(
    { prompt: "Shop notification", messages: [] },
    inherited,
  );
  assert.equal(send(privateMessage, inherited).block, true);
  const direct = {
    ...inherited,
    runId: "operator",
    inputProvenance: { kind: "external_user" },
  };
  hooks.get("before_agent_run")(
    { prompt: "Owner request", messages: [] },
    direct,
  );
  // Shops never message the buyer, not even from the owner's own turn.
  assert.equal(send(privateMessage, direct).block, true);
  hooks.get("agent_end")({}, direct);
  assert.equal(send(privateMessage, direct).block, true);
  assert.deepEqual(
    progress.map((update) => update.progress),
    [
      {
        text: "Asking 1 shop nearby… (up to 60 s)",
        privacy: "public",
        visibility: "channel",
      },
    ],
  );
  assert.equal(
    factories.get("quote_collect")(buyer).canDeliverSourceReply,
    true,
  );
  assert.equal(
    factories.get("quote_collect")(buyer).catalogMode,
    "direct-only",
  );
  const notice = { toolName: "sessions_send", params: request.next_calls[0] };
  assert.equal(
    send(
      { ...notice, params: { ...notice.params, message: "Raw shopper text" } },
      buyer,
    ).block,
    true,
  );
  assert.deepEqual(send(notice, buyer), {
    params: { ...notice.params, mode: "followup" },
  });
  assert.equal(send(notice, buyer).block, true, "Do not notify a shop twice.");
  const inbox = await call(shop.agentId, "quote_request_open", {}, shop);
  assert.equal(inbox.requests[0].request_id, request.request_id);
  assert.equal(
    (
      await call(
        shop.agentId,
        "quote_submit",
        { request_id: request.request_id, listing_id: "threads-1", price: 95 },
        shop,
      )
    ).source,
    "live_agent",
  );
  const offers = await call(
    "buyer",
    "quote_collect",
    { request_id: request.request_id },
    buyer,
  );
  assert.equal(offers.top[0].price, 95);
  const selection = { listing_id: "threads-1" };
  assert.equal((await call("buyer", "hold_item", selection, buyer)).ok, false);
  hooks.get("agent_end")({}, buyer);
  const followup = { ...buyer, runId: "next" };
  const messages = [
    {
      role: "toolResult",
      toolName: "quote_collect",
      content: [{ type: "text", text: JSON.stringify(offers) }],
    },
  ];
  hooks.get("before_agent_run")({ prompt: "hold 1", messages }, followup);
  const hold = await call("buyer", "hold_item", selection, followup);
  assert.equal(hold.status, "pending");
  assert.equal(hold.reply, undefined);
  assert.deepEqual(
    send({ toolName: "sessions_send", params: hold.next_arguments }, followup),
    { params: { ...hold.next_arguments, mode: "followup" } },
  );
  for (const agentId of ["vendor-threads", "vendor-phonehub"])
    assert.equal(
      send(
        {
          toolName: "sessions_send",
          params: { ...hold.next_arguments, agentId },
        },
        followup,
      ).block,
      true,
    );
  assert.equal(
    send(
      { toolName: "sessions_send", params: hold.next_arguments },
      { ...followup, runId: "later" },
    ).block,
    true,
    "Do not resend a hold notice in a later run.",
  );
  const accepted = {
    status: "accepted",
    sessionKey: "agent:vendor-threads:main",
  };
  const response = await receipt(
    {
      toolName: "sessions_send",
      args: hold.next_arguments,
      result: { content: [{ type: "text", text: JSON.stringify(accepted) }] },
    },
    followup,
  );
  assert.equal(
    JSON.parse(response.result.content[0].text).hold_status,
    "PENDING owner approval",
  );
  const queued = JSON.parse(response.result.content[0].text);
  assert.equal(queued.notification_queued, true);
  assert.equal(queued.status, undefined);
  assert.equal(queued.next_tool, "hold_item");
  const finalHold = await call(
    "buyer",
    queued.next_tool,
    queued.next_arguments,
    followup,
  );
  assert.equal(finalHold.hold_id, hold.hold_id);
  assert.equal(finalHold.complete, true);
  assert.equal(finalHold.next_tool, undefined);
  assert.deepEqual(finalHold.sourceReply, { text: finalHold.reply });
  assert.match(finalHold.reply, /^Pending owner approval at Daily Threads/);
  assert.ok(finalHold.reply.includes(finalHold.directions_url));
  assert.doesNotMatch(finalHold.reply, /could not be verified/);
  const reread = await call(
    "buyer",
    queued.next_tool,
    queued.next_arguments,
    followup,
  );
  assert.equal(finalHold.expires_at, reread.expires_at);
  const pendingInbox = await call(shop.agentId, "quote_request_open", {}, shop);
  assert.equal(pendingInbox.pending_holds[0].hold_id, finalHold.hold_id);
  // The owner's typed command authorizes only the call that matches it, once.
  const decide = {
    agentId: shop.agentId,
    runId: "decide",
    sessionKey: shop.sessionKey,
    senderIsOwner: true,
    inputProvenance: { kind: "external_user" },
  };
  hooks.get("before_agent_run")(
    { prompt: `Accept hold ${finalHold.hold_id}`, messages: [] },
    decide,
  );
  const answer = (accept) =>
    call(
      shop.agentId,
      "hold_respond",
      { hold_id: finalHold.hold_id, accept },
      decide,
    );
  assert.equal((await answer(false)).ok, false);
  assert.equal((await answer(true)).status, "accepted");
  hooks.get("agent_end")({}, decide);
  hooks.get("agent_end")({}, followup);
  assert.equal(
    (await call("buyer", "hold_item", selection, followup)).ok,
    false,
  );
  // The maintenance tick opens the configured DB itself and must not throw.
  assert.equal(typeof tick, "function");
  tick();
  console.log(
    "Compiled plugin verified private dispatch, live submission, explicit hold, pending receipt and maintenance tick.",
  );
  const candidates = result.results.map((row) => ({
    ...row,
    trust_score: 0.8,
    source: "listing_fallback",
    valid_until: "2026-12-17T08:30:00Z",
  }));
  const { top } = rank("product", candidates, now, undefined, config.ranking);
  assert.equal(top[0].vendor_id, "threads");
  console.log("Offline fixture • socks • 1 PM IST • listing prices only");
  for (const item of top)
    console.log(
      item.name +
        " — ₹" +
        item.price_minor / 100 +
        " · " +
        item.distance_km +
        " km · " +
        item.label,
    );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
