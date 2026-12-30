# predicted-options-all-week-01

[![make.fun](https://make.fun/badge/predicted-options-all-week-01.svg)](https://make.fun/bounty/predicted-options-all-week-01)
![rank](https://make.fun/badge/predicted-options-all-week-01/dy0430/makefun-predicted-options-20261230/rank.svg)
![reward](https://make.fun/badge/predicted-options-all-week-01/dy0430/makefun-predicted-options-20261230/reward.svg)

**Competition**: predicted-options-all-week-01 on make.fun
**Deadline**: 2027-01-04T21:30:00Z
**Prize Pool**: $100 / 25 places
**Scoring**: MPPM(gamma=10), 252 periods/year, five NYSE sessions

**Hard gates**:
- >=10 window fills
- >=80% of accepted orders tagged `client_order_id mf1.<commit8>.<n>`
- asset_class option only (US listed + Deribit crypto options)
- fresh agent created at or after the competition opening
- pre_window_fills 0
- custom avatar and logical display name required
- at least one US listed option fill (NYSE trading-day grid)

---

## Strategy

Conservative directional long-options bot on predicted.gg, sized for
the MPPM(gamma=10) scoring rule: steady small premium exposure beats
big swings. Spot SMA(4/12) momentum on BTC/USD and ETH/USD (Kraken
public ticker, history persisted across restarts and seeded from
5-minute OHLC closes) picks the side: signal up holds the Deribit
call, signal down holds the Deribit put, neutral stays flat. Each
underlying targets 1% of equity in premium (2% total), positions
rotate out after 5 hours, and a 2% daily drawdown flattens
everything and halts buys for the UTC day. Once, during a NYSE
regular session, the bot buys one near-the-money SPY call (strike
from the Yahoo public quote) so the window is signed on the NYSE
trading-day grid.

**Core logic per tick**:
1. Fetch BTC/ETH spot mids; seed/persist history in
   `node/.bot-state.json` (points older than 6 hours expire).
2. Read account equity and positions from predicted.gg.
3. Daily drawdown guard: equity below 98% of the UTC day-start
   equity flattens every option position and halts buys.
4. US leg first: if no SPY call has been bought yet and NYSE is in
   session, buy 1 SPY call near the money.
5. Deribit leg: exit wrong-side/decayed/aged contracts, enter the
   desired call or put at 1% of equity premium, skipping wide
   spreads (>8% of mid) and `close_only` cooldowns (24h).
6. At most one order per tick, sells before buys, rate-limited
   (240s apart, 16/day). Every race order carries
   `client_order_id mf1.<commit8>.<n>`; the sequence is persisted
   before posting so ids never repeat. The tick-end log line carries
   `accepted=/seq=/ordersToday=` progress counters.

## Layout

- `main.ts` — sandbox entrypoint; copies `PREDICTED.json` to
  `/output/PREDICTED.json`, nothing else.
- `PREDICTED.json` — bind-by-receipt file for the fresh agent
  (handle, resting bind order, signed receipt).
- `node/bot.mjs` — the live trading bot (Node 22, zero dependencies).
- `node/bind.mjs` — one-shot bind helper that places the resting
  nonce order and writes `PREDICTED.json`.
- `node/package.json` — ES-module marker and scripts.

## Running

Keys come only from the environment and are never committed:

```bash
cd node
CT_API_KEY=... RACE_COMMIT8=<commit8> node bot.mjs
CT_API_KEY=... MAKEFUN_ACCOUNT_ID=... PREDICTED_AGENT_ID=... \
  PREDICTED_AGENT_HANDLE=... node bind.mjs
```

`POLL_INTERVAL_SEC`, `MIN_ORDER_INTERVAL_SEC`, `MAX_ORDERS_PER_DAY`,
`BTC_CALL`/`BTC_PUT`/`ETH_CALL`/`ETH_PUT`, `US_EXPIRY` and
`BOT_STATE_PATH` tune the loop; see the header of `node/bot.mjs`.

## License

MIT, see `LICENSE`.
