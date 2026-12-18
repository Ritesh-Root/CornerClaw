import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { testGateway } from "./gateway-test.js";
import { settings } from "./config.js";

const scenarios = {
  service: {
    prompt:
      "I am in Koramangala. My iPhone 12 screen cracked, cheapest fix nearby today?",
    prices: [3900, 4500, 4800],
    vendors: ["resale", "fixit", "phonehub"],
  },
  product: {
    prompt: "I am in Koramangala. Socks, fast, I will walk.",
    prices: [99, 119],
    vendors: ["threads", "phonehub"],
  },
  buyback: {
    prompt:
      "Sell my broken Redmi Note 10 near Koramangala. Who offers the most?",
    prices: [2100, 1500],
    vendors: ["resale", "fixit"],
  },
};
type Scenario = keyof typeof scenarios;
const flags = new Set(process.argv.slice(2));
const selected = [...flags].filter((x) => x !== "--record");
if (
  selected.length > 1 ||
  selected.some(
    (x) =>
      ![
        "--service",
        "--product",
        "--walk-in",
        "--buyback",
        "--silent-shop",
        "--owner",
        "--photo",
      ].includes(x),
  )
)
  throw Error(
    "Choose at most one scenario (--service, --product, --walk-in, --buyback, --silent-shop, --owner, --photo) and optionally --record.",
  );
const silentShop = flags.has("--silent-shop");
const cases: Scenario[] = ["--owner", "--photo"].some((x) => flags.has(x))
  ? []
  : silentShop
    ? ["service"]
    : flags.has("--product") || flags.has("--walk-in")
      ? ["product"]
      : flags.has("--service")
        ? ["service"]
        : flags.has("--buyback")
          ? ["buyback"]
          : ["service", "product"];
const gateway = await testGateway({ silentShop });
const { db } = gateway;
async function chat(...args: Parameters<typeof gateway.chat>) {
  const [session, message, attachments] = args;
  const role = session.startsWith("agent:buyer:") ? "Shopper" : "Owner";
  console.log("\n" + role + (attachments ? " + photo" : "") + "\n" + message);
  const turn = await gateway.chat(...args);
  console.log("Tools  " + turn.calls.map((call) => call.name).join("  "));
  return turn;
}
const { template } = settings();
const transcript = [
  "# CornerClaw WebChat session",
  "",
  "Recorded via OpenClaw chat.send and chat.history using " +
    template.agents.defaults.model.primary +
    ". The test used a fresh database with fictional shops open at all hours. The timings include Gateway RPC overhead after startup.",
  "",
];
type Turn = Awaited<ReturnType<typeof chat>>;
function record(label: string, prompt: string, turn: Turn, owner = false) {
  console.log(label + " (" + turn.elapsed.toFixed(1) + " s)\n" + turn.text);
  transcript.push(
    "## " + label,
    "",
    (owner ? "**Owner** " : "**Shopper** ") + prompt,
    "",
    owner ? "**Shop agent**" : "**Buyer agent**",
    "",
    ...turn.text.split("\n").map((s) => ("> " + s).trimEnd()),
    "",
  );
}
type Collected = {
  ok: boolean;
  reply: string;
  complete: boolean;
  request_id: string;
  kind: Scenario;
  top: {
    price: number;
    shop: string;
    source: string;
    vendor_id: string;
    listing_id: string;
    distance_km: number;
  }[];
};
function readResult(result: Turn["results"][number] | undefined, name: string) {
  assert.ok(
    result && Array.isArray(result.content),
    "Missing " + name + " in WebChat tool results.",
  );
  const text = result.content.find((c) => c.type === "text")?.text;
  assert.ok(text, "Empty " + name + " result");
  try {
    return JSON.parse(text);
  } catch {
    throw Error(
      name +
        " was blocked or returned an invalid result. Check the private Gateway transcript.",
    );
  }
}
function output(turn: Turn, name: string) {
  return readResult(
    turn.results.findLast((r) => r.toolName === name),
    name,
  );
}
async function round(kind: Scenario) {
  const scenario = scenarios[kind];
  const key = "agent:buyer:cornerclaw-" + kind;
  const turn = await chat(key, scenario.prompt);
  assert.equal(
    db.prepare("SELECT count(*) FROM holds").pluck().get(),
    0,
    "A quote search must never reserve stock.",
  );
  record(
    kind === "product"
      ? "Walk-in product"
      : kind === "service"
        ? "Screen repair"
        : "Buyback",
    scenario.prompt,
    turn,
  );
  const search = output(turn, "search_nearby");
  assert.ok(search.ok);
  assert.equal(search.next_tool, "quote_request_create");
  assert.ok(
    search.results.every(
      (item: object) => !("price" in item || "price_minor" in item),
    ),
    "Search must not show listing prices as live quotes.",
  );
  const created = output(turn, "quote_request_create");
  const collected: Collected = output(turn, "quote_collect");
  assert.ok(
    created.ok && collected.ok && collected.complete,
    "Expected a completed quote round.",
  );
  assert.equal(created.request_id, collected.request_id);
  assert.equal(collected.kind, kind);
  assert.equal(
    turn.text,
    collected.reply,
    "Deliver the exact ranked reply in the shopper chat.",
  );
  const sends = turn.calls.filter((t) => t.name === "sessions_send");
  const admissions = turn.results
    .filter((r) => r.toolName === "sessions_send")
    .map((r) => readResult(r, "sessions_send"));
  assert.deepEqual(
    admissions.map((x) => x.sessionKey).sort(),
    created.agent_ids.map((id: string) => "agent:" + id + ":main").sort(),
  );
  assert.ok(
    admissions.every(
      (x) => x.status === "accepted" && x.targetDisposition === "queued",
    ),
    "All quote notifications must be accepted",
  );
  assert.deepEqual(
    sends.map((s) => s.arguments?.agentId).sort(),
    [...created.agent_ids].sort(),
  );
  for (const send of sends) {
    assert.equal(send.arguments?.timeoutSeconds ?? 0, 0);
    assert.equal(
      send.arguments?.message,
      created.notification,
      "Send only the opaque notification.",
    );
  }
  const quotes = db
    .prepare(
      `SELECT q.vendor_id,q.price_minor,q.source,t.responded_at FROM quotes q
 JOIN quote_targets t ON q.request_id=t.request_id AND q.vendor_id=t.vendor_id WHERE q.request_id=?`,
    )
    .all(created.request_id) as {
    vendor_id: string;
    price_minor: number;
    source: string;
    responded_at: string | null;
  }[];
  assert.equal(quotes.length, scenario.vendors.length);
  assert.deepEqual(
    collected.top.map((x) => x.vendor_id),
    scenario.vendors,
    "Ranking changed unexpectedly.",
  );
  assert.deepEqual(
    collected.top.map((x) => x.price),
    scenario.prices,
  );
  let last = -1;
  for (const item of collected.top) {
    const row = quotes.find((q) => q.vendor_id === item.vendor_id);
    assert.ok(row);
    const silent = silentShop && item.vendor_id === "phonehub";
    assert.equal(row.source, silent ? "listing_fallback" : "live_agent");
    assert.equal(Boolean(row.responded_at), !silent);
    assert.equal(row.price_minor, item.price * 100);
    const index = turn.text.indexOf(item.shop, last + 1);
    assert.ok(index > last, "Show each shop in ranked order");
    last = index;
    assert.ok(
      turn.text.replaceAll(",", "").includes(String(item.price)),
      "Missing price for " + item.shop,
    );
  }
  if (silentShop)
    assert.match(turn.text, /unconfirmed|not confirmed|listed price/i);
  const elapsed = db
    .prepare(
      "SELECT (julianday(max(q.created_at))-julianday(r.created_at))*86400 FROM quotes q JOIN quote_requests r ON r.id=q.request_id WHERE r.id=?",
    )
    .pluck()
    .get(created.request_id) as number;
  if (silentShop) {
    assert.ok(
      elapsed >= 59.999 && elapsed < 62,
      "Silent-shop fallback must settle at the 60-second deadline.",
    );
    assert.equal(
      db
        .prepare(
          "SELECT COUNT(*) FROM audit_log WHERE agent_id='vendor-phonehub'",
        )
        .pluck()
        .get(),
      0,
    );
  }
  console.log(
    "Verified " +
      quotes.length +
      " persisted quotes in " +
      elapsed.toFixed(1) +
      " s from request creation.",
  );
  transcript.push(
    "OpenClaw called search_nearby, quote_request_create, " +
      sends.length +
      " nonblocking sessions_send calls, then quote_collect. The request took " +
      elapsed.toFixed(1) +
      " seconds from creation to the last stored offer. The full shopper turn took " +
      turn.elapsed.toFixed(1) +
      " seconds.",
    "",
  );
  for (const item of collected.top)
    transcript.push(
      "- " +
        item.shop +
        " · ₹" +
        item.price +
        " · " +
        item.distance_km +
        " km · " +
        item.source,
    );
  transcript.push("");
  if (kind === "product") {
    const prompt = "Hold 1. Please send directions.";
    const held = await chat(key, prompt);
    record("Walk-in hold", prompt, held);
    const hold = output(held, "hold_item");
    assert.ok(
      hold.ok,
      "Expected a hold after the shopper's explicit selection.",
    );
    const saved = db
      .prepare("SELECT listing_id,qty,status FROM holds WHERE id=?")
      .get(hold.hold_id);
    assert.deepEqual(saved, {
      listing_id: collected.top[0].listing_id,
      qty: 1,
      status: "pending",
    });
    assert.equal(hold.minutes, 15);
    assert.match(held.text, /pending|awaiting|waiting for/i);
    assert.doesNotMatch(held.text, /hold (is )?(confirmed|accepted)/i);
    assert.ok(
      !held.text.includes(collected.top[1].shop),
      "Only the selected shop has a pending hold.",
    );
    assert.equal(db.prepare("SELECT COUNT(*) FROM holds").pluck().get(), 1);
    assert.equal(
      held.results.filter((r) => r.toolName === "sessions_send").length,
      1,
      "Only one hold notification should be attempted.",
    );
    const receipt = output(held, "sessions_send");
    assert.equal(receipt.notification_queued, true);
    assert.equal(receipt.targetDisposition, "queued");
    assert.equal(receipt.hold_status, "PENDING owner approval");
    assert.equal(
      receipt.next_arguments.listing_id,
      collected.top[0].listing_id,
    );
    assert.equal(hold.complete, true);
    assert.equal(held.text, hold.reply);
    assert.match(held.text, /^Pending owner approval at Daily Threads/);
    assert.doesNotMatch(held.text, /could not be verified/);
    assert.ok(
      held.text.includes(hold.directions_url),
      "Hold response needs directions.",
    );
    assert.ok(
      held.calls.some(
        (c) =>
          c.name === "sessions_send" &&
          c.arguments?.agentId === hold.agent_id &&
          c.arguments?.message === hold.notification,
      ),
      "Missing hold notification",
    );
    const delivery = await gateway.rpc(
      "agent.wait",
      {
        runId: receipt.runId,
        timeoutMs: 45000,
      },
      50000,
    );
    assert.equal(
      delivery.status,
      "ok",
      "The shop must finish reading its notification.",
    );
    const shop = await gateway.rpc("chat.history", {
      sessionKey: receipt.sessionKey,
      limit: 20,
    });
    const messages = shop.messages as Turn["results"];
    assert.ok(
      !messages.some((message) => message.toolName === "sessions_send"),
      "A shop must never forward its private approval request to a shopper.",
    );
    const inbox = readResult(
      messages.findLast((m) => m.toolName === "quote_request_open"),
      "quote_request_open",
    );
    assert.ok(
      inbox.pending_holds.some(
        (x: { hold_id: string }) => x.hold_id === hold.hold_id,
      ),
      "The target shop must see this hold in its own inbox.",
    );
    assert.equal(
      db
        .prepare("SELECT status FROM holds WHERE id=?")
        .pluck()
        .get(hold.hold_id),
      "pending",
    );
    transcript.push(
      "The registry recorded one pending unit at the first-ranked shop. The vendor agent read the pending hold in its inbox. The owner can accept or decline. If the owner stays silent for 2 minutes, the maintenance service accepts it.",
      "",
    );
    console.log("Verified 1 pending unit in the Daily Threads inbox.");
    if (flags.has("--walk-in")) {
      const question =
        "Which holds are pending? Show the hold ID, item, quantity and expiry.";
      const pending = await chat(receipt.sessionKey, question);
      record("Shop inbox", question, pending, true);
      assert.match(pending.text, /socks/i);
      assert.ok(
        pending.text.includes(hold.hold_id),
        "The owner must see the hold ID before accepting.",
      );
      assert.ok(
        pending.text.includes(hold.expires_local),
        "Both sides need the same local deadline.",
      );
      assert.ok(!pending.calls.some((call) => call.name === "hold_respond"));
      const decision = "Accept hold " + hold.hold_id + ".";
      const accepted = await chat(receipt.sessionKey, decision);
      record("Owner accepts", decision, accepted, true);
      // The plugin records the owner's typed decision through hold_respond,
      // even when the model reaches for quote_request_open instead.
      const response = accepted.calls.some((c) => c.name === "hold_respond")
        ? output(accepted, "hold_respond")
        : output(accepted, "quote_request_open");
      assert.equal(response.hold_id, hold.hold_id);
      assert.equal(response.status, "accepted");
      assert.deepEqual(
        db
          .prepare("SELECT status,qty,expires_at FROM holds WHERE id=?")
          .get(hold.hold_id),
        { status: "accepted", qty: 1, expires_at: hold.expires_at },
      );
      console.log(
        "Verified owner acceptance. The original expiry is unchanged.",
      );
      transcript.push(
        "The registry verified the owner's decision against the original hold. Exactly one pair remained reserved until the same deadline.",
        "",
      );
    }
  }
}
async function ownerRound() {
  const key = "agent:vendor-tailor:main";
  const request =
    "Draft a new service listing for jacket relining, ₹850, ready in 24 hours. Wait for my OK before publishing.";
  const draft = await chat(key, request);
  record("Draft inventory", request, draft, true);
  const created = output(draft, "listing_upsert");
  assert.equal(created.ok, true);
  const item = db.prepare(
    "SELECT vendor_id,kind,price_minor,turnaround_hours,status FROM listings WHERE id=?",
  );
  const expected = {
    vendor_id: "tailor",
    kind: "service",
    price_minor: 85000,
    turnaround_hours: 24,
    status: "draft",
  };
  assert.deepEqual(item.get(created.listing_id), expected);
  const approve = "OK, publish just that draft.";
  const confirmed = await chat(key, approve);
  record("Approve inventory", approve, confirmed, true);
  assert.equal(output(confirmed, "listing_confirm").confirmed, 1);
  assert.deepEqual(item.get(created.listing_id), {
    ...expected,
    status: "active",
  });
  assert.equal(db.prepare("SELECT count(*) FROM listings").pluck().get(), 41);
  transcript.push(
    "The registry stored one draft for Stitch Right Tailors and activated only that listing after owner approval.",
    "",
  );
}
async function photoRound() {
  const key = "agent:vendor-threads:main";
  const board = readFileSync("scripts/photo/price-board.png").toString(
    "base64",
  );
  const request =
    "Here is my price board. Add these items. Wait for my OK before publishing.";
  const draft = await chat(key, request, [
    {
      type: "image",
      mimeType: "image/png",
      fileName: "price-board.png",
      content: board,
    },
  ]);
  record(
    "Price board photo",
    request +
      "\n\n![The attached shop board lists woollen gloves, a kids winter cap and a knitted muffler with their prices and quantities.](../scripts/photo/price-board.png)",
    draft,
    true,
  );
  const rows = () =>
    db
      .prepare(
        `SELECT price_minor,qty,status FROM listings
        WHERE vendor_id='threads' AND created_at>(SELECT MAX(created_at) FROM vendors)
        ORDER BY price_minor`,
      )
      .all();
  const expected = [
    { price_minor: 14900, qty: 6 },
    { price_minor: 19900, qty: 10 },
    { price_minor: 24900, qty: 4 },
  ];
  assert.deepEqual(
    rows(),
    expected.map((x) => ({ ...x, status: "draft" })),
  );
  console.log("Verified 3 drafts in SQLite. All prices and quantities match.");
  const approve = "OK, publish those three.";
  const confirmed = await chat(key, approve);
  record("Approve photo drafts", approve, confirmed, true);
  assert.equal(output(confirmed, "listing_confirm").confirmed, 3);
  assert.deepEqual(
    rows(),
    expected.map((x) => ({ ...x, status: "active" })),
  );
  console.log("Verified 3 active listings after owner approval.");
  transcript.push(
    "The shop agent read the photo, stored three drafts for Daily Threads Garments, and published them only after the owner said OK.",
    "",
  );
}
try {
  const roster = await gateway.rpc("agents.list");
  assert.deepEqual(
    roster.agents.map((a: { id: string }) => a.id).sort(),
    Object.keys(template.agents.entries).sort(),
  );
  console.log("WebChat Gateway ready with six configured agents.");
  if (flags.has("--owner")) await ownerRound();
  if (flags.has("--photo")) await photoRound();
  for (const kind of cases) await round(kind);
  if (flags.has("--record")) {
    mkdirSync("docs", { recursive: true });
    const label = silentShop
      ? "fallback"
      : (selected[0]?.slice(2) ?? "agent-session");
    const file = "docs/" + label + "-transcript.md";
    writeFileSync(file, transcript.join("\n"));
  }
} finally {
  await gateway.stop();
}
