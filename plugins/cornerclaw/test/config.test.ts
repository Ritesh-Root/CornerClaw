import { expect, test } from "vitest";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { settings } from "../../../scripts/config.js";
import {
  freshnessMessage,
  freshnessPlan,
  freshnessZone,
} from "../../../scripts/freshness.js";
import { tools, type Name } from "../src/index.js";
import { fixture } from "./fixture.js";

test("morning jobs use distinct India time slots beyond the model timeout", () => {
  const { template } = settings();
  const shops = Object.keys(template.agents.entries).filter((id) =>
    id.startsWith("vendor-"),
  );
  const slots = shops.map((shop, i) => {
    const { args } = freshnessPlan(shop, i, []);
    expect(args[0]).toBe("add");
    expect(args[args.indexOf("--tz") + 1]).toBe("Asia/Kolkata");
    expect(args).toContain("--no-deliver");
    return args[args.indexOf("--cron") + 1];
  });
  expect(slots).toEqual([
    "0 9 * * *",
    "2 9 * * *",
    "4 9 * * *",
    "6 9 * * *",
    "8 9 * * *",
  ]);
  expect(template.agents.defaults.timeoutSeconds).toBeLessThan(120);
});

test("schedule migration keeps job IDs and preserves custom settings", () => {
  const job = {
    id: "old-job",
    declarationKey: "freshness-threads",
    agentId: "vendor-threads",
    sessionTarget: "session:agent:vendor-threads:main",
    schedule: { kind: "cron", expr: "0 9 * * *", tz: freshnessZone },
    payload: { message: freshnessMessage },
    delivery: { mode: "none" },
  };
  const plan = () => freshnessPlan("vendor-threads", 3, [job]).args;
  expect(plan()).toEqual([
    "edit",
    "old-job",
    "--cron",
    "6 9 * * *",
    "--tz",
    "Asia/Kolkata",
  ]);
  job.schedule.expr = "6 9 * * *";
  expect(plan()).toEqual([]);
  job.schedule.expr = "30 10 * * *";
  expect(plan()).toEqual([]);
  job.schedule.expr = "0 9 * * *";
  job.payload.message = "custom";
  expect(plan()).toEqual([]);
});

test("six workspace identities match the seeded registry and each loads one first-party skill", () => {
  const { db } = fixture();
  const { template, plugin } = settings();
  const { entries, defaults } = template.agents;
  const ids = Object.keys(entries).sort();
  expect(ids).toHaveLength(6);
  expect(ids).toEqual(Object.keys(plugin.roleMap).sort());
  expect(
    new Set(
      Object.values(entries).map((e) =>
        realpathSync((e as { workspace: string }).workspace),
      ),
    ).size,
  ).toBe(6);
  expect(defaults.systemAgent.agentId).toBe("buyer");
  expect(defaults.skills).toEqual([]);
  for (const id of ids) {
    const role = plugin.roleMap[id];
    if (role.role === "vendor") {
      expect(
        db
          .prepare("SELECT agent_id FROM vendors WHERE id=?")
          .pluck()
          .get(role.vendor_id),
      ).toBe(id);
    }
    const expected = "cornerclaw-" + role.role;
    expect(entries[id].skills).toEqual([expected]);
    const persona = readFileSync(
      join(entries[id].workspace, "AGENTS.md"),
      "utf8",
    );
    expect(persona).toContain(expected);
    const text = readFileSync(
      join(template.skills.load.extraDirs[0], expected, "SKILL.md"),
      "utf8",
    );
    expect(text).toContain("name: " + expected + "\n");
    expect(text).toContain("description: ");
  }
});
test("policy permits only buyer-to-shop sends and confines the model to its role", () => {
  const { template } = settings();
  const { entries } = template.agents;
  const ids = Object.keys(entries).sort();
  expect(template.gateway.bind).toBe("loopback");
  expect(template.gateway.auth.mode).toBe("token");
  expect(template.session.dmScope).toBe("per-account-channel-peer");
  expect(template.tools.sessions.visibility).toBe("self");
  expect(template.tools.agentToAgent.enabled).toBe(true);
  expect([...template.tools.agentToAgent.allow].sort()).toEqual(ids);
  for (const id of ids) {
    const policy = entries[id].tools;
    // Shops never send: a shop message would steer the shopper's run.
    const targets = id === "buyer" ? ids.filter((x) => x !== id) : [];
    expect([...policy.agentToAgent.send].sort()).toEqual(targets);
    const allowed = Object.keys(tools).filter((n) =>
      (id === "buyer" ? ["buyer"] : ["owner", "owner_read", "vendor"]).includes(
        tools[n as Name].access,
      ),
    );
    expect([...policy.allow].sort()).toEqual(
      [
        ...allowed,
        "skills_read",
        ...(id === "buyer" ? ["sessions_send"] : []),
      ].sort(),
    );
  }
});

test("custom endpoints use secret references independently of vision and reject embedded credentials", () => {
  const options = {
    MODEL_PROVIDER: "openai-compatible",
    MODEL_ID: "fixture",
    MODEL_BASE_URL: "https://models.example.org/v1",
  };
  const { template } = settings({ ...options, MODEL_API_KEY: "fixture-only" });
  expect(template.models.providers["cornerclaw-api"].apiKey).toEqual({
    source: "env",
    provider: "default",
    id: "MODEL_API_KEY",
  });
  expect(JSON.stringify(template)).not.toContain("fixture-only");
  expect(template.models.providers["cornerclaw-api"].models[0].input).toEqual([
    "text",
  ]);
  expect(
    settings({ ...options, MODEL_VISION: "true" }).template.models.providers[
      "cornerclaw-api"
    ].models[0].input,
  ).toEqual(["text", "image"]);
  for (const endpoint of [
    "http://models.example.org",
    "https://test@example.org",
    "https://example.org/?key=bad",
  ]) {
    expect(() => settings({ ...options, MODEL_BASE_URL: endpoint })).toThrow();
  }
});
