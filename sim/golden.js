// Golden-cookie + clicking layer for the benchmark.
//
// Models the income contributions that depend on golden cookies and on a
// CONSTANT click rate (default 50/s), on top of a base building/upgrade CpS.
// This answers: "how do solo golden cookies, golden-cookie combos, and steady
// clicking change the picture the building-only model showed?"
//
// It is a SEPARATE layer: it does not modify economy.js. You give it a base CpS
// (what the buildings+upgrades produce) and it returns the EXTRA cookies that
// clicking and golden cookies add over a window, plus the effective average
// multiplier they impose on passive CpS.
//
// ---------------------------------------------------------------------------
// Mechanics modeled (base-game, no dragon auras / seasons), transcribed from
// the Cookie Clicker wiki (content rephrased for licensing compliance):
//   https://cookieclicker.wiki.gg/wiki/Golden_Cookie
//
// Spawn interval: uniformly drawn between Tmin and Tmax, which are 300/900s
//   base, each halved by "Lucky day" and again by "Serendipity". The true
//   per-frame distribution is skewed (prob ~ ((t-Tmin)/T)^5 per frame); the
//   wiki gives mean ≈ Tmin + 0.71*T^(5/6). We support both:
//     - EV mode uses the mean interval.
//     - Monte-Carlo mode samples the real skewed distribution per frame.
//
// Effects and (base) rates — the ones relevant to idle + clicking:
//   Lucky!        ~40%  instant = min(0.15*bank, 900*effectiveCps) + 13
//   Frenzy        ~40%  x7 passive CpS for 77s
//   BuildingSpec  ~8%   x(1 + N/10) passive CpS for 30s (N = top building count)
//   ClickFrenzy   ~3%   x777 per CLICK for 13s (does NOT touch passive CpS)
//   (rare/aura-gated effects folded into "other" as ~0 to stay base-game)
//
// Clicking: a constant clicksPerSec. Each click earns the cursor click value,
//   which the game sets to a base plus a fraction of CpS; during Click Frenzy
//   that per-click value is x777. The headline combo is Frenzy (x7 CpS, which
//   also raises the CpS-linked part of click value) stacked with Click Frenzy
//   (x777 clicks) — so clicking during the overlap is enormous.
// ---------------------------------------------------------------------------
"use strict";

// Base spawn window and the upgrades that shrink it.
const T_MIN_BASE = 300;
const T_MAX_BASE = 900;

// Effect probabilities (base-game approximation, normalized over the effects we
// model; the tail of rare aura/season effects is dropped as ~0 EV here).
const EFFECTS = {
  lucky: 0.4,
  frenzy: 0.4,
  buildingSpecial: 0.08,
  clickFrenzy: 0.03,
  other: 0.09, // storms/chains/sweet/blab/dragon — ignored (need conditions)
};

// Buff durations (seconds) and multipliers, base values from the wiki.
const FRENZY_MULT = 7;
const FRENZY_DUR = 77;
const CLICKFRENZY_MULT = 777; // per-click multiplier
const CLICKFRENZY_DUR = 13;
const BUILDINGSPECIAL_DUR = 30;

// Config knobs with defaults.
function makeConfig(opts = {}) {
  const luckyDay = opts.luckyDay !== false; // assume the key GC upgrades owned
  const serendipity = opts.serendipity !== false;
  const getLucky = opts.getLucky !== false; // doubles buff effect durations
  let tMin = T_MIN_BASE;
  let tMax = T_MAX_BASE;
  if (luckyDay) { tMin *= 0.5; tMax *= 0.5; }
  if (serendipity) { tMin *= 0.5; tMax *= 0.5; }
  const durMult = getLucky ? 2 : 1; // "Get lucky" x2 effect duration
  return {
    tMin,
    tMax,
    durMult,
    clicksPerSec: opts.clicksPerSec != null ? opts.clicksPerSec : 50,
    // Per-click base value as a fraction of CpS. The game's cursor click gains
    // a share of CpS (via "Thousand/Million/... fingers"-style and the
    // "cookies per click = baseline + 0.XX*CpS" rule). A common mid-game figure
    // is ~1% of CpS per click before Click Frenzy. Tunable.
    clickCpsFraction: opts.clickCpsFraction != null ? opts.clickCpsFraction : 0.01,
    // Combo modeling: can a Click Frenzy land during a Frenzy? Only with
    // "Get lucky" (lets a 2nd cookie spawn before the 1st buff ends). Default
    // on, since we assume the GC upgrades. When true, Monte-Carlo naturally
    // produces overlaps; the EV model adds an explicit overlap term.
    allowCombos: opts.allowCombos !== false,
    // Grimoire "Force the Hand of Fate": the extension can cast it to SUMMON a
    // Click Frenzy on demand during a Frenzy (~25% success per cast, castable
    // whenever mana is full). Natural Frenzy+ClickFrenzy combos are rare (~0.3/
    // hr here); the Grimoire is what makes combos routine. When set >0, each
    // active Frenzy triggers this many extra Click Frenzies (expected), modeling
    // on-demand summoning. 0 = natural only.
    grimoireCombosPerFrenzy: opts.grimoireCombosPerFrenzy || 0,
  };
}

// Mean spawn interval (seconds): wiki approximation Tmin + 0.71*T^(5/6).
function meanInterval(cfg) {
  const T = cfg.tMax - cfg.tMin;
  return cfg.tMin + 0.7094496955 * Math.pow(T, 5 / 6);
}

// Sample a spawn interval from the real skewed per-frame distribution, using
// the wiki's inverse-CDF: with c ~ U(0,1),
//   interval = (-(T^5/5) * ln(1-c))^(1/6) + Tmin, clamped to [Tmin, Tmax].
function sampleInterval(cfg, rng) {
  const T = cfg.tMax - cfg.tMin;
  const c = rng();
  const inner = -(Math.pow(T, 5) / 5) * Math.log(1 - c);
  let t = Math.pow(inner, 1 / 6) + cfg.tMin;
  if (t < cfg.tMin) t = cfg.tMin;
  if (t > cfg.tMax) t = cfg.tMax;
  return t;
}

// Simple deterministic RNG (mulberry32) so runs are reproducible.
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Pick an effect by probability.
function pickEffect(rng) {
  const r = rng();
  let acc = 0;
  for (const [name, p] of Object.entries(EFFECTS)) {
    acc += p;
    if (r < acc) return name;
  }
  return "other";
}

// ---------------------------------------------------------------------------
// Monte-Carlo simulation over a window. baseCpsFn(t) returns the passive CpS
// from buildings/upgrades at time t (so this composes with a changing economy
// if needed; for a steady snapshot just pass a constant).
//
// Returns { fromClicks, fromLucky, fromFrenzyPassive, fromComboClicks, total,
//           avgPassiveMult, goldenCount, comboCount }.
// ---------------------------------------------------------------------------
function simulateWindow({ seconds, baseCps, config, seed = 12345, dt = 0.1, bankFn }) {
  const cfg = makeConfig(config);
  const rng = makeRng(seed);
  const getBase = typeof baseCps === "function" ? baseCps : () => baseCps;
  const getBank = bankFn || ((t) => getBase(t) * 6000); // default: 100 min of CpS banked

  let t = 0;
  let nextSpawn = sampleInterval(cfg, rng);

  // Active buffs (end times).
  let frenzyUntil = -1;
  let clickFrenzyUntil = -1;
  let buildingSpecialUntil = -1;
  let buildingSpecialMult = 1;

  let fromClicks = 0; // click income OUTSIDE click frenzy
  let fromComboClicks = 0; // click income DURING click frenzy (the combo term)
  let fromLucky = 0; // instant Lucky payouts
  let fromFrenzyPassive = 0; // EXTRA passive cookies from Frenzy/BuildingSpecial
  let basePassive = 0; // passive cookies with no buffs (for comparison)
  let passiveMultTimeSum = 0; // integral of passive multiplier (for avg)

  let goldenCount = 0;
  let comboCount = 0; // click frenzy that overlapped a frenzy

  for (; t < seconds; t += dt) {
    // Spawn?
    if (t >= nextSpawn) {
      goldenCount++;
      const eff = pickEffect(rng);
      const base = getBase(t);
      const passiveMultNow =
        (frenzyUntil > t ? FRENZY_MULT : 1) *
        (buildingSpecialUntil > t ? buildingSpecialMult : 1);
      const effectiveCps = base * passiveMultNow;
      if (eff === "lucky") {
        const bank = getBank(t);
        const gain = Math.min(0.15 * bank, 900 * effectiveCps) + 13;
        fromLucky += gain;
      } else if (eff === "frenzy") {
        frenzyUntil = t + FRENZY_DUR * cfg.durMult;
        // Grimoire: summon Click Frenzy on demand to combo with this Frenzy.
        // Expected value per frenzy (fractional allowed) applied as probability.
        if (cfg.grimoireCombosPerFrenzy > 0) {
          const ev = cfg.grimoireCombosPerFrenzy;
          const whole = Math.floor(ev);
          const frac = ev - whole;
          const fires = whole + (rng() < frac ? 1 : 0);
          if (fires > 0) {
            clickFrenzyUntil = Math.max(clickFrenzyUntil, t + CLICKFRENZY_DUR * cfg.durMult * fires);
            comboCount += fires;
          }
        }
      } else if (eff === "buildingSpecial") {
        // N/10 boost; approximate N as "a meaningful stack" -> use x1.5 unless
        // caller supplies building count via config.buildingSpecialMult.
        buildingSpecialMult = cfg.buildingSpecialMult || 4; // (N=30 -> 1+30/10=4)
        buildingSpecialUntil = t + BUILDINGSPECIAL_DUR * cfg.durMult;
      } else if (eff === "clickFrenzy") {
        clickFrenzyUntil = t + CLICKFRENZY_DUR * cfg.durMult;
        if (frenzyUntil > t) comboCount++;
      }
      nextSpawn = t + sampleInterval(cfg, rng);
    }

    // Accrue over this dt.
    const base = getBase(t);
    const frenzyOn = frenzyUntil > t;
    const bsOn = buildingSpecialUntil > t;
    const passiveMult = (frenzyOn ? FRENZY_MULT : 1) * (bsOn ? buildingSpecialMult : 1);
    passiveMultTimeSum += passiveMult * dt;
    basePassive += base * dt;
    fromFrenzyPassive += base * (passiveMult - 1) * dt;

    // Clicking. Per-click value = clickCpsFraction * effectivePassiveCps, times
    // 777 during Click Frenzy. Click Frenzy multiplies CLICKS only, but the
    // click value itself already rides on the (frenzy-boosted) CpS, so a Click
    // Frenzy landing during a Frenzy multiplies a value that is itself 7x — the
    // combo.
    const clickValue = cfg.clickCpsFraction * base * passiveMult;
    const clicks = cfg.clicksPerSec * dt;
    if (clickFrenzyUntil > t) {
      fromComboClicks += clicks * clickValue * CLICKFRENZY_MULT;
    } else {
      fromClicks += clicks * clickValue;
    }
  }

  const total = fromClicks + fromComboClicks + fromLucky + fromFrenzyPassive;
  return {
    fromClicks,
    fromComboClicks,
    fromLucky,
    fromFrenzyPassive,
    basePassive,
    total,
    avgPassiveMult: passiveMultTimeSum / seconds,
    goldenCount,
    comboCount,
  };
}

module.exports = {
  simulateWindow,
  makeConfig,
  meanInterval,
  EFFECTS,
  FRENZY_MULT,
  FRENZY_DUR,
  CLICKFRENZY_MULT,
  CLICKFRENZY_DUR,
};
