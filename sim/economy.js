// Cookie Clicker economy model (standalone, for the buyer-strategy benchmark).
//
// This does NOT touch the extension. It reproduces the parts of the game that
// the auto-buyer's decisions actually depend on, closely enough to compare two
// purchasing strategies fairly on the same simulated run:
//
//   - the 20 standard buildings, with the game's real base prices and base CpS,
//   - the ×1.15 price growth per owned unit (Game.priceIncrease = 1.15),
//   - a global CpS multiplier (upgrades + milk + prestige folded into one knob),
//   - CpS accrual over time and cookie spending on purchases.
//
// It deliberately leaves out golden cookies, minigames, synergy upgrades, and
// achievements. Those matter for the ABSOLUTE optimum, but including them would
// make the two strategies incomparable for the specific question we're testing:
// "given the same economy, how much does the BUY-ORDERING metric cost you?"
// Both strategies run against this identical model, so the delta isolates the
// ranking metric, which is exactly the thing under review.
//
// Building data: base price and base CpS per building, transcribed from the
// game's Game.Objects definitions (CcSim uses the same canonical values).
"use strict";

// [name, basePrice, baseCps]
const BUILDING_DATA = [
  ["Cursor", 15, 0.1],
  ["Grandma", 100, 1],
  ["Farm", 1100, 8],
  ["Mine", 12000, 47],
  ["Factory", 130000, 260],
  ["Bank", 1400000, 1400],
  ["Temple", 20000000, 7800],
  ["Wizard tower", 330000000, 44000],
  ["Shipment", 5100000000, 260000],
  ["Alchemy lab", 75000000000, 1600000],
  ["Portal", 1000000000000, 10000000],
  ["Time machine", 14000000000000, 65000000],
  ["Antimatter condenser", 170000000000000, 430000000],
  ["Prism", 2100000000000000, 2900000000],
  ["Chancemaker", 26000000000000000, 21000000000],
  ["Fractal engine", 310000000000000000, 150000000000],
  ["Javascript console", 71000000000000000000, 1100000000000],
  ["Idleverse", 12000000000000000000000, 8300000000000],
  ["Cortex baker", 1900000000000000000000000, 64000000000000],
  ["You", 540000000000000000000000000, 510000000000000],
];

const PRICE_INCREASE = 1.15; // Game.priceIncrease

class Economy {
  // globalMult models everything outside raw building count: CpS upgrades,
  // milk/kitten multipliers, prestige. Held constant across both strategies so
  // the comparison is apples-to-apples. Default 1.0 (no multiplier).
  constructor({ startCookies = 0, globalMult = 1 } = {}) {
    this.cookies = startCookies;
    this.globalMult = globalMult;
    this.buildings = BUILDING_DATA.map(([name, basePrice, baseCps]) => ({
      name,
      basePrice,
      baseCps,
      amount: 0,
    }));
    this.cookiesBaked = startCookies; // total ever, for reporting
  }

  // Price of the NEXT unit of building i: basePrice * 1.15^amount, ceiled as the
  // game does (Game.Objects[...].getPrice uses Math.ceil on the scaled price).
  price(i) {
    const b = this.buildings[i];
    return Math.ceil(b.basePrice * Math.pow(PRICE_INCREASE, b.amount));
  }

  // Current total CpS: sum(amount * baseCps) * globalMult.
  cps() {
    let raw = 0;
    for (const b of this.buildings) raw += b.amount * b.baseCps;
    return raw * this.globalMult;
  }

  // Marginal CpS of one more of building i (what the extension's
  // buildingMarginalCps computes: per-unit baseCps * globalMult).
  marginalCps(i) {
    return this.buildings[i].baseCps * this.globalMult;
  }

  // Can we afford one more of building i right now?
  canAfford(i) {
    return this.cookies >= this.price(i);
  }

  // Buy one more of building i. Returns true if it happened.
  buy(i) {
    const p = this.price(i);
    if (this.cookies < p) return false;
    this.cookies -= p;
    this.buildings[i].amount += 1;
    return true;
  }

  // Advance the simulation by dt seconds: bake cookies at the current CpS.
  tick(dt) {
    const earned = this.cps() * dt;
    this.cookies += earned;
    this.cookiesBaked += earned;
  }

  // A cheap snapshot for save/restore (strategies may want to look ahead).
  snapshot() {
    return {
      cookies: this.cookies,
      amounts: this.buildings.map((b) => b.amount),
      cookiesBaked: this.cookiesBaked,
    };
  }

  restore(s) {
    this.cookies = s.cookies;
    this.cookiesBaked = s.cookiesBaked;
    for (let i = 0; i < this.buildings.length; i++) {
      this.buildings[i].amount = s.amounts[i];
    }
  }
}

module.exports = { Economy, BUILDING_DATA, PRICE_INCREASE };
