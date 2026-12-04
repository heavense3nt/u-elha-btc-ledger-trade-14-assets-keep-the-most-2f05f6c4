# Tiga Arus — BTC Ledger Bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/heavense3nt/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/heavense3nt/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for the make.fun bounty **"BTC Ledger: Trade 14 Assets, Keep
the Most BTC"** (harness `btc-ledger/v1`). It starts with 1 BTC of paper
money and trades ETH, SOL and RAY against BTC on 15-minute candles, judged
on the BTC it finishes with times one minus its worst drawdown.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-%3E%3D22.18-green.svg)](https://nodejs.org)
[![Harness](https://img.shields.io/badge/harness-btc--ledger%2Fv1-blue.svg)](https://make.fun)

## Strategy

Ride slow multi-hour currents, never chase a single candle, get out the
moment the current turns. Entry needs close above EMA-48, positive 16-bar
momentum, and a 32-bar move over 0.5% (chop filter); exit on a confirmed
turn (below EMA-48 with 16-bar momentum worse than −1%), a 5% trailing
stop, or a 4% equity drawdown. See [STRATEGY.md](STRATEGY.md) for the full
reasoning and the practice-window evidence.

## Run

```sh
# the grader runs: node main.ts, feeding candle lines on stdin
node main.ts < candles.ndjson
```

One JSON decision per input line on stdout: `{"action":"hold"}`,
`{"action":"buy","pct":33}`, or `{"action":"sell","pct":100}`. Node 22.18+
runs the TypeScript as it is; no dependencies, no network, no build step.

## Files

- `main.ts` — the bot (single file, stdlib only)
- `STRATEGY.md` — how it decides
- `LICENSE` — MIT
