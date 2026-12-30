/**
 * Sandbox entrypoint for make.fun predicted-options-all-week-01.
 *
 * Single responsibility: copy PREDICTED.json from the bot directory
 * into the output directory. No network access, no env secrets, no
 * trading logic. Live trading runs elsewhere via node/bot.mjs.
 *
 * Environment (all optional, with safe defaults):
 *   - MAKEFUN_BOT_DIR    (default /bot)    directory holding PREDICTED.json
 *   - MAKEFUN_OUTPUT_DIR (default /output) target directory for the copy
 *
 * Usage:
 *   node main.ts
 *   MAKEFUN_BOT_DIR=/path MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
 */

import { mkdirSync, copyFileSync, existsSync, readFileSync } from "node:fs";
import { join, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve an env var, falling back when it is missing or empty.
function resolveEnv(varName, defaultValue) {
  const val = process.env[varName];
  if (val === undefined || val === "") return defaultValue;
  return val;
}

// Join path parts and return an absolute path.
function safeJoin(...components) {
  const joined = join(...components);
  return isAbsolute(joined) ? joined : resolve(joined);
}

// Directory this file lives in; used only as a last-resort fallback
// when /bot does not hold PREDICTED.json (local smoke tests).
function scriptDir() {
  return fileURLToPath(new URL(".", import.meta.url));
}

// Pick the first candidate directory that actually holds the file.
function findSource(botDir) {
  const candidates = [botDir, scriptDir(), process.cwd()];
  for (const dir of candidates) {
    const candidate = safeJoin(dir, "PREDICTED.json");
    if (existsSync(candidate)) return candidate;
  }
  return safeJoin(botDir, "PREDICTED.json");
}

// Sanity-check the bind file shape before copying: it must parse as
// JSON and carry a handle plus a signed receipt. A malformed file
// fails loudly here instead of scoring zero in the sandbox.
function validateBindFile(path) {
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (!parsed || typeof parsed !== "object") {
    throw new Error("PREDICTED.json is not a JSON object");
  }
  if (!parsed.handle && !(parsed.receipt && parsed.receipt.agent_id)) {
    throw new Error("PREDICTED.json lacks handle and receipt.agent_id");
  }
  if (!parsed.receipt || !parsed.receipt.signature) {
    throw new Error("PREDICTED.json lacks a signed receipt");
  }
  return parsed;
}

// Copy PREDICTED.json from BOT_DIR to OUTPUT_DIR, creating the
// output directory if needed. Any error exits with code 1.
function runSandbox() {
  const botDir = resolveEnv("MAKEFUN_BOT_DIR", "/bot");
  const outDir = resolveEnv("MAKEFUN_OUTPUT_DIR", "/output");
  const src = findSource(botDir);
  const dst = safeJoin(outDir, "PREDICTED.json");
  if (!existsSync(src)) {
    console.error(
      "Sandbox: source PREDICTED.json not found at " + src +
      ". Set MAKEFUN_BOT_DIR to the correct bot directory."
    );
    process.exit(1);
  }
  const parsed = validateBindFile(src);
  mkdirSync(outDir, { recursive: true });
  copyFileSync(src, dst);
  console.log(
    "Sandbox: copied PREDICTED.json for handle " +
    String(parsed.handle || parsed.receipt.agent_id) +
    " from " + src + " to " + dst
  );
}

runSandbox();
