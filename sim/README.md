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

## Golden cookies + clicking (golden.js)

`golden.js` adds the income streams the building-only model omitted: golden
cookies (Lucky, Frenzy, Building Special, Click Frenzy) and a constant click
rate (default 50/s). It's a separate layer — it does not modify `economy.js`.
Mechanics (spawn interval, effect multipliers/durations, Lucky payout formula)
are transcribed from the Cookie Clicker wiki (content rephrased for licensing
compliance): https://cookieclicker.wiki.gg/wiki/Golden_Cookie

Golden cookies are stochastic, so it Monte-Carlo samples the real skewed spawn
distribution and averages over many seeds.

```
node golden-run.js          # breakdown of each income stream over 1 hour
node golden-sensitivity.js  # how the totals move with click value / rate / Grimoire
```

### Findings (assuming Lucky day + Serendipity + Get lucky; 100 min CpS banked)

- **Golden cookies alone (0 clicks/s) ≈ 6.8× passive income.** Frenzy uptime is
  high with these upgrades (~50%), so the average passive CpS multiplier is ~4×,
  and Lucky payouts add a comparable chunk. This number is robust — it needs no
  click assumption.
- **Constant 50 clicks/s adds a lot, but how much depends on click value.** With
  a mid-game click worth ~1% of CpS, total reaches ~16× passive; the sensitivity
  table spans ~8× to ~53× across plausible click values. Reported as a range
  because this assumption varies a lot between saves.
- **Combos are the whole game once the Grimoire is involved.** Natural Frenzy +
  Click Frenzy overlaps are rare (~0.3/hr), contributing via the ~45% "click
  combo" share only because each is enormous. But the extension's Grimoire
  feature *summons* Click Frenzy on demand (~1 per Frenzy → ~12 combos/hr),
  which pushes total income to **~246× passive**, of which **~96% is the
  click-combo term**.

### Why this matters for the optimizer question

The building-only analysis found the payback-greedy buyer near-optimal on
*purchase ordering*. The golden/clicking model shows that purchase ordering is a
small part of total income once combos are on: when ~96% of cookies come from
Frenzy × Click Frenzy click-combos, what matters most is **combo execution**
(clicking during the overlap, Grimoire timing, keeping a bank for Lucky), not
which building is bought next. So:

- In a **pure-idle** run (no clicking, no Grimoire), the buyer's near-optimal
  ordering is close to the whole story, and golden cookies add a steady ~7×
  that the buyer doesn't need to reason about.
- In an **active combo** run, the dominant lever is the combo machinery the
  extension already has (auto-click + golden pop + Grimoire + Godzamok), and the
  buyer's ordering is second-order. The optimizer not valuing CpS by its effect
  on combo payouts is a real gap, but it's dwarfed by whether combos happen
  at all.

## End-to-end: the buyer inside the combo economy (integrated.js)

`integrated.js` runs the **actual extension buyer** (`strategies.js::currentStrategy`)
and the golden-cookie/combo mechanics on **one shared bank**, so purchases,
Frenzy/Click-Frenzy combos, Grimoire summoning, Godzamok sells, and Lucky
payouts all interact. `reserve-sweep.js` uses it to answer the practical
question: *in active-combo play, does the cookie-reserve knob help the buyer?*

```
node reserve-sweep.js   # sweep reserve % for the real buyer, in the combo economy
```

### Finding — and a correction to earlier advice

**In active-combo play, 0% reserve wins; any reserve hurts.** Across natural-
only, Grimoire, and Grimoire+Godzamok setups, raising the reserve monotonically
*lowered* total income (−19% at 5%, down to −97% at 75%), and it hurt more with
more combos.

Why: Lucky pays `min(15% of bank, 900 × CpS) + 13`. Checking which arm binds, the
**bank arm (`15% × bank`) binds the whole run** — Lucky is limited by how few
cookies sit in the bank. So a reserve *does* raise each Lucky... but spending
aggressively instead raises **CpS**, which (a) lifts the `900 × CpS` ceiling, (b)
makes every Frenzy/combo bigger, and (c) grows the bank faster anyway. That
CpS-growth effect dwarfs the direct bank-size effect, so hoarding is a net loss.

This **reverses the "turn the reserve up" suggestion** from the plain-English
analysis. The reserve knob is only worth using to smooth out *variance* / protect
a specific manual Lucky, not to maximize total income — and for a hands-off bot
chasing throughput, leave it at 0%.

### What this says about the buyer in active-combo play

The real buyer, run end-to-end in the combo economy, does the right thing with
**no reserve**: it spends to grow CpS, which is what maximizes both combo size
and Lucky. Its known blind spot (not valuing CpS by combo payout) doesn't cost
much here because *maximizing CpS is the right move anyway* — the correct
combo-aware objective and the buyer's passive-payback objective point the same
direction. The one change that would help is NOT a reserve; it would be timing
purchases around Godzamok sells, which is a smaller, separate optimization.

## Caveats

- The provable-optimum evidence (verify/sweep) is on *small* building-only
  instances. The full-hour `run.js` numbers compare strategies to each other.
- The integrated sim's Godzamok and Grimoire models are simplified (fixed sell
  %, expected-value combo summoning); they capture the direction and rough
  magnitude, not exact in-game refund/click-power formulas.
- The golden model assumes the three core golden-cookie upgrades are owned and a
  100-minute bank; it omits dragon auras, seasons, Godzamok, and wrinklers. The
  click-value-per-CpS fraction is the single most sensitive input, so clicking
  results are given as a range, not one number.
