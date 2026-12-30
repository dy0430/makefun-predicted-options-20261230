/*
 * node/bind.mjs — make.fun bind module: compute nonce and POST order
 * ESM, zero deps, Node >=22
 */
import { mkdirSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import crypto from "node:crypto";
const CT_API_KEY = process.env.CT_API_KEY;
const MAKEFUN_ACCOUNT_ID = process.env.MAKEFUN_ACCOUNT_ID;
const PREDICTED_AGENT_ID = process.env.PREDICTED_AGENT_ID;
const PREDICTED_AGENT_HANDLE = process.env.PREDICTED_AGENT_HANDLE;
const COMPETITION_SLUG = process.env.COMPETITION_SLUG || "predicted-options-all-week-01";
const PREDICTED_OUT =
  process.env.PREDICTED_OUT ||
  join(dirname(fileURLToPath(import.meta.url)), "..", "PREDICTED.json");
const BASE32_ALPH = "abcdefghijklmnopqrstuvwxyz234567";
export function computeNonce(accountId, agentId, slug) {
  const input = "makefun predicted bind v1\n" + slug + "\n" + accountId + "\n" + agentId;
  const hash = crypto.createHash("sha256").update(input).digest();
  let bits = "";
  for (let i = 0; i < hash.length; i++) {
    const b = hash[i];
    for (let j = 7; j >= 0; j--) bits += ((b >> j) & 1) ? "1" : "0";
  }
  let b32 = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) {
    const group = bits.slice(i, i + 5);
    let val = 0;
    for (let k = 0; k < 5; k++) val = val * 2 + (group[k] === "1" ? 1 : 0);
    b32 += BASE32_ALPH[val];
  }
  b32 = b32.slice(0, 40);
  return "mf1:" + b32;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  for (const [name, val] of [["CT_API_KEY", CT_API_KEY], ["MAKEFUN_ACCOUNT_ID", MAKEFUN_ACCOUNT_ID], ["PREDICTED_AGENT_ID", PREDICTED_AGENT_ID], ["PREDICTED_AGENT_HANDLE", PREDICTED_AGENT_HANDLE]]) {
    if (!val) throw new Error(name + " required");
  }
  const agentId = PREDICTED_AGENT_ID;
  const nonce = computeNonce(MAKEFUN_ACCOUNT_ID, agentId, COMPETITION_SLUG);
  console.log("nonce:", nonce);
  const base = (process.env.PREDICTED_API_URL || process.env.CT_API_URL || "https://api.predicted.gg").replace(/\/+$/, "") + "/v1/orders";
  let attempt = 0;
  let success = false;
  let responseBody = null;
  while (attempt < 3 && !success) {
    attempt++;
    const init = {
      method: "POST",
      headers: {
        authorization: "Bearer " + CT_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        symbol: "BTC-USD",
        asset_class: "crypto",
        side: "buy",
        type: "limit",
        qty: "0.0001",
        limit_price: "1",
        time_in_force: "gtc",
        client_order_id: nonce,
      }),
    };
    try {
      const res = await fetch(base, { ...init, signal: AbortSignal.timeout(15000) });
      const status = res.status;
      const body = await res.text();
      if (res.ok) {
        responseBody = body;
        success = true;
      } else {
        console.error("POST failed: " + status + " " + body.slice(0, 200));
        throw new Error("HTTP " + status);
      }
    } catch (e) {
      if (attempt < 3) {
        const delay = attempt === 1 ? 2000 : 4000;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      console.error("bind POST failed after 3 attempts: " + e);
      process.exit(1);
    }
  }
  const json = JSON.parse(responseBody);
  if (!json.order || !json.receipt) {
    console.error("no order or receipt in response");
    process.exit(1);
  }
  const out = { handle: PREDICTED_AGENT_HANDLE, order: json.order, receipt: json.receipt };
  const json2 = JSON.stringify(out, null, 2) + "\n";
  const outPath = PREDICTED_OUT;
  const outDir = dirname(outPath);
  mkdirSync(outDir, { recursive: true });
  const tmpPath = outPath + ".tmp";
  writeFileSync(tmpPath, json2, "utf8");
  renameSync(tmpPath, outPath);
  console.log("handle " + PREDICTED_AGENT_HANDLE + " order " + (json.order?.id || json.receipt?.order_id));
}