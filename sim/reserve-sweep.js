// Does a cookie reserve help the ACTUAL buyer in the combo economy, and if so
// how much? Sweep the reserve % (the real extension knob) with everything else
// fixed, in the full active-combo setup. This replaces the earlier broken A/B
// (which forced a 100-min reserve and crippled CpS).
"use strict";

const { IntegratedSim } = require("./integrated");
const { currentStrategy } = require("./strategies");

const DT = 0.2;

function buyerCurrent(sim, reservePct) {
  if (sim.buyerPaused()) return;
  const real = sim.econ.cookies;
  const spendable = real * (1 - reservePct);
  const held = real - spendable;
  sim.econ.cookies = spendable;
  currentStrategy(sim.econ, { patience: 2 });
  sim.econ.cookies += held;
}

function run({ minutes, globalMult, config, reservePct, seed }) {
  const sim = new IntegratedSim({ startCookies: 15, globalMult, config, seed });
  const steps = Math.round(minutes * 60 / DT);
  for (let s = 0; s < steps; s++) {
    sim.t = s * DT;
    if (sim.t >= sim.nextSpawn) sim.spawnGolden();
    sim.expireBuffs();
    buyerCurrent(sim, reservePct);
    sim.accrue(DT);
  }
  return sim;
}

function avg({ minutes, globalMult, config, reservePct, seeds = 150 }) {
  let baked = 0, lucky = 0, cps = 0;
  for (let s = 0; s < seeds; s++) {
    const sim = run({ minutes, globalMult, config, reservePct, seed: 101 + s * 6271 });
    baked += sim.econ.cookiesBaked;
    lucky += sim.income.lucky;
    cps += sim.passiveCps();
  }
  return { baked: baked / seeds, lucky: lucky / seeds, cps: cps / seeds };
}

function fmt(n) { return Math.abs(n) >= 1e6 ? n.toExponential(3) : n.toLocaleString("en-US", { maximumFractionDigits: 0 }); }

function sweep(label, { minutes, globalMult, config }) {
  console.log(`\n=== ${label} ===`);
  console.log(`  ${minutes}min mult=${globalMult} clk=${config.clicksPerSec}/s grimoire=${config.grimoireCombosPerFrenzy||0} godzamok=${!!config.godzamok}`);
  const reserves = [0, 0.05, 0.1, 0.25, 0.5, 0.75];
  let baseline = null;
  const results = [];
  for (const r of reserves) {
    const a = avg({ minutes, globalMult, config, reservePct: r });
    if (baseline === null) baseline = a.baked;
    const rel = (a.baked / baseline - 1) * 100;
    results.push({ r, baked: a.baked, lucky: a.lucky, cps: a.cps, rel });
    console.log(`  reserve ${String((r*100)|0).padStart(2)}% : baked=${fmt(a.baked).padStart(10)}  cps=${fmt(a.cps).padStart(10)}  lucky=${fmt(a.lucky).padStart(10)}  (${rel>=0?"+":""}${rel.toFixed(1)}% vs 0%)`);
  }
  // best reserve
  const best = results.reduce((m, x) => (x.baked > m.baked ? x : m), results[0]);
  console.log(`  -> best reserve: ${((best.r*100)|0)}% (${best.rel>=0?"+":""}${best.rel.toFixed(1)}% vs no reserve)`);
  return best;
}

console.log("Reserve-% sweep for the ACTUAL buyer, inside the combo economy");

const base = { clicksPerSec: 50, clickCpsFraction: 0.01 };
sweep("Natural golden only", { minutes: 60, globalMult: 10, config: { ...base } });
sweep("Grimoire combos (~1/frenzy)", { minutes: 60, globalMult: 10, config: { ...base, grimoireCombosPerFrenzy: 1 } });
sweep("Grimoire + Godzamok", { minutes: 60, globalMult: 10, config: { ...base, grimoireCombosPerFrenzy: 1, godzamok: true, godzamokSellPct: 50 } });
