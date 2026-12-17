import { expect, test } from "vitest";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { settings } from "../../../scripts/config.js";
import { tools, type Name } from "../src/index.js";
import { fixture } from "./fixture.js";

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
    const expected = "bazaar-" + role.role;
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
test("policy permits only buyer-shop sends and confines the model to its role", () => {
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
    const targets = id === "buyer" ? ids.filter((x) => x !== id) : ["buyer"];
    expect([...policy.agentToAgent.send].sort()).toEqual(targets);
    const allowed = Object.keys(tools).filter((n) =>
      (id === "buyer" ? ["buyer"] : ["owner", "owner_read", "vendor"]).includes(
        tools[n as Name].access,
      ),
    );
    expect([...policy.allow].sort()).toEqual(
      [...allowed, "skills_read", "sessions_send"].sort(),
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
  expect(template.models.providers["bazaar-api"].apiKey).toEqual({
    source: "env",
    provider: "default",
    id: "MODEL_API_KEY",
  });
  expect(JSON.stringify(template)).not.toContain("fixture-only");
  expect(template.models.providers["bazaar-api"].models[0].input).toEqual([
    "text",
  ]);
  expect(
    settings({ ...options, MODEL_VISION: "true" }).template.models.providers[
      "bazaar-api"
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
