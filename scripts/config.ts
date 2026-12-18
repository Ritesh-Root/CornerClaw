import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Config } from "../plugins/cornerclaw/src/identity.js";
export function settings(env: NodeJS.ProcessEnv = process.env) {
  const template = JSON.parse(
    readFileSync(
      new URL("../config/openclaw.config.example.json", import.meta.url),
      "utf8",
    ),
  );
  const plugin: Config = template.plugins.entries.cornerclaw.config;
  plugin.dbPath = resolve(env.CORNERCLAW_DB_PATH || plugin.dbPath);
  plugin.currency = env.CORNERCLAW_CURRENCY || plugin.currency;
  if (!["INR", "USD"].includes(plugin.currency))
    throw new Error("Expected INR or USD");
  template.plugins.load.paths = [resolve("plugins/cornerclaw")];
  for (const entry of Object.values(template.agents.entries) as {
    workspace: string;
  }[]) {
    entry.workspace = resolve(entry.workspace);
  }
  template.skills.load.extraDirs = [resolve("skills")];
  // Keep model secrets as runtime references rather than writing keys to config files.
  const provider = template.models.providers["cornerclaw-local"];
  const endpoint = env.MODEL_BASE_URL;
  const model = env.MODEL_ID;
  if (env.MODEL_PROVIDER && env.MODEL_PROVIDER !== "cornerclaw-local") {
    if (env.MODEL_PROVIDER !== "openai-compatible" || !endpoint || !model)
      throw new Error(
        "Use MODEL_PROVIDER=openai-compatible with MODEL_BASE_URL and MODEL_ID.",
      );
    const url = new URL(endpoint);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" &&
        !(
          url.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
        ))
    )
      throw new Error(
        "Choose an HTTPS or local model endpoint without credentials in the URL.",
      );
    provider.baseUrl = endpoint;
    provider.models[0].id = model;
    provider.models[0].name = model;
    provider.apiKey = env.MODEL_API_KEY
      ? {
          source: "env",
          provider: "default",
          id: "MODEL_API_KEY",
        }
      : "local-only";
    provider.models[0].input =
      env.MODEL_VISION === "true" ? ["text", "image"] : ["text"];
    delete template.secrets;
    template.models.providers = { "cornerclaw-api": provider };
    template.agents.defaults.model.primary = "cornerclaw-api/" + model;
  }
  if (template.secrets)
    template.secrets.providers.localmodel.path = resolve(
      ".openclaw-local/model.key",
    );
  return { template, plugin };
}
