import { checkHold, HoldSelections } from "./hold-policy.js";
import {
  allowedNotice,
  dispatchReceipt,
  QuoteNotifications,
} from "./notifications.js";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { openDb, type DB } from "./db.js";
import { maintain } from "./maintain.js";
import {
  identify,
  buyerRef,
  isOwner,
  type Caller,
  type Config,
} from "./identity.js";
import { InputError, minor } from "./sanitize.js";
import { search, searchSchema, searchHandoff } from "./tools/search_nearby.js";
import { upsert, upsertSchema } from "./tools/listing_upsert.js";
import {
  profile,
  profileSchema,
  listMine,
  listSchema,
  confirm,
  confirmSchema,
  staleReport,
} from "./tools/inventory.js";
import {
  createRequest,
  createSchema,
  openRequests,
} from "./tools/quote_requests.js";
import { submit, submitSchema } from "./tools/quote_submit.js";
import {
  collect,
  collectSchema,
  waitForReplies,
} from "./tools/quote_collect.js";
import { holdItem, holdSchema, respond, respondSchema } from "./tools/holds.js";
import { empty } from "./tools/shared.js";

type Decision = { hold_id: string; accept: boolean };
type OwnerQuote = { request_id: string; price: string };
type Command = Decision | OwnerQuote;
type Host = {
  selections: HoldSelections;
  notices: QuoteNotifications;
  /** The owner's own typed command for this run, used once by a call it matches. */
  ownerDecision?: (
    runId: string | undefined,
    matches: (command: Command) => boolean,
  ) => Command | undefined;
  /** The owner's own message text for this run. */
  ownerPrompt?: (runId: string | undefined) => string;
};
type Context = { db: DB; config: Config; caller: Caller; now: string };
// owner_read: the owner, or a scheduled freshness check on the shop's own agent.
type Permission = "buyer" | "vendor" | "owner" | "owner_read" | "admin";
// internal_system also covers stalled-turn recovery and goal continuation, which
// replay transcript text a buyer may have written, so only a cron run counts.
const scheduled = (c: Caller) =>
  c.inputProvenance?.kind === "internal_system" &&
  c.inputProvenance.sourceTool === "cron_execution";

function tool<S extends TSchema, R extends object>(
  access: Permission,
  description: string,
  parameters: S,
  run: (c: Context, p: Static<S>, vendor: string) => R,
) {
  return {
    access,
    description,
    parameters,
    invoke(c: Context, args: unknown) {
      const { db, config, caller } = c;
      const actor = identify(db, config, caller.agentId);
      const role =
        access === "admin"
          ? "buyer"
          : access === "owner" || access === "owner_read"
            ? "vendor"
            : access;
      if (actor.role !== role)
        throw new InputError(
          "This action is restricted to the " + role + " agent.",
        );
      if (
        (access === "owner" ||
          (access === "owner_read" && !scheduled(caller))) &&
        !isOwner(caller)
      )
        throw new InputError("A direct shop owner message is required.");
      if (access === "admin" && !isOwner(caller) && !scheduled(caller))
        throw new InputError("Only an administrator can check stale listings.");
      // Allowlist: recovery and continuation turns replay transcript text too.
      const kind = caller.inputProvenance?.kind;
      if (
        role === "buyer" &&
        kind &&
        kind !== "external_user" &&
        !(access === "admin" && scheduled(caller))
      )
        throw new InputError("Shop messages cannot initiate buyer actions.");
      if (!Check(parameters, args))
        throw new InputError(
          "Check the required fields, allowed values and limits for this tool.",
        );
      return run(c, args, actor.role === "vendor" ? actor.vendor_id : "");
    },
  };
}

export const tools = {
  search_nearby: tool(
    "buyer",
    "Find nearby listings by item keywords. Budget and price in major units. Use quote_request_create next.",
    searchSchema,
    ({ db, config, now }, p) => ({
      results: search(db, config.currency, p, now),
    }),
  ),
  quote_request_create: tool(
    "buyer",
    "Open a 60 second quote round for the matching vendor_ids from search_nearby. Send the notification to every returned agent_id using sessions_send.",
    createSchema,
    ({ db, config, caller, now }, p) =>
      createRequest(db, config, buyerRef(db, caller), p, now),
  ),
  quote_collect: tool(
    "buyer",
    "Finish a quote round. Use wait_seconds 60. Call this tool alone. It delivers the ranked reply to the shopper directly. Do not send a message afterwards.",
    collectSchema,
    ({ db, config, caller, now }, p) =>
      collect(db, config, buyerRef(db, caller), p, now),
  ),
  hold_item: tool(
    "buyer",
    "Reserve exactly the selected listing for 15 minutes. Only after a separate shopper reply like hold 1. Call this tool alone, wait for its result, then follow next_arguments.",
    holdSchema,
    ({ db, caller, now }, p) =>
      holdItem(db, buyerRef(db, caller), p, now, caller.runId),
  ),
  vendor_profile: tool(
    "owner",
    "Get or update this shop's profile. Hours use local HH:MM-HH:MM.",
    profileSchema,
    ({ db }, p, vendor) => profile(db, vendor, p),
  ),
  listing_upsert: tool(
    "owner",
    "Create or update one shop listing. Price in major units. New products require qty. Use draft for unconfirmed input and from_photo for price boards.",
    upsertSchema,
    ({ db, config, now }, p, vendor) =>
      upsert(db, vendor, config.currency, p, now),
  ),
  listing_confirm: tool(
    "owner",
    "After owner approval, confirm listing IDs and publish selected drafts. Use all to reconfirm current inventory.",
    confirmSchema,
    ({ db, now }, p, vendor) => confirm(db, vendor, p, now),
  ),
  listing_list_mine: tool(
    "owner_read",
    "List this shop's inventory with freshness, availability, and IDs. Pass status or offset for more.",
    listSchema,
    ({ db, now }, p, vendor) => listMine(db, vendor, p, now),
  ),
  quote_request_open: tool(
    "vendor",
    "Read this shop's new requests and pending holds once. Use quote_submit for matching quotes. For an owner's decision, copy the matching hold_id into hold_respond next.",
    empty,
    ({ db, config, caller, now }, _p, vendor) => {
      const inbox = openRequests(db, vendor, config.currency, now);
      if (!isOwner(caller) || !inbox.pending_holds.length) return inbox;
      return {
        ...inbox,
        owner_action:
          "Show each hold_id, item, quantity and expires_local. Ask the owner to reply Accept hold <hold_id> or Decline hold <hold_id> within two minutes; silence accepts the hold. Do not poll. Only an explicit owner decision authorizes hold_respond.",
      };
    },
  ),
  quote_submit: tool(
    "vendor",
    "Commit one live reply before its deadline. Copy request_id, listing_id and price in major units exactly from quote_request_open. Stock and turnaround default to the listing.",
    submitSchema,
    ({ db, config, caller, now }, p, vendor) =>
      submit(db, vendor, config.currency, isOwner(caller), p, now),
  ),
  hold_respond: tool(
    "owner",
    "Record the owner's explicit decision once. Copy hold_id from pending_holds. Set accept to true for acceptance or false for decline.",
    respondSchema,
    ({ db, now }, p, vendor) => respond(db, vendor, p, now),
  ),
  stale_report: tool(
    "admin",
    "Report active listings last confirmed over 24 or 48 hours ago. Administrator only.",
    empty,
    ({ db, now }) => staleReport(db, now),
  ),
};
export type Name = keyof typeof tools;

function audit(
  db: DB,
  at: string,
  caller: Caller,
  name: Name,
  result: "ok" | "rejected",
) {
  // Omit all user input, including search text, coordinates and session IDs.
  db.prepare(
    "INSERT INTO audit_log(at,agent_id,tool,args_json,result) VALUES(?,?,?,'{}',?)",
  ).run(at, caller.agentId ?? null, name, result);
}

function reject(
  db: DB,
  now: string,
  caller: Caller,
  name: Name,
  error: unknown,
) {
  audit(db, now, caller, name, "rejected");
  return {
    ok: false as const,
    error:
      error instanceof InputError
        ? error.message
        : "Could not process this request.",
  };
}

// A single synchronous effect per call, including its audit write. Roll back on any error.
export function invoke(
  db: DB,
  config: Config,
  caller: Caller,
  name: Name,
  args: unknown,
  at?: string,
) {
  try {
    return db
      .transaction(() => {
        const now = at ?? new Date().toISOString();
        caller.assertInvocationCurrent?.();
        caller.assertInputCommitAllowed?.();
        const value = tools[name].invoke({ db, config, caller, now }, args);
        audit(db, now, caller, name, "ok");
        return { ok: true as const, ...value };
      })
      .immediate();
  } catch (error) {
    return reject(db, at ?? new Date().toISOString(), caller, name, error);
  }
}

// Only a message that is exactly the command counts, so "don't accept hold
// <id>" never accepts.
export function ownerCommand(prompt: unknown): Command | undefined {
  const text = typeof prompt === "string" ? prompt : "";
  const said = /^\s*(accept|decline) hold ([A-Za-z0-9_-]{1,80})[.!]?\s*$/i.exec(
    text,
  );
  if (said)
    return { hold_id: said[2], accept: said[1].toLowerCase() === "accept" };
  const quote =
    /^\s*quote ([A-Za-z0-9_-]{1,80}) (₹?\s*\d[\d,]{0,11}(?:\.\d{1,2})?)\s*$/i.exec(
      text,
    );
  return quote ? { request_id: quote[1], price: quote[2] } : undefined;
}

const samePrice = (a: string | number, b: string) => {
  try {
    return minor(a) === minor(b);
  } catch {
    return false;
  }
};

// Every amount the owner typed, e.g. "socks now ₹90" gives ["₹90"].
const typedPrices = (text: string) =>
  text.match(/₹?\s*\d[\d,]*(?:\.\d{1,2})?/g) ?? [];
const said = (text: string, value: string) =>
  text.toLowerCase().includes(value.trim().toLowerCase());

export async function executeTool(
  db: DB,
  config: Config,
  caller: Caller,
  name: Name,
  args: unknown,
  signal?: AbortSignal,
  host?: Host,
) {
  try {
    signal?.throwIfAborted();
    // A notification-created shop session may lack hold_respond, and the 4B
    // model then rereads the inbox. The owner's own "Accept hold <id>" in this
    // direct run is the decision; hold_respond still checks owner and shop.
    // Consumed by either tool, so a decision the model already sent through
    // hold_respond is not replayed by a later inbox call.
    // A call whose arguments differ leaves the command for a corrected retry.
    const matches = (c: Command) =>
      "hold_id" in c
        ? name === "quote_request_open" ||
          (name === "hold_respond" &&
            Check(respondSchema, args) &&
            args.hold_id === c.hold_id &&
            args.accept === c.accept)
        : name === "quote_submit" &&
          Check(submitSchema, args) &&
          args.request_id === c.request_id &&
          samePrice(args.price, c.price);
    const offered =
      (name === "quote_request_open" ||
        name === "hold_respond" ||
        name === "quote_submit") &&
      host?.ownerDecision?.(caller.runId, matches);
    const command = offered && matches(offered) ? offered : undefined;
    const decision = command && "hold_id" in command ? command : undefined;
    // Owner effects need the owner's own typed command. A shopper's request
    // text sits in the same shop transcript and can steer tool arguments.
    if (host && name === "hold_respond" && !decision)
      throw new InputError(
        "Only the owner's own message Accept hold <hold_id> or Decline hold <hold_id> authorizes hold_respond.",
      );
    if (host && name === "quote_submit" && isOwner(caller)) {
      // Without "quote <request_id> <price>" the owner's turn quotes the listed price like any shop turn.
      if (!(command && "request_id" in command))
        caller = { ...caller, senderIsOwner: false };
    }
    // Listing and profile edits follow the same rule: a price, shop name or address
    // must come from the owner's own message, not from request text in the
    // transcript. New photo drafts stay unpublished until listing_confirm.
    if (host && isOwner(caller)) {
      const text = host.ownerPrompt?.(caller.runId) ?? "";
      if (
        name === "listing_upsert" &&
        Check(upsertSchema, args) &&
        !(!args.listing_id && (args.from_photo || args.status === "draft")) &&
        !typedPrices(text).some((typed) => samePrice(args.price, typed))
      )
        throw new InputError(
          "Type the price in your own message, for example: set socks price 90.",
        );
      if (
        name === "vendor_profile" &&
        Check(profileSchema, args) &&
        args.action === "update" &&
        [args.name, args.address].some(
          (value) => value !== undefined && !said(text, value),
        )
      )
        throw new InputError(
          "Type the new shop name or address in your own message.",
        );
    }
    if (decision && name === "quote_request_open") {
      const result = invoke(db, config, caller, "hold_respond", decision);
      return {
        ...result,
        reply:
          "status" in result
            ? "Hold " + decision.hold_id + " is now " + result.status + "."
            : "Could not record the decision: " +
              ("error" in result ? result.error : "unknown error"),
      };
    }
    if (
      name === "hold_item" &&
      Check(holdSchema, args) &&
      !host?.selections.permits(caller, args)
    )
      throw new InputError(
        "No matching shopper selection. Show the ranked products and wait for a separate reply such as hold 1. Do not send any hold notification.",
      );
    if (
      name === "quote_collect" &&
      Check(collectSchema, args) &&
      identify(db, config, caller.agentId).role === "buyer" &&
      caller.inputProvenance?.kind !== "inter_session"
    ) {
      const buyer = buyerRef(db, caller);
      const now = new Date().toISOString();
      const pending = host?.notices.missing(caller.runId, args.request_id, now);
      if (pending?.length) {
        const problem = new InputError(
          "Some shops have not been asked. Use sessions_send once for each next_calls entry, then retry quote_collect with this request_id.",
        );
        return {
          ...reject(db, now, caller, name, problem),
          request_id: args.request_id,
          next_tool: "sessions_send",
          next_calls: pending,
        };
      }
      await waitForReplies(db, buyer, args, signal);
      signal?.throwIfAborted();
    }
    const result = invoke(db, config, caller, name, args);
    if (result.ok && "agent_ids" in result)
      host?.notices.start(
        caller.runId,
        result.request_id,
        result.agent_ids,
        result.deadline_at,
      );
    if (
      host &&
      result.ok &&
      "hold_id" in result &&
      result.status === "pending"
    ) {
      // A repeat in the same run reads the exact reservation, with no
      // stock mutation or extension. Finish instead of inviting another send.
      const receipt = host.selections.receiptFor(caller);
      if (receipt?.attempted && receipt.notification === result.notification) {
        const { next_tool, next_arguments, ...pending } = result;
        return {
          ...pending,
          complete: true,
          reply: receipt.queued
            ? pending.reply
            : pending.reply + "\nShop notification could not be verified.",
        };
      }
      host.selections.remember(caller, result);
      const {
        ok,
        hold_id,
        status,
        agent_id,
        notification,
        next_tool,
        next_arguments,
      } = result;
      return {
        ok,
        hold_id,
        status,
        agent_id,
        notification,
        next_tool,
        next_arguments,
      };
    }
    return result;
  } catch (error) {
    return reject(
      db,
      new Date().toISOString(),
      caller,
      name,
      signal?.aborted ? new InputError("Collection cancelled.") : error,
    );
  }
}

export default definePluginEntry({
  id: "cornerclaw",
  name: "CornerClaw",
  description: "Local inventory, time-limited quotes and walk-in holds.",
  register(api) {
    const config = api.pluginConfig as Config;
    const selections = new HoldSelections();
    const notices = new QuoteNotifications();
    // Request and hold ids are unique, so an exact repeat is always a duplicate,
    // even in a later run. Each send queues a model turn on the shop.
    const sent = new Set<string>();
    // Hold expiry, silent-owner auto-accept and the 24 h purge need no model,
    // so they run here on a timer instead of as agent cron turns.
    api.registerService({
      id: "cornerclaw-maintenance",
      apiVersion: 2,
      start({ scheduler }) {
        scheduler.schedule({
          id: "tick",
          delayMs: 0,
          everyMs: 120_000,
          run: () => {
            const db = openDb(config.dbPath);
            try {
              maintain(db, new Date().toISOString());
            } finally {
              db.close();
            }
          },
        });
      },
    });
    const directShopTurns = new Map<
      string,
      { agent: string; session: string; prompt: string; decision?: Command }
    >();
    api.registerAgentToolResultMiddleware(
      (event, ctx) => {
        if (
          event.isError ||
          !ctx.agentId ||
          config.roleMap[ctx.agentId]?.role !== "buyer"
        )
          return;
        const [block, ...rest] = event.result.content;
        if (block?.type !== "text") return;
        const text =
          event.toolName === "search_nearby" && Check(searchSchema, event.args)
            ? searchHandoff(event.args, block.text)
            : event.toolName === "sessions_send"
              ? dispatchReceipt(
                  event.args.message,
                  event.args.agentId,
                  block.text,
                  selections.selectionFor(
                    ctx,
                    event.args.agentId,
                    event.args.message,
                  ),
                )
              : undefined;
        if (text && event.toolName === "sessions_send")
          selections.markQueued(ctx, event.args.agentId, event.args.message);
        if (text)
          return {
            result: { ...event.result, content: [{ ...block, text }, ...rest] },
          };
      },
      { runtimes: ["openclaw"], matcher: ["sessions_send", "search_nearby"] },
    );
    api.on("before_agent_run", (event, ctx) => {
      if (ctx.agentId && config.roleMap[ctx.agentId]?.role === "buyer")
        selections.begin(ctx, event.prompt, event.messages);
      if (
        ctx.runId &&
        ctx.sessionKey &&
        ctx.agentId &&
        config.roleMap[ctx.agentId]?.role === "vendor" &&
        (!ctx.inputProvenance || ctx.inputProvenance.kind === "external_user")
      ) {
        if (directShopTurns.size >= 100) directShopTurns.clear();
        // The small model tends to reread the inbox instead of acting on
        // "Accept hold <id>". Remember the owner's own command for this run.
        directShopTurns.set(ctx.runId, {
          agent: ctx.agentId,
          session: ctx.sessionKey,
          prompt: typeof event.prompt === "string" ? event.prompt : "",
          decision: ownerCommand(event.prompt),
        });
      }
    });
    api.on("agent_end", (_event, ctx) => {
      selections.end(ctx);
      notices.end(ctx.runId);
      if (ctx.runId) directShopTurns.delete(ctx.runId);
    });
    api.on("before_agent_finalize", (event, ctx) => {
      if (ctx.agentId && config.roleMap[ctx.agentId]?.role === "buyer")
        return checkHold(event.messages, event.lastAssistantMessage);
    });
    api.on(
      "before_tool_call",
      (event, ctx) => {
        if (event.toolName !== "sessions_send" || !ctx.agentId) return;
        const actor = config.roleMap[ctx.agentId];
        // Shops never message the buyer; a send would steer the shopper's run.
        if (actor?.role === "vendor")
          return {
            block: true,
            blockReason:
              "Shops do not send messages. Reply to the owner in this chat.",
          };
        if (actor?.role !== "buyer") return;
        const hold = selections.receiptFor(ctx);
        if (hold?.attempted)
          return {
            block: true,
            blockReason:
              "Already notified. No more sends. Show the existing pending receipt by calling hold_item alone with " +
              JSON.stringify(hold.item),
          };
        const denied = {
          block: true,
          blockReason: hold
            ? "Directions belong in chat only. One hold exists. Call sessions_send with exactly " +
              JSON.stringify({
                agentId: hold.agent_id,
                message: hold.notification,
                timeoutSeconds: 0,
              })
            : "Omit sessionKey. Copy agentId, message and timeoutSeconds from a matching notification. Never send shopper replies or directions. For a hold use hold_item.next_arguments.",
        };
        let db: DB | undefined;
        try {
          db = openDb(config.dbPath);
          const caller = {
            agentId: ctx.agentId,
            sessionKey: ctx.sessionKey,
            messageChannel: ctx.requester?.channel,
            requesterSenderId: ctx.requester?.senderId,
            agentAccountId: ctx.requester?.accountId,
          };
          if (
            !allowedNotice(
              db,
              config,
              caller,
              event.params,
              new Date().toISOString(),
            )
          )
            return denied;
          if (hold) {
            if (
              !selections.selectionFor(
                ctx,
                event.params.agentId,
                event.params.message,
              )
            )
              return denied;
            hold.attempted = true;
          } else if (!notices.attempted(ctx.runId, event.params))
            return {
              block: true,
              blockReason:
                "This shop was already contacted for this request. Stop sending and call quote_collect with wait_seconds 60.",
            };
          const key = event.params.agentId + "\n" + event.params.message;
          if (sent.has(key))
            return {
              block: true,
              blockReason:
                "This shop was already notified. Do not send again. Continue with the existing request or hold.",
            };
          if (sent.size >= 1000) sent.clear();
          sent.add(key);
          // A default zero-wait send can steer a busy owner's existing turn.
          // Queue an independent peer turn even while the owner edits stock.
          return { params: { ...event.params, mode: "followup" } };
        } catch {
          return denied;
        } finally {
          db?.close();
        }
      },
      { matcher: ["sessions_send"] },
    );
    for (const name of Object.keys(tools) as Name[]) {
      const { description, parameters } = tools[name];
      api.registerTool(
        (ctx) => {
          // A peer notification must never offer owner-only edits or approvals.
          if (
            ctx.inputProvenance?.kind === "inter_session" &&
            tools[name].access !== "vendor"
          )
            return null;
          return {
            name,
            label: name,
            description,
            parameters,
            ...(name === "quote_collect" || name === "hold_item"
              ? {
                  canDeliverSourceReply: true,
                  catalogMode: "direct-only" as const,
                }
              : {}),
            async execute(_id, params, signal, onUpdate) {
              let db: DB | undefined;
              let details;
              const turnFor = (runId: string | undefined) => {
                const found = runId && directShopTurns.get(runId);
                return found &&
                  found.agent === ctx.agentId &&
                  found.session === ctx.sessionKey
                  ? found
                  : undefined;
              };
              try {
                db = openDb(config.dbPath);
                details = await executeTool(
                  db,
                  config,
                  ctx,
                  name,
                  params,
                  signal,
                  {
                    selections,
                    notices,
                    ownerPrompt: (runId) => turnFor(runId)?.prompt ?? "",
                    ownerDecision(runId, matches) {
                      const turn = turnFor(runId);
                      const command = turn?.decision;
                      if (!command || !matches(command)) return undefined;
                      turn.decision = undefined;
                      return command;
                    },
                  },
                );
              } catch {
                details = {
                  ok: false,
                  error: "CornerClaw registry unavailable. Check setup.",
                };
              } finally {
                db?.close();
              }
              if (details.ok && "agent_ids" in details) {
                const count = details.agent_ids.length;
                onUpdate?.({
                  content: [],
                  details: {},
                  progress: {
                    text: `Asking ${count} ${count === 1 ? "shop" : "shops"} nearby… (up to 60 s)`,
                    privacy: "public",
                    visibility: "channel",
                  },
                });
              }
              // Deliver only settled rankings or a completed hold receipt.
              // Keep structured results in history for follow-up selections.
              const sourceReply =
                (name === "quote_collect" || name === "hold_item") &&
                details.ok &&
                "complete" in details &&
                details.complete
                  ? { text: details.reply }
                  : undefined;
              return {
                content: [
                  { type: "text" as const, text: JSON.stringify(details) },
                ],
                details: sourceReply ? { ...details, sourceReply } : details,
                // The shop owner reads pending holds in their own chat.
                // Peer runs have no reply to compose after doing their work.
                ...(details.ok &&
                ctx.inputProvenance?.kind === "inter_session" &&
                (name === "quote_submit" ||
                  (name === "quote_request_open" &&
                    "requests" in details &&
                    details.requests.length === 0))
                  ? { terminate: true }
                  : {}),
              };
            },
          };
        },
        { name },
      );
    }
  },
});
