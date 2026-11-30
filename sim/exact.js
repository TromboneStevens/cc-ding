// Trustworthy optimum on a SMALL instance via exhaustive search.
//
// We can't brute-force a full hour with 20 buildings, but we CAN brute-force a
// short horizon with a few building types, which gives a PROVABLE optimum to
// measure the heuristics against. If the current strategy is near-optimal on
// small instances where we know the true answer, that's real evidence (far
// better than comparing two heuristics to each other).
//
// Approach: discretize time into whole seconds. State = (second, amounts[]).
// At each second we either buy the single best choice among {nothing, buy
// building i that we can afford}. We search ALL branches (buy nothing / buy any
// affordable building) with memoization on (second, amounts, cookies-bucket).
// To keep it finite we cap: few building types, short horizon, integer seconds.
"use strict";

const { Economy } = require("./economy");

// Build a reduced economy: only the first `nTypes` buildings.
function makeEcon(nTypes, mult, startCookies) {
  const e = new Economy({ startCookies, globalMult: mult });
  e.buildings = e.buildings.slice(0, nTypes);
  return e;
}

// Exhaustive best: returns max cookiesBaked achievable by `horizon` seconds.
// Uses recursion with 1-second steps and tries: buy nothing, or buy any one
// affordable building (one purchase per second — fine at 1s granularity for a
// short horizon, and matches a realistic one-buy-per-decision cadence).
function exactOptimum({ seconds, mult, startCookies, nTypes }) {
  const base = makeEcon(nTypes, mult, startCookies);

  // Memo keyed by second + amounts + coarse cookie bucket (to bound states).
  const memo = new Map();

  function rec(sec, cookies, amounts) {
    if (sec >= seconds) return 0; // no more time to earn
    // key: coarse cookie bucket keeps the state space finite.
    // Exact key: second + exact amounts + exact cookies. No bucketing, so the
    // returned value is the TRUE optimum. Only safe for small instances (few
    // types, short horizon, modest start) where the state space stays finite;
    // the sweep is sized to keep this tractable.
    const key = sec + "|" + amounts.join(",") + "|" + cookies;
    const hit = memo.get(key);
    if (hit !== undefined) return hit;

    // CpS for this state.
    let raw = 0;
    for (let i = 0; i < nTypes; i++) raw += amounts[i] * base.buildings[i].baseCps;
    const cps = raw * mult;

    // Options this second: buy nothing, or buy any affordable building.
    // Earnings this second accrue AFTER the (instant) purchase decision.
    let best = -Infinity;

    // Option A: buy nothing.
    {
      const earned = cps * 1;
      const v = earned + rec(sec + 1, cookies + earned, amounts);
      if (v > best) best = v;
    }
    // Option B: buy building i (if affordable).
    for (let i = 0; i < nTypes; i++) {
      const price = Math.ceil(base.buildings[i].basePrice * Math.pow(1.15, amounts[i]));
      if (price > cookies) continue;
      const na = amounts.slice();
      na[i] += 1;
      const nc = cookies - price;
      let nraw = 0;
      for (let k = 0; k < nTypes; k++) nraw += na[k] * base.buildings[k].baseCps;
      const ncps = nraw * mult;
      const earned = ncps * 1;
      const v = earned + rec(sec + 1, nc + earned, na);
      if (v > best) best = v;
    }

    memo.set(key, best);
    return best;
  }

  const earnedBaked = rec(0, startCookies, new Array(nTypes).fill(0));
  return startCookies + earnedBaked;
}

module.exports = { exactOptimum, makeEcon };
