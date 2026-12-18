import { execFile, spawn } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { settings } from "./config.js";
import { openDb } from "../plugins/cornerclaw/src/db.js";
import { seed } from "./fixtures.js";

const run = promisify(execFile);
const cli = resolve("node_modules/openclaw/openclaw.mjs");

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Cannot reserve a loopback port");
  await new Promise<void>((done) => server.close(() => done()));
  return address.port;
}

type ContentBlock = {
  type: string;
  text?: string;
  name?: string;
  arguments?: Record<string, unknown>;
};
type Message = {
  role: string;
  content: string | ContentBlock[];
  toolName?: string;
};
function textOf(message: Message) {
  return typeof message.content === "string"
    ? message.content
    : message.content
        .filter((x) => x.type === "text")
        .map((x) => x.text)
        .join("\n");
}
export async function testGateway(options: { silentShop?: boolean } = {}) {
  const { template, plugin } = settings();
  const port = await freePort();
  const state = mkdtempSync(resolve(".openclaw-e2e-"));
  if (options.silentShop) {
    // The third shop can receive the real notification but cannot submit a quote.
    const offline = template.agents.entries["vendor-phonehub"];
    offline.workspace = join(state, "offline-phonehub");
    mkdirSync(offline.workspace);
    writeFileSync(
      join(offline.workspace, "AGENTS.md"),
      "You are PhoneHub Electronics in offline mode. Leave incoming requests unanswered. Finish immediately with NO_REPLY.",
    );
    offline.skills = [];
    offline.tools = { deny: ["*"], agentToAgent: { send: [] } };
  }
  const config = join(state, "config.json");
  const token = randomBytes(32).toString("hex");
  template.gateway.port = port;
  template.gateway.auth.token = token;
  plugin.dbPath = join(state, "demo.db");
  const db = openDb(plugin.dbPath);
  seed(db, plugin.currency);
  // Keep the integration fixture independent of the tester's local hour.
  db.exec("UPDATE vendors SET open_hours='00:00-00:00'");
  writeFileSync(config, JSON.stringify(template), { mode: 0o600 });
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    OPENCLAW_CONFIG_PATH: config,
    OPENCLAW_STATE_DIR: state,
    OPENCLAW_DISABLE_BONJOUR: "1",
    NO_COLOR: "1",
    TZ: "Asia/Kolkata",
    ...(process.env.MODEL_API_KEY
      ? { MODEL_API_KEY: process.env.MODEL_API_KEY }
      : {}),
  };
  const args = ["--profile", "hackathon"];
  const child = spawn(process.execPath, [cli, ...args, "gateway", "run"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  const record = (chunk: Buffer) => {
    log = (log + chunk.toString().replaceAll(token, "[token]")).slice(-18000);
  };
  child.stdout.on("data", record);
  child.stderr.on("data", record);
  async function rpc(method: string, params: object = {}, timeout = 10000) {
    const ownerChat =
      method === "chat.send" &&
      "sessionKey" in params &&
      String(params.sessionKey).startsWith("agent:vendor-");
    // A full-resolution photo exceeds the OS argument limit for --params.
    // Use the CLI's RPC helper with the same isolated Gateway and chat scopes.
    if (method === "chat.send" && "attachments" in params) {
      const { callGatewayFromCli } =
        await import("openclaw/plugin-sdk/gateway-runtime");
      return callGatewayFromCli(
        method,
        {
          url: `ws://127.0.0.1:${port}`,
          token,
          json: true,
          timeout: String(timeout),
        },
        params,
        {
          sharedStateMode: "read-only",
          deviceIdentity: null,
          ...(ownerChat ? { scopes: ["operator.admin"] } : {}),
        },
      );
    }
    const { stdout } = await run(
      process.execPath,
      [
        cli,
        ...args,
        "gateway",
        "call",
        method,
        ...(ownerChat ? ["--admin"] : []),
        "--json",
        "--timeout",
        String(timeout),
        "--params",
        JSON.stringify(params),
      ],
      { env, timeout: timeout + 6000, maxBuffer: 4 * 1024 * 1024 },
    );
    return JSON.parse(stdout);
  }
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill("SIGTERM");
      const fallback = setTimeout(() => child.kill("SIGKILL"), 6500);
      await exit;
      clearTimeout(fallback);
    }
    db.close();
    if (process.env.CORNERCLAW_KEEP_TEST === "1") {
      writeFileSync(join(state, "gateway.log"), log, { mode: 0o600 });
      console.log("Private test state retained at", state);
    } else rmSync(state, { recursive: true, force: true });
  }
  async function chat(
    sessionKey: string,
    message: string,
    attachments?: object[],
  ) {
    const start = Date.now();
    const ack = await rpc("chat.send", {
      sessionKey,
      message,
      ...(attachments ? { attachments } : {}),
      idempotencyKey: randomUUID(),
      timeoutMs: 110000,
    });
    if (!ack.runId) throw Error("Gateway did not admit the chat turn");
    const result = await rpc(
      "agent.wait",
      { runId: ack.runId, timeoutMs: 110000 },
      115000,
    );
    const history = await rpc("chat.history", { sessionKey, limit: 40 });
    if (process.env.CORNERCLAW_KEEP_TEST === "1")
      writeFileSync(
        join(state, "history-" + ack.runId + ".json"),
        JSON.stringify(history, null, 2),
        { mode: 0o600 },
      );
    if (result.status !== "ok")
      throw Error("Gateway turn " + result.status + " " + (result.error ?? ""));
    const messages = history.messages as Message[];
    const turn = messages.slice(
      messages.findLastIndex((x) => x.role === "user"),
    );
    const reply = turn.findLast((x) => x.role === "assistant");
    if (!reply || !textOf(reply))
      throw Error("No assistant text in WebChat history");
    const calls = turn.flatMap((m) =>
      m.role === "assistant" && Array.isArray(m.content)
        ? m.content.filter((x) => x.type === "toolCall")
        : [],
    );
    const results = turn.filter((m) => m.role === "toolResult");
    return {
      text: textOf(reply),
      calls,
      results,
      elapsed: (Date.now() - start) / 1000,
    };
  }
  try {
    const deadline = Date.now() + 45000;
    while (true) {
      if (child.exitCode !== null || Date.now() > deadline)
        throw Error("Gateway did not start. " + log.slice(-1600));
      const ok = await fetch("http://127.0.0.1:" + port + "/readyz", {
        signal: AbortSignal.timeout(1000),
      })
        .then((r) => r.ok)
        .catch(() => false);
      if (ok) break;
      await delay(300);
    }
    await rpc("health");
    return { rpc, chat, stop, db, state };
  } catch (error) {
    await stop();
    throw error;
  }
}
