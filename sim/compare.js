// Clean head-to-head of simple, well-understood policies, to sanity-check the
// finding that aggressive reinvestment dominates. All run on the identical
// economy at the same 0.1s cadence.
"use strict";
const { Economy } = require("./economy");
const { rank } = require("./strategies");

const DT = 0.1;

// Pure greedy: every tick, buy the single best-payback affordable building.
// No patience, no saving, no horizon. The simplest "never idle" policy.
function pureGreedy(econ) {
  const list = rank(econ);
  const best = list.find((e) => e.payback < Infinity && e.price <= econ.cookies);
  if (best) econ.buy(best.i);
}

// Spend-all greedy, but buy ALL affordable best-payback items this tick (drain
// the bank), not just one. Tests whether one-buy-per-tick throttling matters.
function drainGreedy(econ) {
  for (let guard = 0; guard < 50; guard++) {
    const list = rank(econ);
    const best = list.find((e) => e.payback < Infinity && e.price <= econ.cookies);
    if (!best) break;
    econ.buy(best.i);
  }
}

// Cheapest-first: always buy the cheapest affordable building (naive).
function cheapestFirst(econ) {
  let pick = -1, price = Infinity;
  for (let i = 0; i < econ.buildings.length; i++) {
    const p = econ.price(i);
    if (p <= econ.cookies && p < price) { price = p; pick = i; }
  }
  if (pick >= 0) econ.buy(pick);
}

function run(strategy, minutes, mult) {
  const econ = new Economy({ startCookies: 15, globalMult: mult });
  const steps = Math.round(minutes * 60 / DT);
  for (let s = 0; s < steps; s++) { strategy(econ); econ.tick(DT); }
  return econ.cookiesBaked;
}

function fmt(n) { return n >= 1e6 ? n.toExponential(3) : Math.round(n).toLocaleString("en-US"); }

for (const [min, mult] of [[60, 1], [60, 10], [60, 100]]) {
  console.log(`\n--- ${min}min mult=${mult} ---`);
  const pg = run(pureGreedy, min, mult);
  const dg = run(drainGreedy, min, mult);
  const cf = run(cheapestFirst, min, mult);
  console.log(`  pureGreedy (best payback, 1/tick) : ${fmt(pg)}`);
  console.log(`  drainGreedy (best payback, all/tick): ${fmt(dg)}  (${((dg/pg-1)*100).toFixed(1)}% vs pure)`);
  console.log(`  cheapestFirst (naive)             : ${fmt(cf)}  (${((cf/pg-1)*100).toFixed(1)}% vs pure)`);
}
