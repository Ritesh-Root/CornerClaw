import { createHmac } from "node:crypto";
import type { OpenClawPluginToolContext } from "openclaw/plugin-sdk/plugin-entry";
import type { DB } from "./db.js";
import type { Weights } from "./ranking.js";
import { InputError } from "./sanitize.js";
export type Config = {
  dbPath: string;
  currency: string;
  ranking?: Weights;
  roleMap: Record<
    string,
    { role: "buyer" } | { role: "vendor"; vendor_id: string }
  >;
};
export function identify(db: DB, config: Config, id: string | undefined) {
  if (id && Object.hasOwn(config.roleMap, id)) {
    const actor = config.roleMap[id];
    if (actor.role === "buyer") return actor;
    if (
      actor.role === "vendor" &&
      db
        .prepare("SELECT 1 FROM vendors WHERE id=? AND agent_id=?")
        .get(actor.vendor_id, id)
    )
      return actor;
  }
  throw new InputError("Unknown agent. Check the CornerClaw role map.");
}

export type Caller = Pick<
  OpenClawPluginToolContext,
  | "agentId"
  | "runId"
  | "sessionKey"
  | "requesterSenderId"
  | "messageChannel"
  | "agentAccountId"
  | "senderIsOwner"
  | "inputProvenance"
  | "assertInvocationCurrent"
  | "assertInputCommitAllowed"
>;

export function isOwner(c: Caller) {
  const source = c.inputProvenance?.kind;
  return c.senderIsOwner === true && (!source || source === "external_user");
}

export function buyerRef(db: DB, c: Caller) {
  const sender =
    c.messageChannel === "telegram" ? c.requesterSenderId : undefined;
  const subject = sender
    ? ["telegram", c.agentAccountId ?? "default", sender]
    : ["session", c.sessionKey];
  if (!subject.at(-1)) throw new InputError("A buyer session is required.");
  const key = db
    .prepare("SELECT secret FROM registry_key WHERE id=1")
    .pluck()
    .get() as Buffer;
  return createHmac("sha256", key)
    .update(JSON.stringify(subject))
    .digest("hex");
}
