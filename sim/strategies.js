// Buyer strategies for the benchmark.
//
// Each strategy is a function (econ, ctx) => void, called once per decision tick.
// It may buy zero or one building (matching the extension, which does one buy
// per execute-loop call). ctx carries { now, horizon, patience } so the
// horizon-aware strategy knows how much time is left.
"use strict";

// --- helpers ---------------------------------------------------------------

// Rank all buildings by payback time = price / marginalCps (ascending).
// Returns [{ i, price, dcps, payback }], best first.
function rank(econ) {
  const out = [];
  for (let i = 0; i < econ.buildings.length; i++) {
    const price = econ.price(i);
    const dcps = econ.marginalCps(i);
    out.push({ i, price, dcps, payback: dcps > 0 ? price / dcps : Infinity });
  }
  out.sort((a, b) => a.payback - b.payback);
  return out;
}

// ---------------------------------------------------------------------------
// STRATEGY 1: current extension behaviour (payback-greedy + patience/lookahead).
//
// Faithful port of tickOptimizer's buy logic in page.js:
//   - `best` = lowest-payback item overall (the gold pick).
//   - If best is affordable -> buy it.
//   - Else consider the best affordable positive-CpS item ("soonCandidate").
//     Apply PATIENCE: save for `best` (buy nothing this tick) when best's
//     payback is at least `patience`x better than the candidate's AND best is
//     "reachable" (wait time <= best.payback). Otherwise buy the candidate now.
//
// No golden-cookie / frenzy term here (the sim has none), so the frenzy branch
// of the real code is simply inactive, matching a pure-idle run.
function currentStrategy(econ, ctx) {
  const list = rank(econ);
  const best = list.find((e) => e.payback < Infinity);
  if (!best) return;

  const bestAffordable = best.price <= econ.cookies;
  if (bestAffordable) {
    econ.buy(best.i);
    return;
  }

  // best not affordable: find best affordable positive-CpS item.
  let soon = list.find((e) => e.payback < Infinity && e.price <= econ.cookies);
  if (!soon) {
    // nothing affordable yet; cheapest positive-CpS item is the one we approach.
    for (const e of list) {
      if (e.payback < Infinity && (!soon || e.price < soon.price)) soon = e;
    }
    // can't afford anything -> bank toward it, buy nothing.
    if (!soon || soon.price > econ.cookies) return;
  }

  // patience rule
  const patience = Math.max(1, ctx.patience || 1);
  const baseCps = econ.cps();
  let saveForBest = false;
  if (soon && best.i !== soon.i && baseCps > 0) {
    const betterRatio = soon.payback / best.payback; // >1 means best is better
    const waitForBest = (best.price - econ.cookies) / baseCps;
    const reachable = waitForBest <= best.payback; // no frenzy in the sim
    if (betterRatio >= patience && reachable) saveForBest = true;
  }

  if (saveForBest) return; // hold and bank toward best
  econ.buy(soon.i);
}

// ---------------------------------------------------------------------------
// STRATEGY 2: horizon-aware buyer.
//
// Same payback metric, but with the two fixes we identified:
//   (a) HORIZON CUTOFF: never buy (or save for) an item whose payback exceeds
//       the remaining time (horizon - now). An item that can't recoup its cost
//       before the deadline is pure loss; skip it. Near the end this stops the
//       pointless save-up the current buyer does.
//   (b) TIME-TO-GOAL ORDERING: among items worth buying, prefer the one that
//       maximizes projected cookies at the deadline. For a single buy at time
//       t, the net gain by horizon T is  dcps*(T - t - payback)  (the item pays
//       back `payback` seconds in, then nets dcps for the rest). We buy the
//       affordable item with the highest such gain; if none is affordable, we
//       bank toward the best *future* buy only when it still clears the horizon
//       cutoff, otherwise we buy the best affordable item regardless (never
//       idle when a positive-value buy exists).
function horizonStrategy(econ, ctx) {
  const remaining = ctx.horizon - ctx.now;
  if (remaining <= 0) return;
  const list = rank(econ);
  const cps = econ.cps();
  if (cps <= 0) {
    // No income yet: buy the cheapest positive-CpS item we can afford to boot
    // the economy (otherwise we'd never earn anything).
    let cheapest = null;
    for (const e of list) {
      if (e.payback < Infinity && e.price <= econ.cookies) {
        if (!cheapest || e.price < cheapest.price) cheapest = e;
      }
    }
    if (cheapest) econ.buy(cheapest.i);
    return;
  }

  // Deadline-value of OWNING item e for the rest of the run, accounting for the
  // time spent EARNING its price first. If we buy e, we must first bank its
  // price, which takes ~ max(0, price - cookies)/cps seconds; it then earns
  // dcps for the remainder. Net cookies attributable to the buy by the deadline:
  //   dcps * (remaining - wait - payback_after_wait)
  // We approximate payback at purchase as price/dcps (its value doesn't change
  // while we wait, since we buy exactly one). Items that can't clear the
  // deadline get -Infinity and are never chosen.
  function dlValue(e) {
    if (e.payback >= Infinity) return -Infinity;
    const wait = Math.max(0, (e.price - econ.cookies) / cps);
    const window = remaining - wait - e.payback;
    return window > 0 ? e.dcps * window : -Infinity;
  }

  // Pick the item with the highest deadline-value, whether or not it's
  // affordable right now. This is the key difference from the current buyer:
  // ordering is by TIME-TO-DEADLINE VALUE (which folds in price via the wait
  // term), not by raw payback. A cheap item no longer automatically wins just
  // for being affordable; a higher-tier building whose growth pays off over the
  // remaining hour can outrank it, and we bank toward it.
  let goal = null;
  for (const e of list) {
    const v = dlValue(e);
    if (v <= 0) continue;
    if (!goal || v > goal.v) goal = { e, v };
  }
  if (!goal) return; // nothing clears the deadline; bank (end-of-run behaviour)

  // Goal affordable -> buy it.
  if (goal.e.price <= econ.cookies) {
    econ.buy(goal.e.i);
    return;
  }

  // Goal not affordable: bank toward it, BUT buy a cheap filler now if the
  // filler accelerates reaching the goal. A filler helps iff it is affordable
  // and its payback is shorter than the time we'd otherwise wait for the goal
  // (its extra CpS then shortens that wait by more than its own cost delays
  // it). This captures the legitimate "buy on the way" benefit without the
  // current buyer's failure of over-buying cheap filler indefinitely.
  const waitForGoal = (goal.e.price - econ.cookies) / cps;
  let filler = null;
  for (const e of list) {
    if (e.i === goal.e.i) continue;
    if (e.payback >= Infinity) continue;
    if (e.price > econ.cookies) continue;
    if (e.payback >= waitForGoal) continue; // too slow to help before the goal
    // Prefer the filler with the shortest payback (fastest acceleration).
    if (!filler || e.payback < filler.payback) filler = e;
  }
  if (filler) econ.buy(filler.i);
}

module.exports = { currentStrategy, horizonStrategy, rank };
