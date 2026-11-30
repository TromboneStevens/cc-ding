# Auto-buyer optimality benchmark

A standalone simulation that measures how close the extension's auto-buying
optimizer (the payback-time ranker in `../page.js`) is to optimal. It does **not**
touch or depend on the extension; it reproduces the parts of Cookie Clicker's
purchasing economy the buy decisions actually depend on, and runs faithful ports
of the strategies against it.

## What's modeled

`economy.js` — the 20 standard buildings with the game's real base prices and
base CpS, the ×1.15 price growth per owned unit, a single global CpS multiplier
(upgrades + milk + prestige folded into one knob), and cookie accrual/spending.

Deliberately **out of scope**: golden cookies, minigames, synergy upgrades,
achievements. Those matter for the absolute best run, but the question here is
narrower — *given the same economy, how good is the BUY-ORDERING metric?* — so
every strategy runs on the identical model and the difference isolates the
ranking metric.

## Strategies

`strategies.js`
- **currentStrategy** — faithful port of `tickOptimizer`'s buy logic in
  `page.js`: rank by payback time (`price / marginalCpS`), buy the best
  affordable, with the patience/save-for-best lookahead that holds cookies for a
  much-better pick instead of frittering them on a weak cheap buy.
- **horizonStrategy** — a horizon-aware variant (adds a deadline cutoff and
  time-to-deadline value ordering). It turned out **weaker**, not better: it
  banks cookies in spots where reinvesting compounds faster.

`run.js` also includes **pureGreedy** (best affordable payback each tick, no
patience) to show the failure mode the patience rule fixes.

## The trustworthy part: a provable optimum

`exact.js` solves small instances (few building types, short horizon, modest
start) by exhaustive search over every buy/second, giving the **true optimum**.
`verify.js` and `sweep.js` measure the current strategy's gap against it.

## How to run

```
node run.js       # full 20-building scenarios (scale/behaviour, not provable)
node verify.js    # current vs provable optimum on a handful of small instances
node sweep.js     # gap distribution across 72 small provable instances
```

## Findings

- **Against the provable optimum (72 small instances):** the current strategy
  **matches the optimum exactly in 70/72**, mean gap **0.167%**, worst case
  **~6%**. On the specific "best-buy ordering" question, it is effectively
  optimal.
- **The patience/save-for-best rule is the source of that strength.** Pure
  greedy (no patience) bakes ~11× *fewer* cookies at mult=1 because it keeps
  buying cheap Cursors and never saves for Mines/Factories. The current buyer's
  lookahead is what climbs the tiers.
- **My initial theory was wrong in direction.** I expected payback-greedy to
  drift further from optimal over longer horizons; the opposite holds here —
  aggressive reinvestment is hard to beat, and the "horizon-aware" variant I
  built as a supposed improvement consistently underperformed the current logic.

## Caveats

- The economy omits golden-cookie combos, which are the dominant income source
  in skilled play and which the optimizer does **not** reason about. That remains
  the most likely place real-game performance diverges from "optimal" — it's a
  modeling gap here, not something these numbers measure.
- The provable-optimum evidence is on *small* instances (that's what's
  exhaustively solvable). The full-hour `run.js` numbers compare strategies to
  each other, not to a proven optimum.
