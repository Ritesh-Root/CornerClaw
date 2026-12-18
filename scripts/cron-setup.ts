// Run against this project's Gateway. Jobs post into their own local shop
// sessions. Existing demo jobs keep their identifiers and run history.
import { spawnSync } from "node:child_process";
import { settings } from "./config.js";
import { freshnessPlan } from "./freshness.js";

const { template } = settings();
const shops = Object.keys(template.agents.entries).filter((id) =>
  id.startsWith("vendor-"),
);
function run(...args: string[]) {
  return spawnSync(
    "npm",
    ["run", "--silent", "openclaw", "--", "automations", ...args, "--json"],
    { encoding: "utf8" },
  );
}
// --all includes disabled jobs, so a paused job is edited, not re-added.
const current = run("list", "--all");
if (current.status !== 0)
  throw Error("Cannot list freshness jobs. Is the project Gateway running?");
const { jobs } = JSON.parse(current.stdout);
const plans = shops.map((agent, index) => freshnessPlan(agent, index, jobs));
if (
  process.argv.includes("--existing-only") &&
  plans.some((plan) => plan.args[0] === "add")
)
  throw Error("Missing demo job. No schedules changed.");
const failed: string[] = [];
for (const { name, args } of plans) {
  if (!args.length) {
    console.log("unchanged", name);
    continue;
  }
  const result = run(...args);
  if (result.status === 0) console.log("ok", name);
  else
    failed.push(
      name + " " + (result.stderr || result.stdout).trim().split("\n").at(-1),
    );
}
console.log(
  `freshness jobs: ${shops.length - failed.length} ok, ${failed.length} failed`,
);
for (const f of failed) console.log("  failed", f);
if (failed.length) process.exitCode = 1;
