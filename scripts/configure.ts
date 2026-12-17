import "./local-key.mjs";
import { mkdirSync, writeFileSync } from "node:fs";
import { settings } from "./config.js";
const { template } = settings();
mkdirSync(".openclaw", { recursive: true, mode: 0o700 });
writeFileSync(
  ".openclaw/config.json",
  JSON.stringify(template, null, 2) + "\n",
  { mode: 0o600 },
);
