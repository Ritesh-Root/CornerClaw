import { type DB } from "./db.js";
import { buyerRef, type Caller, type Config } from "./identity.js";

export const quoteNotice = (id: string) =>
  "New quote request " + id + ". Use quote_request_open then quote_submit.";
export const quoteSend = (id: string, agentId: string) => ({
  agentId,
  message: quoteNotice(id),
  timeoutSeconds: 0,
});

// Give a model that skipped one or more notifications one chance to correct
// its work. Count attempts only after the send policy passes. Unreachable
// shops must still get the ordinary deadline fallback, without retry loops.
export class QuoteNotifications {
  private readonly plans = new Map<
    string,
    { request: string; agents: Set<string>; deadline: string; checked: boolean }
  >();
  start(
    run: string | undefined,
    request: string,
    agents: string[],
    deadline: string,
  ) {
    if (!run) return;
    if (this.plans.size >= 100) this.plans.clear();
    this.plans.set(run, {
      request,
      agents: new Set(agents),
      deadline,
      checked: false,
    });
  }
  attempted(run: string | undefined, params: Record<string, unknown>) {
    const plan = run && this.plans.get(run);
    if (
      plan &&
      params.message === quoteNotice(plan.request) &&
      typeof params.agentId === "string"
    )
      return plan.agents.delete(params.agentId);
    return true;
  }
  missing(run: string | undefined, request: string, now: string) {
    if (!run) return [];
    const plan = this.plans.get(run);
    if (!plan || plan.request !== request || plan.checked) return [];
    plan.checked = true;
    if (plan.deadline <= now) return [];
    return [...plan.agents].map((agent) => quoteSend(request, agent));
  }
  end(run: string | undefined) {
    if (run) this.plans.delete(run);
  }
}
export const holdNotice = (id: string) =>
  "New pending hold " + id + ". Call quote_request_open to read pending_holds.";

// sessions_send acknowledges admission to a queue. A queued notification is
// easy to confuse with the owner's decision. Project only the queue facts
// and the verified selection back to the model for hold notifications.
export function dispatchReceipt(
  message: unknown,
  target: unknown,
  text: string,
  selection?: { listing_id: string; qty?: number; minutes?: number },
) {
  if (typeof message !== "string" || typeof target !== "string") return;
  const id = message.match(/\b(?:q[0-9]{1,20}|[a-f0-9]{20})\b/)?.[0];
  if (!id || (message !== quoteNotice(id) && message !== holdNotice(id)))
    return;
  try {
    const receipt = JSON.parse(text);
    if (
      receipt?.status !== "accepted" ||
      receipt.sessionKey !== "agent:" + target + ":main"
    )
      return;
    if (message === quoteNotice(id))
      return JSON.stringify({
        ...receipt,
        notification: "Shop notified. Do not send to this shop again.",
        next_tool: "quote_collect",
        next_arguments: { request_id: id, wait_seconds: 60 },
      });
    return JSON.stringify({
      next_tool: "hold_item",
      next_arguments: selection,
      notification_queued: true,
      hold_status: "PENDING owner approval",
      runId: receipt.runId,
      sessionKey: receipt.sessionKey,
      targetDisposition: receipt.targetDisposition,
    });
  } catch {
    return;
  }
}

// Enforce the small wire format at the send boundary. Neither a session key nor
// a model-supplied description may override the destination or leak buyer text.
export function allowedNotice(
  db: DB,
  config: Config,
  caller: Caller,
  params: Record<string, unknown>,
  now: string,
) {
  if (!caller.agentId || config.roleMap[caller.agentId]?.role !== "buyer")
    return false;
  if (
    typeof params.agentId !== "string" ||
    typeof params.message !== "string" ||
    Object.keys(params).some(
      (k) => !["agentId", "message", "timeoutSeconds"].includes(k),
    ) ||
    (params.timeoutSeconds ?? 0) !== 0
  )
    return false;
  const actor = config.roleMap[params.agentId];
  if (actor?.role !== "vendor") return false;
  const id = params.message.match(/\b(?:q[0-9]{1,20}|[a-f0-9]{20})\b/)?.[0];
  if (!id) return false;
  const buyer = buyerRef(db, caller);
  if (params.message === quoteNotice(id)) {
    return !!db
      .prepare(
        `SELECT 1 FROM quote_targets t JOIN quote_requests r ON r.id=t.request_id
      JOIN vendors v ON v.id=t.vendor_id WHERE t.vendor_id=? AND v.agent_id=? AND r.buyer_ref=?
      AND r.id=? AND r.status='open' AND r.deadline_at>?`,
      )
      .get(actor.vendor_id, params.agentId, buyer, id, now);
  }
  if (params.message === holdNotice(id)) {
    return !!db
      .prepare(
        `SELECT 1 FROM holds h JOIN vendors v ON v.id=h.vendor_id
      WHERE h.vendor_id=? AND v.agent_id=? AND h.buyer_ref=? AND h.id=? AND h.status='pending' AND h.expires_at>?`,
      )
      .get(actor.vendor_id, params.agentId, buyer, id, now);
  }
  return false;
}
