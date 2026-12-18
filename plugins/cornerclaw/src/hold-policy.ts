import type { Caller } from "./identity.js";
import type { Static } from "typebox";
import type { holdSchema } from "./tools/holds.js";

type Selection = Static<typeof holdSchema>;
type Turn = Pick<
  Caller,
  "sessionKey" | "agentId" | "runId" | "inputProvenance"
>;
type Receipt = {
  agent_id: string;
  notification: string;
  item: Selection;
  attempted?: boolean;
  queued?: boolean;
};

// Only the host's current input can select a previously ranked offer. Strings
// in assistant messages, tool payloads and quoted shop notes are never consent.
export function selectedHold(
  prompt: string,
  messages: unknown[],
): Selection | undefined {
  // A selection is a short command. Do not scan pasted notes or transcripts.
  if (prompt.length > 160) return;
  const command = prompt
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "")
    .replace(
      /[,!. ]+(?:and )?(?:please )?(?:(?:send|show|give)(?: me)? )?(?:directions|the map|a map)$/,
      "",
    )
    .replace(/[,! ]+please$/, "");
  // The verb is required: a bare "1" may be a directions or info request.
  const match = command.match(
    /^(?:please )?(?:hold|reserve) (?:option |number |item |#)?([1-3])(?: [x×] ?([1-9]\d{0,5}))?(?: for ([1-9]\d?) (?:minutes?|mins?))?$/,
  );
  if (!match) return;
  const latest = messages.findLast(
    (m): m is Message =>
      !!m &&
      typeof m === "object" &&
      "role" in m &&
      m.role === "toolResult" &&
      "toolName" in m &&
      [
        "search_nearby",
        "quote_request_create",
        "quote_collect",
        "hold_item",
      ].includes(String(m.toolName)),
  );
  if (latest?.toolName !== "quote_collect") return;
  const offers = payload(latest);
  if (
    offers?.ok !== true ||
    offers.kind !== "product" ||
    !offers.complete ||
    !Array.isArray(offers.top)
  )
    return;
  const item = offers.top[Number(match[1]) - 1];
  if (typeof item?.listing_id !== "string") return;
  return {
    listing_id: item.listing_id,
    qty: Number(match[2] ?? 1),
    minutes: Number(match[3] ?? 15),
  };
}

// Keep only a validated selection in memory for one invocation of this agent.
// Missing context, history loss, peer input and expired run state all fail closed.
export class HoldSelections {
  private readonly current = new Map<
    string,
    { session: string; agent: string; item: Selection; receipt?: Receipt }
  >();
  begin(ctx: Turn, prompt: string, messages: unknown[]) {
    this.end(ctx);
    if (
      !ctx.runId ||
      !ctx.agentId ||
      !ctx.sessionKey ||
      (ctx.inputProvenance && ctx.inputProvenance.kind !== "external_user")
    )
      return;
    const item = selectedHold(prompt, messages);
    if (!item) return;
    if (this.current.size >= 100) this.current.clear();
    this.current.set(ctx.runId, {
      session: ctx.sessionKey,
      agent: ctx.agentId,
      item,
    });
  }
  private active(ctx: Turn) {
    const saved = ctx.runId ? this.current.get(ctx.runId) : undefined;
    if (
      saved &&
      saved.session === ctx.sessionKey &&
      saved.agent === ctx.agentId &&
      (!ctx.inputProvenance || ctx.inputProvenance.kind === "external_user")
    )
      return saved;
  }
  permits(ctx: Turn, request: Selection) {
    const saved = this.active(ctx);
    return (
      !!saved &&
      saved.item.listing_id === request.listing_id &&
      saved.item.qty === (request.qty ?? 1) &&
      saved.item.minutes === (request.minutes ?? 15)
    );
  }
  // The host supplies the original selection for an idempotent receipt read.
  remember(
    ctx: Turn,
    { agent_id, notification }: Pick<Receipt, "agent_id" | "notification">,
  ) {
    const saved = this.active(ctx);
    if (saved && !saved.receipt)
      saved.receipt = { agent_id, notification, item: saved.item };
  }
  selectionFor(ctx: Turn, target: unknown, message: unknown) {
    const receipt = this.receiptFor(ctx);
    if (
      receipt &&
      receipt.agent_id === target &&
      receipt.notification === message
    )
      return receipt.item;
  }
  receiptFor(ctx: Turn) {
    return this.active(ctx)?.receipt;
  }
  markQueued(ctx: Turn, target: unknown, message: unknown) {
    const saved = this.active(ctx);
    if (saved?.receipt?.attempted && this.selectionFor(ctx, target, message))
      saved.receipt.queued = true;
  }
  end(ctx: Turn) {
    if (ctx.runId) this.current.delete(ctx.runId);
  }
}

// Inspect only the current turn's structured tool results. Never replay chat text
// or a vendor-supplied field as an instruction, even in a revision request.
type Message = { role?: string; toolName?: string; content?: unknown };
function payload(message: Message) {
  if (!Array.isArray(message.content)) return;
  const text = message.content.find((x) => x?.type === "text")?.text;
  if (typeof text !== "string") return;
  try {
    return JSON.parse(text);
  } catch {
    return;
  }
}
export function checkHold(
  messages: unknown[] | undefined,
  answer: string | undefined,
) {
  if (!messages?.length) return;
  const turn = messages.filter(
    (m): m is Message => !!m && typeof m === "object" && "role" in m,
  );
  const current = turn.slice(turn.findLastIndex((m) => m.role === "user") + 1);
  const index = current.findLastIndex(
    (m) => m.role === "toolResult" && m.toolName === "hold_item",
  );
  if (index < 0) return;
  const hold = payload(current[index]);
  if (!hold?.ok || hold.status !== "pending") return;
  // The receipt read follows the send and has its own direct reply.
  if (hold.complete === true) return;
  const sent = current.slice(index + 1).some((m) => {
    if (m.role !== "toolResult" || m.toolName !== "sessions_send") return false;
    const data = payload(m);
    return (
      data?.notification_queued === true &&
      data.sessionKey === "agent:" + hold.agent_id + ":main"
    );
  });
  const correct =
    answer?.includes(hold.directions_url) &&
    /pending|awaiting|waiting for/i.test(answer) &&
    !/(?:hold|reservation) (?:is )?(?:confirmed|accepted)/i.test(answer);
  if (sent && correct) return;
  const instruction = sent
    ? "The shop has been notified. Do not send again."
    : "First call sessions_send using agentId from hold_item.agent_id, message exactly from hold_item.notification and timeoutSeconds 0. If sending fails, disclose that.";
  return {
    action: "revise" as const,
    reason: "The existing hold needs a pending status and complete handoff.",
    retry: {
      instruction:
        instruction +
        " Use the identical hold_item arguments to show the pending receipt and directions. Never reserve another product. The owner has not approved this hold.",
      idempotencyKey: "cornerclaw-hold-handoff",
      maxAttempts: 1,
    },
  };
}
