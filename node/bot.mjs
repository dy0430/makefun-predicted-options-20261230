/*
 * node/bot.mjs — make.fun predicted-options-all-week-01 bot
 * ESM, zero deps, Node >=22
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";
import { URL, fileURLToPath } from "node:url";
const CT_API_KEY = process.env.CT_API_KEY;
if (!CT_API_KEY) throw new Error("CT_API_KEY required");
const RACE_COMMIT8 = process.env.RACE_COMMIT8;
if (!RACE_COMMIT8 || RACE_COMMIT8.length !== 8 || !/^[0-9a-f]{8}$/.test(RACE_COMMIT8)) throw new Error("RACE_COMMIT8 required, exactly 8 lowercase hex");
const ONCE = "ONCE" in process.env;
const DRY_RUN = "DRY_RUN" in process.env;
const POLL_INTERVAL_SEC = Number(process.env.POLL_INTERVAL_SEC || "60");
const BOT_STATE_PATH = process.env.BOT_STATE_PATH;
const PREDICTED_API_BASE = process.env.CT_API_URL || process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const UNDERLYINGS = [
  { name: "BTC", pair: "BTC/USD", call: "BTC_USDC-29JAN27-50000-C", put: "BTC_USDC-29JAN27-45000-P", step: 0.01, decimals: 2 },
  { name: "ETH", pair: "ETH/USD", call: "ETH_USDC-29JAN27-1600-C", put: "ETH_USDC-29JAN27-1600-P", step: 0.1, decimals: 1 },
];
const TARGET_FRAC = 0.01;
const MIN_INTERVAL_MS = 240000;
const MAX_ORDERS_DAY = 16;
const ROTATE_MS = 5 * 3600000;
const BOT_SCRIPT_URL = import.meta.url;
const BOT_SCRIPT_DIR = dirname(fileURLToPath(BOT_SCRIPT_URL));
const DEFAULT_STATE_PATH = join(BOT_SCRIPT_DIR, ".bot-state.json");
const STATE_PATH = BOT_STATE_PATH || DEFAULT_STATE_PATH;
function stateFileDir() {
  try { mkdirSync(dirname(STATE_PATH), { recursive: true }); } catch {}
}
function loadState() {
  stateFileDir();
  try {
    const data = readFileSync(STATE_PATH, "utf8");
    const obj = JSON.parse(data);
    return {
      seq: obj.seq ?? 0,
      accepted: obj.accepted ?? 0,
      history: { BTC: Array.isArray(obj.history?.BTC) ? obj.history.BTC : [], ETH: Array.isArray(obj.history?.ETH) ? obj.history.ETH : [] },
      dayKey: obj.dayKey || "",
      dayStartEquity: obj.dayStartEquity ?? 0,
      haltedDay: obj.haltedDay || "",
      lastOrderAt: obj.lastOrderAt ?? 0,
      ordersDay: obj.ordersDay || "",
      ordersToday: obj.ordersToday ?? 0,
      cooldownUntil: obj.cooldownUntil || {},
      heldSince: obj.heldSince || {},
      usDone: obj.usDone ?? false,
      usAttempts: obj.usAttempts ?? 0,
      usCooldownUntil: obj.usCooldownUntil ?? 0,
    };
  } catch {
    return {
      seq: 0, accepted: 0, history: { BTC: [], ETH: [] },
      dayKey: "", dayStartEquity: 0, haltedDay: "",
      lastOrderAt: 0, ordersDay: "", ordersToday: 0,
      cooldownUntil: {}, heldSince: {},
      usDone: false, usAttempts: 0, usCooldownUntil: 0,
    };
  }
}
function saveState(state) {
  stateFileDir();
  const tmp = STATE_PATH + ".tmp";
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
  renameSync(tmp, STATE_PATH);
}
function log(msg) {
  console.log(new Date().toISOString() + " " + msg);
}
function rateLimited(state) {
  // Reserve 1 daily order slot for the required SPY (NYSE grid) leg until it
  // fills: crypto legs cap at MAX_ORDERS_DAY-1 while !usDone. The SPY leg
  // itself is exempt from the daily cap (see tick), so it can still go even
  // if crypto already ate the full cap earlier that UTC day.
  const cryptoCap = state.usDone ? MAX_ORDERS_DAY : MAX_ORDERS_DAY - 1;
  return Date.now() - state.lastOrderAt < MIN_INTERVAL_MS || state.ordersToday >= cryptoCap;
}
function utcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}
function placeOrder(state, symbol, side, qtyText) {
  if (DRY_RUN) {
    log("DRY_RUN would " + side + " " + qtyText + " " + symbol);
    return true;
  }
  state.seq += 1;
  const client_order_id = "mf1." + RACE_COMMIT8 + "." + state.seq;
  saveState(state);
  const orderInit = {
    method: "POST",
    headers: {
      authorization: "Bearer " + CT_API_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      client_order_id,
      symbol,
      asset_class: "option",
      side,
      type: "market",
      qty: qtyText,
      time_in_force: "day",
    }),
  };
  return api("/v1/orders", orderInit).then((result) => {
    const { status, text, json } = result;
    if (status >= 200 && status < 300) {
      state.accepted += 1;
      state.ordersToday += 1;
      state.lastOrderAt = Date.now();
      log("order " + client_order_id + " " + side + " " + qtyText + " " + symbol);
      return true;
    }
    log("order refused " + status + " " + text.slice(0, 200));
    if (text.includes("close_only")) {
      state.cooldownUntil[symbol] = Date.now() + 86400000;
    }
    return false;
  });
}
function nySessionOpen() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const day = parts.find((p) => p.type === "weekday")?.value;
  const hour = parseInt(parts.find((p) => p.type === "hour")?.value || "0", 10);
  const minute = parseInt(parts.find((p) => p.type === "minute")?.value || "0", 10);
  const month = parts.find((p) => p.type === "month")?.value;
  const dom = parts.find((p) => p.type === "day")?.value;
  if (month === "01" && dom === "01") return false;
  if (day && !["Mon", "Tue", "Wed", "Thu", "Fri"].includes(day.slice(0, 3))) return false;
  if (hour < 9 || hour >= 16) return false;
  if (hour === 9 && minute < 30) return false;
  return true;
}
async function spySymbol(state) {
  try {
    const result = await publicJson(
      "https://query1.finance.yahoo.com/v8/finance/chart/SPY?interval=1d&range=1d",
      { headers: { "user-agent": "Mozilla/5.0" } }
    );
    const price = result.chart.result[0].meta.regularMarketPrice;
    const strike =
      Math.round(price) + [0, 5, -5, 10, -10][state.usAttempts % 5];
    return "SPY270115C" + String(strike * 1000).padStart(8, "0");
  } catch (e) {
    return "SPY270115C00735000";
  }
}
async function deribitQuote(symbol) {
  const url = "https://www.deribit.com/api/v2/public/ticker?instrument_name=" + encodeURIComponent(symbol);
  const result = await publicJson(url);
  const r = result.result;
  const bid = Number(r.best_bid_price);
  const ask = Number(r.best_ask_price);
  const mark = Number(r.mark_price);
  const premium = bid > 0 && ask > 0 ? (bid + ask) / 2 : mark;
  const spread = bid > 0 && ask > 0 && premium > 0 ? (ask - bid) / premium : 0;
  return { bid, ask, mark, premium, spread };
}
function meanArr(arr) {
  if (arr.length === 0) return 0;
  const sum = arr.reduce((a, b) => a + b, 0);
  return sum / arr.length;
}
async function api(path, init = {}) {
  const base = PREDICTED_API_BASE.replace(/\/+$/, "") + path;
  const headers = {
    authorization: "Bearer " + CT_API_KEY,
    "content-type": "application/json",
    ...(init?.headers || {}),
  };
  const body = init.body;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 15000);
      const res = await fetch(base, {
        signal: ctrl.signal,
        method: init.method || "GET",
        headers,
        body,
      });
      clearTimeout(timeout);
      const txt = await res.text();
      let json = null;
      try { json = JSON.parse(txt); } catch {}
      return { status: res.status, text: txt, json };
    } catch (e) {
      lastError = e;
      if (attempt < 2) {
        const delay = attempt === 0 ? 2000 : 4000;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      return {
        status: 0,
        text: lastError?.message || "Max retries exceeded",
        json: null,
      };
    }
  }
  return { status: 0, text: lastError?.message || "Max retries exceeded", json: null };
}
function publicJson(url, init = {}) {
  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(), 15000);
  const params = new URL(url, PREDICTED_API_BASE);
  const headers = {
    "user-agent": "Mozilla/5.0",
    ...(init?.headers || {}),
  };
  return fetch(params.toString(), {
    signal: ctrl.signal,
    headers,
  })
    .then((res) => {
      clearTimeout(timeout);
      if (!res.ok) {
        return res.text().then((txt) => {
          throw new Error(`HTTP ${res.status}: ${txt}`);
        });
      }
      return res.json();
    })
    .then((j) => {
      clearTimeout(timeout);
      return j;
    });
}
async function tick() {
  const state = loadState();
  const now = Date.now();
  const today = utcDateString();
  let spotResult;
  try {
    const pairsEnc = encodeURIComponent("BTC/USD,ETH/USD");
    spotResult = await publicJson(
      "https://api.kraken.com/0/public/Ticker?pair=" + pairsEnc
    );
  } catch (e) {
    log("spot fetch failed: " + e);
  }
  if (spotResult) {
    for (const u of UNDERLYINGS) {
      const pair = u.name === "BTC" ? "BTC/USD" : "ETH/USD";
      const encPair = encodeURIComponent(pair);
      const row = spotResult.result?.[pair];
      if (!row) continue;
      const mid = (Number(row.a[0]) + Number(row.b[0])) / 2;
      if (!isFinite(mid)) continue;
      if (state.history[u.name].length < 12) {
        try {
          const ohlcEnc = encodeURIComponent(pair);
          const ohlcResult = await publicJson(
            "https://api.kraken.com/0/public/OHLC?pair=" + ohlcEnc + "&interval=5"
          );
          const candles = ohlcResult.result?.[pair] || [];
          const hist = candles
            .slice(-24)
            .map((c) => [c[0] * 1000, Number(c[4])])
            .filter(([ts, p]) => isFinite(ts) && isFinite(p));
          state.history[u.name] = hist;
        } catch (e) {
          log("ohlc seed failed for " + u.name + ": " + e);
        }
      }
      if (isFinite(mid)) {
        state.history[u.name].push([now, mid]);
      }
      state.history[u.name] = state.history[u.name].filter(
        ([ts]) => now - ts < 6 * 3600000
      ).slice(-48);
      const lastMid = state.history[u.name].at(-1)?.at(1) ?? "N/A";
      log(u.name + " historyLen=" + state.history[u.name].length + " lastMid=" + lastMid);
    }
  }
  let acct;
  try {
    acct = await api("/v1/account");
  } catch (e) {
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  const equity = Number(acct.json?.equity);
  if (!isFinite(equity) || equity <= 0) {
    log("warn: bad equity " + equity);
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  let posResult;
  try {
    posResult = await api("/v1/positions");
  } catch (e) {
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  const positions = new Map();
  if (posResult.json?.items) {
    for (const p of posResult.json.items) {
      positions.set(p.symbol, {
        qty: Number(p.qty),
        qtyText: p.qty || "",
      });
    }
  }
  if (state.ordersDay !== today) {
    state.ordersDay = today;
    state.ordersToday = 0;
  }
  if (state.dayKey !== today) {
    state.dayKey = today;
    state.dayStartEquity = equity;
  }
  let halted = state.haltedDay === today;
  if (equity < state.dayStartEquity * 0.98 && state.haltedDay !== today) {
    state.haltedDay = today;
    halted = true;
    for (const [symbol, p] of positions) {
      if (p.qty > 0) {
        await placeOrder(state, symbol, "sell", p.qtyText);
      }
    }
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  const hasOcc = [...positions].some(([sym, p]) => p.qty > 0 && /^[A-Z]{1,6}\d{6}[CP]\d{8}$/.test(sym));
  // SPY leg exempt from MAX_ORDERS_DAY: it is the one required NYSE-grid fill,
  // so it must go even if crypto already ate today's cap (ordersToday may
  // become MAX_ORDERS_DAY+1 that day; the cap is self-imposed, not a rule).
  if (!halted && !state.usDone && now >= state.usCooldownUntil && !hasOcc) {
    if (nySessionOpen()) {
      const symbol = await spySymbol(state);
      const ok = await placeOrder(state, symbol, "buy", "1");
      if (ok && !DRY_RUN) {
        state.usDone = true;
      }
      if (!ok) {
        state.usAttempts += 1;
        state.usCooldownUntil = now + 1800000;
      }
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
  }
  const actions = [];
  for (const u of UNDERLYINGS) {
    const closes = (state.history[u.name] || []).map((e) => e[1]);
    if (closes.length < 12) {
      log(u.name + " hold closes short");
      continue;
    }
    const fast = meanArr(closes.slice(-4));
    const slow = meanArr(closes.slice(-12));
    const diff = (fast - slow) / slow;
    const desiredSymbol = diff > 0.0008 ? u.call : diff < -0.0008 ? u.put : null;
    const heldSymbol =
      (positions.has(u.call) && positions.get(u.call).qty > 0 ? u.call
        : positions.has(u.put) && positions.get(u.put).qty > 0 ? u.put : null);
    log(u.name + " spotDiff=" + diff.toFixed(6) + " desired=" + (desiredSymbol || "null") + " held=" + (heldSymbol || "null"));
    if (heldSymbol && heldSymbol !== desiredSymbol) {
      actions.push({ kind: "sell", symbol: heldSymbol, qtyText: positions.get(heldSymbol).qtyText, why: "rotate-exit" });
      continue;
    }
    if (heldSymbol && desiredSymbol === heldSymbol) {
      if (state.heldSince[heldSymbol] && now - state.heldSince[heldSymbol] > ROTATE_MS) {
        actions.push({ kind: "sell", symbol: heldSymbol, qtyText: positions.get(heldSymbol).qtyText, why: "age-exit" });
      }
      continue;
    }
    if (!heldSymbol && desiredSymbol && !halted) {
      actions.push({ kind: "buy", symbol: desiredSymbol, u, why: "enter" });
    }
  }
  const sellAction = actions.find((a) => a.kind === "sell");
  const buyAction = actions.find((a) => a.kind === "buy");
  if (!sellAction && !buyAction) {
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  if (rateLimited(state)) {
    log("skip rate-limit");
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  if (sellAction) {
    const ok = await placeOrder(state, sellAction.symbol, "sell", sellAction.qtyText);
    if (ok && !DRY_RUN) {
      delete state.heldSince[sellAction.symbol];
    }
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
  if (buyAction) {
    let quote;
    try {
      quote = await deribitQuote(buyAction.symbol);
    } catch (e) {
      log("quote failed " + buyAction.symbol + ": " + e.message);
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    const { bid, ask, mark, premium, spread } = quote;
    log(
      buyAction.symbol +
        " bid=" + bid +
        " ask=" + ask +
        " premium=" + premium +
        " spread=" + spread
    );
    if (!(premium > 0)) {
      log("skip buy: premium<=0");
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    if (spread > 0.08) {
      log("skip buy: spread>0.08");
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    if (state.cooldownUntil[buyAction.symbol] > Date.now()) {
      log("skip buy: cooldown active");
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    const step = buyAction.u.step;
    const decimals = buyAction.u.decimals;
    const qtyNum = Math.floor((equity * TARGET_FRAC / premium) / step) * step;
    if (qtyNum < step) {
      log("skip buy: qtyNum<step");
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    if (qtyNum * premium > equity * 0.05) {
      log("skip buy: qty*premium>equity*0.05");
      saveState(state);
      log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
      return;
    }
    const qtyText = qtyNum.toFixed(decimals);
    const ok = await placeOrder(state, buyAction.symbol, "buy", qtyText);
    if (ok && !DRY_RUN) {
      state.heldSince[buyAction.symbol] = Date.now();
    }
    saveState(state);
    log("tick-end accepted=" + state.accepted + " seq=" + state.seq + " ordersToday=" + state.ordersToday);
    return;
  }
}
;(async () => {
  if (ONCE) {
    try {
      await tick();
      process.exit(0);
    } catch (e) {
      log("tick error: " + e);
      process.exit(1);
    }
  } else {
    try {
      while (true) {
        try {
          await tick();
        } catch (e) {
          log("tick error: " + e);
        }
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_SEC * 1000));
      }
    } catch (e) {
      log("main error: " + e);
      process.exit(1);
    }
  }
})();