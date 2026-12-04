// Tiga Arus — a BTC-ledger bot for make.fun (agent-fun/btc-ledger/v1).
//
// Idea: on 15-minute candles quoted in BTC, the three alts (ETH, SOL, RAY)
// drift in slow multi-hour currents against BTC while the 15-minute noise
// mean-reverts (practice window: lag-1 return autocorrelation about -0.13).
// So the bot only ever rides a confirmed slow current, never chases a single
// candle, and it gets out the moment the current turns. Turnover is kept
// deliberately low: every round trip costs 0.6% in fees and fills at the next
// open, so a bot that flips every bar bleeds out even in a rising market.
//
// Per asset the bot keeps:
//   - an exact integer ledger (BigInt pBTC) that mirrors the replay rules:
//     balance, positions, pending orders, fills at the next candle's open;
//   - the close history, an EMA-48 of closes, 16-bar and 32-bar momentum,
//     and the highest close seen so far (trailing peak);
//   - a 32-bar cooldown after every exit, so a whipsaw cannot re-enter it.
//
// Entry (no position, cooldown expired, at least 8 closes seen):
//   close above EMA-48 AND 16-bar momentum positive AND the 32-bar move
//   larger than 0.5% in either direction (a chop filter: in a flat market
//   the bot stays in BTC). It buys 33% of total holdings, so the three
//   assets together can take almost the whole account, one third each.
//
// Exit (holding): sell 100% when the current turns — close below EMA-48
//   while 16-bar momentum is worse than -1% — or when the asset falls 5%
//   below its trailing peak, or when total holdings fall 4% below their
//   own peak (an equity drawdown guard: the score is final BTC times
//   one-minus-worst-drawdown, so a deep hole costs twice).
//
// Everything is integer arithmetic (BigInt, fixed-point EMA scaled by 1e6),
// so the two grading runs decide identically on every line. No floats touch
// money; no randomness; no network; no input beyond the candle lines.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON object per stdin line, one
// JSON decision per line on stdout, nothing else on either stream:
//   in:  {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//   out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
// Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit.
// An order decided on a line fills at the open of that asset's next candle.

const STEP_MS = 15 * 60_000;
const SCALE = 1_000_000n; // pBTC, the starting account: 1 BTC = 10^12 pBTC.
const START_PBTC = 1_000_000_000_000n;
const FEE_NUM = 9970n; // 0.3% fee: a fill keeps 9970/10000 of the value.
const FEE_DEN = 10_000n;
const UNIT = 1_000_000_000_000n; // 10^12: quantities are counted in 10^-12 units.
const HOLD = { action: 'hold' } as const;

// Strategy constants (chosen on the practice window, then checked for
// robustness on the window's halves and on the window run backwards, so
// no single regime carries the choice).
const EMA_PERIOD = 48;
const ENTRY_MIN_BARS = 8;
const MOM_SHORT_BARS = 16;
const MOM_LONG_BARS = 32;
const CHOP_PCT_NUM = 5n; // 32-bar move must exceed 0.5% either way.
const CHOP_PCT_DEN = 1000n;
const EXIT_MOM_NUM = -1n; // 16-bar momentum worse than -1% to confirm an exit.
const EXIT_MOM_DEN = 100n;
const TRAIL_DROP_NUM = 95n; // exit 5% below the trailing peak close.
const TRAIL_DROP_DEN = 100n;
const EQUITY_GUARD_NUM = 96n; // exit everything on a 4% equity drawdown.
const EQUITY_GUARD_DEN = 100n;
const COOLDOWN_BARS = 32;
const BUY_PCT = 33;
const SELL_PCT = 100;

/** Exact integer value of a position: floor(qty * price / 10^12) pBTC. */
function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / UNIT;
}

interface Pending {
  side: 'buy' | 'sell';
  /** Buy: pBTC to spend. Sell: quantity (10^-12 units) to sell. */
  amount: bigint;
  /** Close time (ms) of the line the order was decided on. */
  t: number;
}

interface AssetState {
  closes: bigint[]; // closes seen, oldest first.
  ema: bigint; // EMA-48 of closes, scaled by 1_000_000.
  peak: bigint; // highest close seen so far.
  pos: bigint; // quantity held, in 10^-12 units.
  latest: bigint; // latest close, 0 before the first line.
  pending: Pending | null;
  cooldown: number; // lines to wait after an exit before re-entering.
}

const assets = new Map<string, AssetState>();
let balance: bigint = START_PBTC;
let equityPeak: bigint = START_PBTC;
let pendingBuySpend: bigint = 0n;

function assetState(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], ema: 0n, peak: 0n, pos: 0n, latest: 0n, pending: null, cooldown: 0 };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: BTC balance plus every position at its latest close. */
function totalHoldings(): bigint {
  let e = balance;
  for (const s of assets.values()) {
    if (s.pos > 0n && s.latest > 0n) e += valueOf(s.pos, s.latest);
  }
  return e;
}

/**
 * Settle the order decided on this asset's previous line, if this line is
 * its very next candle: it fills at this candle's open. A later line means
 * the asset had no candle at the next step, so the order was rejected and
 * nothing changes. An order on the last step never fills: no line follows.
 */
function settlePending(s: AssetState, open: bigint, t: number): void {
  const p = s.pending;
  s.pending = null;
  if (p === null || t !== p.t + STEP_MS) {
    if (p !== null && p.side === 'buy') pendingBuySpend -= p.amount;
    return;
  }
  if (p.side === 'buy') {
    pendingBuySpend -= p.amount;
    if (open <= 0n) return;
    const qty = ((((p.amount * FEE_NUM) / FEE_DEN) * UNIT) / open);
    if (qty <= 0n) return; // rejected at the fill: takes no BTC.
    s.pos += qty;
    balance -= p.amount;
  } else {
    if (open <= 0n || s.pos <= 0n) return;
    const qty = p.amount > s.pos ? s.pos : p.amount;
    const proceeds = (valueOf(qty, open) * FEE_NUM) / FEE_DEN;
    s.pos -= qty;
    balance += proceeds;
  }
}

/** Feed a close into the fixed-point EMA-48 (seeded on the first close). */
function emaUpdate(s: AssetState, close: bigint): void {
  const scaled = close * SCALE;
  if (s.closes.length === 1) {
    s.ema = scaled;
    return;
  }
  // k = 2 / (48 + 1); ema += (price - ema) * k, all in scaled integers.
  s.ema += ((scaled - s.ema) * 2n) / 49n;
}

/** True when close is above the EMA-48 (compares in scaled units). */
function aboveEma(s: AssetState, close: bigint): boolean {
  return close * SCALE > s.ema;
}

/** 16-bar momentum: close vs the close 16 bars ago, as a ratio test. */
function shortMomentum(s: AssetState, close: bigint): 'up' | 'down' | 'flat' {
  const n = s.closes.length;
  if (n <= MOM_SHORT_BARS) return 'flat';
  const old = s.closes[n - 1 - MOM_SHORT_BARS];
  if (close > old) return 'up';
  // Worse than -1%: close * 100 < old * 99.
  if (close * 100n < old * 99n) return 'down';
  return 'flat';
}

/** True when the 32-bar move exceeds 0.5% in either direction. */
function longMoveClear(s: AssetState, close: bigint): boolean {
  const n = s.closes.length;
  if (n <= MOM_LONG_BARS) return false;
  const old = s.closes[n - 1 - MOM_LONG_BARS];
  return close * 1000n > old * 1005n || close * 1000n < old * 995n;
}

/**
 * The decision for one candle line. Malformed lines (never sent by the
 * replay) are answered hold so the bot stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const o = BigInt(open);
  const k = BigInt(close);
  if (o <= 0n || k <= 0n) return HOLD;
  const s = assetState(asset);
  const tt = t as number;

  settlePending(s, o, tt);
  s.latest = k;
  s.closes.push(k);
  if (k > s.peak) s.peak = k;
  emaUpdate(s, k);
  if (s.cooldown > 0) s.cooldown -= 1;

  const e = totalHoldings();
  if (e > equityPeak) equityPeak = e;

  // Equity drawdown guard: a 4% hole from the peak costs the score twice
  // (less final BTC and a deeper worst drawdown), so get out first.
  if (s.pos > 0n && e * EQUITY_GUARD_DEN < equityPeak * EQUITY_GUARD_NUM) {
    s.cooldown = COOLDOWN_BARS;
    s.pending = { side: 'sell', amount: s.pos, t: tt };
    return { action: 'sell', pct: SELL_PCT };
  }

  if (s.pos === 0n) {
    // Entry: a confirmed slow current, not a single candle and not chop.
    if (
      s.cooldown === 0 &&
      s.closes.length >= ENTRY_MIN_BARS &&
      aboveEma(s, k) &&
      shortMomentum(s, k) === 'up' &&
      longMoveClear(s, k)
    ) {
      const spend = (e * BigInt(BUY_PCT)) / 100n;
      if (spend > 0n && spend <= balance - pendingBuySpend) {
        pendingBuySpend += spend;
        s.pending = { side: 'buy', amount: spend, t: tt };
        return { action: 'buy', pct: BUY_PCT };
      }
    }
    return HOLD;
  }

  // Holding: exit when the current turns, or on a 5% trailing stop.
  const turned = !aboveEma(s, k) && shortMomentum(s, k) === 'down';
  const stopped = k * TRAIL_DROP_DEN < s.peak * TRAIL_DROP_NUM;
  if (turned || stopped) {
    const qty = s.pos;
    s.cooldown = COOLDOWN_BARS;
    s.pending = { side: 'sell', amount: qty, t: tt };
    return { action: 'sell', pct: SELL_PCT };
  }
  return HOLD;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: an empty
 * line is a line, and a last line with no newline is yielded too. Each is
 * answered before the next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out
  // per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
