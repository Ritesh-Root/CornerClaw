// OpenClaw and the local model server share this file, never a checked-in key.
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
const root = new URL("../.openclaw-local/", import.meta.url);
mkdirSync(root, { recursive: true, mode: 0o700 });
try {
  writeFileSync(new URL("model.key", root), randomBytes(32).toString("hex"), {
    mode: 0o600,
    flag: "wx",
  });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
