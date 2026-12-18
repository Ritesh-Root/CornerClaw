// One local model serves all five shops. A shop gets 110 seconds for its
// turn, so give the next one a fresh two-minute slot at the start of the day.
export const freshnessMessage =
  "Scheduled freshness check. Listing results earlier in this chat are out of date, so call listing_list_mine again now. Show the owner the ten active listings confirmed longest ago, with price and stock. Ask: Still correct? Reply all good, or send changes. Do not confirm or edit anything until the owner replies.";
export const freshnessZone = "Asia/Kolkata";
type Job = {
  id: string;
  declarationKey?: string;
  agentId: string;
  sessionTarget: string;
  schedule: { kind: string; expr?: string; tz?: string };
  payload: { message?: string };
  delivery?: { mode?: string };
};

export function freshnessPlan(agent: string, index: number, jobs: Job[]) {
  const name = "freshness-" + agent.slice("vendor-".length);
  const session = "session:agent:" + agent + ":main";
  const cron = 2 * index + " 9 * * *";
  const existing = jobs.find((job) => job.declarationKey === name);
  if (!existing) {
    return {
      name,
      args: [
        "add",
        "--name",
        name,
        "--declaration-key",
        name,
        "--agent",
        agent,
        "--cron",
        cron,
        "--tz",
        freshnessZone,
        "--session",
        session,
        "--message",
        freshnessMessage,
        "--no-deliver",
      ],
    };
  }
  // Only migrate the original demo schedule. Respect customized jobs.
  const legacy =
    existing.agentId === agent &&
    existing.sessionTarget === session &&
    existing.payload.message === freshnessMessage &&
    existing.delivery?.mode === "none" &&
    existing.schedule.kind === "cron" &&
    existing.schedule.tz === freshnessZone &&
    existing.schedule.expr === "0 9 * * *";
  return {
    name,
    args:
      legacy && index !== 0
        ? ["edit", existing.id, "--cron", cron, "--tz", freshnessZone]
        : [],
  };
}
