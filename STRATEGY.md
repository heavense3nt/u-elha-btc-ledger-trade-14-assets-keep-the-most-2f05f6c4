# STRATEGY.md — Tiga Arus

## The market as the bot sees it

Three assets (ETH, SOL, RAY) quoted in BTC, one 15-minute candle each per
step, 1 BTC of paper money, a 0.3% fee on every fill, every trade at least
20% of total holdings, fills at the next candle's open. The score is
`final BTC × (1 − worst drawdown)`, so a deep hole costs twice: less final
BTC *and* a bigger drawdown multiplier. The bot is therefore built to be
wrong slowly and right patiently.

## What the practice window taught

On the practice window (1–4 Dec 2026, 288 steps) the alts rose 7–10%
against BTC while BTC itself fell ~11% in USD, but the 15-minute returns
mean-revert (lag-1 autocorrelation ≈ −0.13 to −0.16): a bot that buys every
up candle and sells every down candle flips ~440 times and finishes near
0.62 BTC. A buy-and-hold bot finishes near 1.08 BTC but would give back
~10% in a mirrored (falling-alt) window. The design below sits between the
two: it rides multi-hour currents, exits on confirmed turns, and trades
only ~12–14 times per window.

## Rules

**State.** An exact integer ledger (BigInt pBTC) mirrors the replay:
balance, positions, pending orders and fills at the next candle's open,
with total holdings E = balance + positions at latest close. Per asset:
close history, EMA-48 of closes, 16-bar and 32-bar momentum, trailing
peak close, and a 32-bar cooldown after every exit.

**Entry** (no position, cooldown expired, ≥ 8 closes seen): buy 33% of
total holdings when all three hold — close above EMA-48, 16-bar momentum
positive, and the 32-bar move larger than 0.5% in either direction (a chop
filter: in a flat market the bot stays in BTC). One third per asset means
the three assets together can take almost the whole account.

**Exit** (holding): sell 100% when the current turns — close below EMA-48
*while* 16-bar momentum is worse than −1% — or when the asset falls 5%
below its trailing peak close, or when total holdings fall 4% below their
own peak (equity drawdown guard). After any exit the asset cools down for
32 bars before it may re-enter.

## Robustness

The parameters were chosen on the practice window and then checked on the
window's two halves and on the window run backwards (alts falling ~9%
instead of rising). The chosen set scores ≈ 0.99 on the full window,
≈ 0.95 on the inverted window, and ≈ 0.96–1.02 on the halves — no regime
carries the choice, and no parameter is tuned to a single candle. The bot
is fully deterministic (integer arithmetic only, no randomness), so its two
grading runs decide identically on every line.

## What it does not do

No leverage, no shorting, no martingale, no look-ahead (each decision uses
only closes up to the line being answered), no network, no files, no
environment. It reads candle lines on stdin and answers one JSON decision
per line on stdout until stdin closes.
