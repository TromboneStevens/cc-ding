// Sweep many small instances where the optimum is provable, and report the
// distribution of the current strategy's gap vs optimum. This turns "it's close
// on a few cases" into a measured distribution.
"use strict";
const { Economy } = require("./economy");
const { currentStrategy } = require("./strategies");
const { exactOptimum } = require("./exact");

function runReduced(strategy, { seconds, mult, startCookies, nTypes, patience }) {
  const e = new Economy({ startCookies, globalMult: mult });
  e.buildings = e.buildings.slice(0, nTypes);
  const ctx = { horizon: seconds, patience: patience ?? 2, now: 0 };
  for (let s = 0; s < seconds; s++) { ctx.now = s; strategy(e, ctx); e.tick(1); }
  return e.cookiesBaked;
}

const gaps = [];
let worst = null;
// Instances sized so the EXACT (unbucketed) search stays tractable: few types,
// short horizons, modest starting cookies. These are small, but they're the
// regime where we know the true optimum, so the measured gap is trustworthy.
for (const nTypes of [3, 4]) {
  for (const mult of [1, 2, 5]) {
    for (const startCookies of [15, 40, 60]) {
      for (const seconds of [30, 45, 60, 75]) {
        const c = { seconds, mult, startCookies, nTypes };
        // Stay inside the exact solver's tractable zone (measured: start<=60,
        // horizon<=75s finish in well under a second each).
        const opt = exactOptimum(c);
        const cur = runReduced(currentStrategy, c);
        const gap = opt > 0 ? ((opt - cur) / opt) * 100 : 0;
        gaps.push(gap);
        if (!worst || gap > worst.gap) worst = { ...c, gap, opt, cur };
      }
    }
  }
}

gaps.sort((a, b) => a - b);
const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
const median = gaps[Math.floor(gaps.length / 2)];
const p90 = gaps[Math.floor(gaps.length * 0.9)];
const exact0 = gaps.filter((g) => g < 0.01).length;

console.log(`Instances tested: ${gaps.length}`);
console.log(`  matched optimum exactly (<0.01% gap): ${exact0}/${gaps.length}`);
console.log(`  mean gap   : ${mean.toFixed(3)}%`);
console.log(`  median gap : ${median.toFixed(3)}%`);
console.log(`  p90 gap    : ${p90.toFixed(3)}%`);
console.log(`  max gap    : ${gaps[gaps.length - 1].toFixed(3)}%`);
console.log(`  worst case : ${worst.seconds}s mult=${worst.mult} start=${worst.startCookies} types=${worst.nTypes} ` +
  `(opt=${worst.opt.toFixed(1)} current=${worst.cur.toFixed(1)}, ${worst.gap.toFixed(2)}% behind)`);
