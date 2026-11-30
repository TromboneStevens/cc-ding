// End-to-end simulation: the ACTUAL buyer runs inside the golden-cookie/combo
// economy, on one shared cookie bank. This is what the earlier sims didn't do —
// they tested purchase ordering and combo income separately. Here they share a
// bank and interact: purchases grow CpS, CpS grows combo payouts, combos refill
// the bank the buyer spends, and the cookie-reserve knob trades spending against
// Lucky payouts.
//
// It reuses economy.js (buildings/pricing/CpS) and the golden.js mechanics, but
// drives them together on a common clock. Neither file is modified.
//
// A buyer is a function (econ, ctx) => void, same contract as strategies.js:
// econ.cps() returns PASSIVE CpS (buildings * globalMult), which is exactly what
// the real extension's ranker measures (a uniform frenzy multiplier doesn't
// change payback ORDER, so passive is the faithful ranking input). The buff
// multiplier is applied by the sim when actually baking cookies.
"use strict";

const { Economy } = require("./economy");
const {
  makeConfig, FRENZY_MULT, FRENZY_DUR, CLICKFRENZY_MULT, CLICKFRENZY_DUR,
} = require("./golden");

// golden.js exports the config builder and the effect constants; its spawn
// sampler is internal, so we keep a local copy (same formula + constants) at
// the bottom of this file so the two stay in sync without modifying golden.js.

class IntegratedSim {
  constructor({ startCookies = 15, globalMult = 1, config = {}, seed = 1 } = {}) {
    this.econ = new Economy({ startCookies, globalMult });
    this.cfg = makeConfig(config);
    this.rng = mulberry32(seed);
    this.t = 0;

    // buff state
    this.frenzyUntil = -1;
    this.clickFrenzyUntil = -1;
    this.bsUntil = -1;
    this.bsMult = 1;

    // accounting
    this.income = {
      passive: 0, frenzyPassive: 0, lucky: 0, clicksSolo: 0, clicksCombo: 0,
    };
    this.goldenCount = 0;
    this.comboCount = 0;

    this.nextSpawn = sampleInterval(this.cfg, this.rng);

    // godzamok combo state (sell-on-frenzy). Modeled simply: when a frenzy
    // starts and godzamok is enabled, sell a % of buildings for an instant
    // click-power stack, and the buyer is PAUSED from rebuying until the frenzy
    // ends (matching the extension's gzState gate), then rebuy.
    this.godzamok = !!config.godzamok;
    this.gzSoldValue = 0;
    this.gzActive = false;
    this.gzClickBonus = 0; // extra flat click multiplier during the sell combo
  }

  // PASSIVE CpS (what the ranker sees). Buffs are NOT folded in here.
  passiveCps() {
    return this.econ.cps();
  }

  // Effective passive CpS right now including Frenzy / Building Special.
  buffMult() {
    let m = 1;
    if (this.frenzyUntil > this.t) m *= FRENZY_MULT;
    if (this.bsUntil > this.t) m *= this.bsMult;
    return m;
  }

  bank() {
    return this.econ.cookies;
  }

  // Per-click value: a fraction of effective (buffed) passive CpS, times the
  // Click Frenzy multiplier when active, times any Godzamok click bonus.
  clickValue() {
    const eff = this.passiveCps() * this.buffMult();
    let v = this.cfg.clickCpsFraction * eff;
    if (this.clickFrenzyUntil > this.t) v *= CLICKFRENZY_MULT;
    if (this.gzActive) v *= 1 + this.gzClickBonus;
    return v;
  }

  spawnGolden() {
    this.goldenCount++;
    const eff = this.passiveCps() * this.buffMult();
    const r = this.rng();
    // same effect split as golden.js
    if (r < 0.4) {
      // Lucky!
      const gain = Math.min(0.15 * this.bank(), 900 * eff) + 13;
      this.econ.cookies += gain;
      this.econ.cookiesBaked += gain;
      this.income.lucky += gain;
    } else if (r < 0.8) {
      // Frenzy
      this.frenzyUntil = this.t + FRENZY_DUR * this.cfg.durMult;
      this.onFrenzyStart();
    } else if (r < 0.88) {
      // Building special
      this.bsMult = this.cfg.buildingSpecialMult || 4;
      this.bsUntil = this.t + 30 * this.cfg.durMult;
    } else if (r < 0.91) {
      // Click frenzy
      this.clickFrenzyUntil = this.t + CLICKFRENZY_DUR * this.cfg.durMult;
      if (this.frenzyUntil > this.t) this.comboCount++;
    }
    // else: rare/other -> ignored (base-game, no auras)
    this.nextSpawn = this.t + sampleInterval(this.cfg, this.rng);
  }

  // Grimoire: summon Click Frenzy on demand when a Frenzy starts.
  onFrenzyStart() {
    // Grimoire-summoned click frenzies
    const ev = this.cfg.grimoireCombosPerFrenzy || 0;
    if (ev > 0) {
      const whole = Math.floor(ev);
      const frac = ev - whole;
      const fires = whole + (this.rng() < frac ? 1 : 0);
      if (fires > 0) {
        this.clickFrenzyUntil = Math.max(
          this.clickFrenzyUntil,
          this.t + CLICKFRENZY_DUR * this.cfg.durMult * fires
        );
        this.comboCount += fires;
      }
    }
    // Godzamok: sell a chunk of buildings for a click-power stack.
    if (this.godzamok && !this.gzActive) {
      this.applyGodzamokSell();
    }
  }

  // Simplified Godzamok: sell sellPct of every building; the Devastation bonus
  // raises click power by (#sold * k). We bank the sell refund and set a click
  // bonus for the duration of the frenzy, then rebuy after.
  applyGodzamokSell() {
    const pct = (this.cfg.godzamokSellPct || 50) / 100;
    let sold = 0;
    let refund = 0;
    for (const b of this.econ.buildings) {
      const n = Math.floor(b.amount * pct);
      if (n <= 0) continue;
      // refund ~ sum of recent prices; approximate as n * current price * 0.5
      // (the game refunds ~half the buy price per building).
      for (let k = 0; k < n; k++) {
        b.amount -= 1;
        refund += Math.ceil(b.basePrice * Math.pow(1.15, b.amount)) * 0.5;
      }
      sold += n;
    }
    this.econ.cookies += refund;
    this.gzSoldValue = refund;
    this.gzActive = true;
    // Devastation: each sold building adds flat click power. Model as a bonus
    // multiplier on click value proportional to buildings sold (capped).
    this.gzClickBonus = Math.min(sold * 0.1, 50); // tunable; capped
  }

  endGodzamok() {
    if (!this.gzActive) return;
    // Rebuy: spend the refund back on the cheapest buildings (restore roughly
    // the sold count). Simplified: just buy back until we've spent ~refund.
    let budget = this.gzSoldValue;
    let guard = 0;
    while (budget > 0 && guard++ < 100000) {
      // cheapest building
      let ci = -1, cp = Infinity;
      for (let i = 0; i < this.econ.buildings.length; i++) {
        const p = this.econ.price(i);
        if (p < cp) { cp = p; ci = i; }
      }
      if (ci < 0 || cp > budget) break;
      this.econ.buy(ci);
      budget -= cp;
    }
    this.gzActive = false;
    this.gzClickBonus = 0;
    this.gzSoldValue = 0;
  }

  // Is the buyer paused (Godzamok combo in progress)?
  buyerPaused() {
    return this.gzActive;
  }

  // Advance dt seconds: accrue passive (buffed) + clicking income.
  accrue(dt) {
    const base = this.passiveCps();
    const mult = this.buffMult();
    this.income.passive += base * dt;
    this.income.frenzyPassive += base * (mult - 1) * dt;
    const baked = base * mult * dt;
    this.econ.cookies += baked;
    this.econ.cookiesBaked += baked;

    // clicking
    const clicks = this.cfg.clicksPerSec * dt;
    const cv = this.clickValue();
    const clickIncome = clicks * cv;
    this.econ.cookies += clickIncome;
    this.econ.cookiesBaked += clickIncome;
    if (this.clickFrenzyUntil > this.t) this.income.clicksCombo += clickIncome;
    else this.income.clicksSolo += clickIncome;
  }

  // End buffs whose time has passed (handles Godzamok rebuy at frenzy end).
  expireBuffs() {
    if (this.gzActive && this.frenzyUntil <= this.t) this.endGodzamok();
  }
}

// --- local copies of golden.js's spawn helpers (same constants) -------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function sampleInterval(cfg, rng) {
  const T = cfg.tMax - cfg.tMin;
  const c = rng();
  const inner = -(Math.pow(T, 5) / 5) * Math.log(1 - c);
  let t = Math.pow(inner, 1 / 6) + cfg.tMin;
  if (t < cfg.tMin) t = cfg.tMin;
  if (t > cfg.tMax) t = cfg.tMax;
  return t;
}

module.exports = { IntegratedSim };
