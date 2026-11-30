// Measure the current strategy's gap vs a PROVABLE optimum on small instances.
"use strict";
const { Economy } = require("./economy");
const { currentStrategy, horizonStrategy } = require("./strategies");
const { exactOptimum } = require("./exact");

// Run a strategy on a reduced economy (first nTypes buildings) at 1s cadence
// (matching exact.js's one-decision-per-second granularity for a fair compare).
function runReduced(strategy, { seconds, mult, startCookies, nTypes, patience = 2 }) {
  const e = new Economy({ startCookies, globalMult: mult });
  e.buildings = e.buildings.slice(0, nTypes);
  const ctx = { horizon: seconds, patience, now: 0 };
  for (let s = 0; s < seconds; s++) {
    ctx.now = s;
    strategy(e, ctx);
    e.tick(1);
  }
  return e.cookiesBaked;
}

const cases = [
  { seconds: 40, mult: 1, startCookies: 15, nTypes: 3 },
  { seconds: 60, mult: 1, startCookies: 15, nTypes: 3 },
  { seconds: 80, mult: 1, startCookies: 15, nTypes: 4 },
  { seconds: 50, mult: 5, startCookies: 15, nTypes: 3 },
  { seconds: 70, mult: 2, startCookies: 100, nTypes: 4 },
];

console.log("Current strategy vs PROVABLE optimum (small instances, 1s cadence)");
console.log("(gap = how far below the true optimum; lower is better)\n");
for (const c of cases) {
  const opt = exactOptimum(c);
  const cur = runReduced(currentStrategy, c);
  const hor = runReduced(horizonStrategy, c);
  const curGap = ((opt - cur) / opt) * 100;
  const horGap = ((opt - hor) / opt) * 100;
  const label = `${c.seconds}s mult=${c.mult} start=${c.startCookies} types=${c.nTypes}`;
  console.log(`  ${label.padEnd(36)}`);
  console.log(`     optimum=${opt.toFixed(1)}  current=${cur.toFixed(1)} (${curGap.toFixed(2)}% behind)  horizon=${hor.toFixed(1)} (${horGap.toFixed(2)}% behind)`);
}
