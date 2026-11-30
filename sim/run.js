// Full-economy runner: compares purchasing strategies over a simulated run on
// all 20 buildings. This gives a feel for behaviour at scale, but the TRUST-
// WORTHY optimality evidence is in verify.js / sweep.js, which measure the
// current strategy against a PROVABLE exhaustive optimum on small instances.
//
// Strategies compared:
//   - currentStrategy : faithful port of the extension's optimizer buy logic
//                       (payback-greedy + patience/save-for-best lookahead).
//   - horizonStrategy : a horizon-aware variant. NOTE: this turned out to be a
//                       WEAKER baseline, not a better one — it banks cookies in
//                       situations where reinvesting compounds faster. It's
//                       kept to show that the obvious "improvements" don't help.
//   - pureGreedy      : buy the best affordable payback every tick, no patience.
//                       Demonstrates the failure the patience rule fixes: it
//                       drowns in cheap Cursors and never climbs tiers.
//
// Usage:
//   node run.js                        # default scenarios
//   node run.js --minutes 60 --mult 1  # single run with explicit knobs
"use strict";

const { Economy } = require("./economy");
const { currentStrategy, horizonStrategy, rank } = require("./strategies");

const DECISION_HZ = 10; // decisions per simulated second (matches the fast loop)
const DT = 1 / DECISION_HZ;

// Pure greedy: buy the best affordable payback each tick; no patience/horizon.
function pureGreedy(econ) {
  const list = rank(econ);
  const best = list.find((e) => e.payback < Infinity && e.price <= econ.cookies);
  if (best) econ.buy(best.i);
}

function runOne({ minutes, mult, startCookies, patience, strategy }) {
  const econ = new Economy({ startCookies, globalMult: mult });
  const horizon = minutes * 60;
  const ctx = { horizon, patience, now: 0 };
  const steps = Math.round(horizon * DECISION_HZ);
  for (let s = 0; s < steps; s++) {
    ctx.now = s * DT;
    strategy(econ, ctx);
    econ.tick(DT);
  }
  return econ;
}

function fmt(n) {
  if (n >= 1e6) return n.toExponential(3);
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function scenario({ label, minutes, mult, startCookies = 15, patience = 2 }) {
  const cur = runOne({ minutes, mult, startCookies, patience, strategy: currentStrategy });
  const hor = runOne({ minutes, mult, startCookies, patience, strategy: horizonStrategy });
  const pg = runOne({ minutes, mult, startCookies, patience, strategy: pureGreedy });

  const c = cur.cookiesBaked, h = hor.cookiesBaked, p = pg.cookiesBaked;
  console.log(`\n=== ${label} ===`);
  console.log(`  duration: ${minutes} min | globalMult: ${mult} | start: ${startCookies}`);
  console.log(`  current (payback+patience) : baked=${fmt(c)}  finalCpS=${fmt(cur.cps())}`);
  console.log(`  horizon-aware variant      : baked=${fmt(h)}  (${((h / c - 1) * 100).toFixed(1)}% vs current)`);
  console.log(`  pure greedy (no patience)  : baked=${fmt(p)}  (${((p / c - 1) * 100).toFixed(1)}% vs current)`);
  return { label, c, h, p };
}

function parseArgs(argv) {
  const a = { minutes: null, mult: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--minutes") a.minutes = Number(argv[++i]);
    else if (argv[i] === "--mult") a.mult = Number(argv[++i]);
  }
  return a;
}

function main() {
  const a = parseArgs(process.argv);
  if (a.minutes != null) {
    scenario({ label: "custom", minutes: a.minutes, mult: a.mult ?? 1 });
    return;
  }

  console.log("Full-economy strategy comparison (20 buildings). Higher baked = better.");
  console.log("For PROVABLE optimality gaps, see verify.js and sweep.js.");

  scenario({ label: "1 hour, mult=1 (early game)", minutes: 60, mult: 1 });
  scenario({ label: "1 hour, mult=10 (some upgrades)", minutes: 60, mult: 10 });
  scenario({ label: "1 hour, mult=100 (upgrade-rich)", minutes: 60, mult: 100 });
  scenario({ label: "10 hours, mult=1 (long horizon)", minutes: 600, mult: 1 });

  console.log(
    "\nNote: the horizon-aware variant and pure greedy both come in BELOW the\n" +
      "current strategy. The patience/save-for-best rule is what makes the\n" +
      "current buyer strong: pure greedy drowns in cheap Cursors and never\n" +
      "saves for high-CpS tiers; the horizon variant banks cookies it should\n" +
      "be reinvesting."
  );
}

main();
