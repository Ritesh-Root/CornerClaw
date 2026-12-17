// Register one 09:00 Asia/Kolkata freshness check per shop agent with the
// running Gateway. Each job posts into the shop's main chat, where the owner
// replies "all good" or sends changes. Safe to rerun: declaration keys dedupe.
import { spawnSync } from "node:child_process";
import { settings } from "./config.js";

const { template } = settings();
const shops = Object.keys(template.agents.entries).filter((id) =>
  id.startsWith("vendor-"),
);
const message =
  "Scheduled freshness check. Listing results earlier in this chat are out of date, so call listing_list_mine again now. Show the owner the ten active listings confirmed longest ago, with price and stock. Ask: Still correct? Reply all good, or send changes. Do not confirm or edit anything until the owner replies.";
const failed: string[] = [];
for (const agent of shops) {
  const name = "freshness-" + agent.slice("vendor-".length);
  const result = spawnSync(
    "npm",
    [
      "run",
      "--silent",
      "openclaw",
      "--",
      "automations",
      "add",
      "--name",
      name,
      "--declaration-key",
      name,
      "--agent",
      agent,
      "--cron",
      "0 9 * * *",
      "--tz",
      "Asia/Kolkata",
      "--session",
      "session:agent:" + agent + ":main",
      "--message",
      message,
      "--no-deliver",
      "--json",
    ],
    { encoding: "utf8" },
  );
  if (result.status === 0) console.log("ok", name);
  else
    failed.push(
      name + ": " + (result.stderr || result.stdout).trim().split("\n").at(-1),
    );
}
console.log(
  `freshness jobs: ${shops.length - failed.length} ok, ${failed.length} failed`,
);
for (const f of failed) console.log("  failed", f);
if (failed.length) process.exitCode = 1;
