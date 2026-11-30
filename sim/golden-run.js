// Report how much golden cookies (solo vs combos) and constant 50 clicks/sec
// add on top of passive building/upgrade CpS. Monte-Carlo averaged over many
// seeds to smooth out the random spawn timing.
"use strict";

const { simulateWindow, meanInterval, makeConfig } = require("./golden");

function fmt(n) {
  if (!isFinite(n)) return "∞";
  if (Math.abs(n) >= 1e6 || (n !== 0 && Math.abs(n) < 0.01)) return n.toExponential(3);
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

// Average a window over N seeds. `configMods` lets us disable clicking or
// combos to isolate each contribution.
function avg({ seconds, baseCps, config, seeds = 200 }) {
  const acc = {
    fromClicks: 0, fromComboClicks: 0, fromLucky: 0, fromFrenzyPassive: 0,
    basePassive: 0, total: 0, avgPassiveMult: 0, goldenCount: 0, comboCount: 0,
  };
  for (let s = 0; s < seeds; s++) {
    const r = simulateWindow({ seconds, baseCps, config, seed: 1000 + s * 7919 });
    for (const k of Object.keys(acc)) acc[k] += r[k];
  }
  for (const k of Object.keys(acc)) acc[k] /= seeds;
  return acc;
}

// A scenario at a given passive CpS. Banked cookies assumed 100 min of CpS
// (the point where Lucky maxes out), per the wiki's strategy note.
function scenario({ label, baseCps, seconds = 3600, clicksPerSec = 50 }) {
  const bankFn = () => baseCps * 6000; // 100 min * 60 s * CpS

  // 1) Buildings only (no clicking, no golden): the pure passive baseline.
  const passiveOnly = baseCps * seconds;

  // 2) + constant clicking, NO golden cookies (clicks ride on un-buffed CpS).
  const clicksNoGolden = avg({
    seconds, baseCps,
    config: { clicksPerSec, luckyDay: false, serendipity: false, getLucky: false,
              // kill golden effect by making spawns effectively never happen:
              // emulate by setting huge Tmin/Tmax via no-upgrade + we subtract
              // golden below. Simpler: run full then isolate. See note.
            },
  });

  // To cleanly isolate, run three golden configs on the SAME clicking:
  // (a) golden OFF  -> approximate by zero effects: we can't "turn off" spawns
  //     in the model, so instead we measure clicking against passive directly.
  const clickOnlyIncome = baseCps * (makeConfig({ clicksPerSec }).clickCpsFraction) * seconds;

  // (b) golden SOLO (Lucky + Frenzy + BuildingSpecial), clicks present but
  //     Click Frenzy's combo term is the only thing that needs frenzy overlap;
  //     "solo" here = we still let click frenzy happen but report its combo
  //     term separately so you can see solo-vs-combo.
  const full = avg({ seconds, baseCps, config: { clicksPerSec } });

  // Derived views.
  const goldenPassiveExtra = full.fromFrenzyPassive; // Frenzy/BuildingSpecial on CpS
  const luckyExtra = full.fromLucky;                 // solo Lucky payouts
  const clickBase = full.fromClicks;                 // clicking outside click frenzy
  const clickCombo = full.fromComboClicks;           // clicking during click frenzy

  const totalWithAll = passiveOnly + goldenPassiveExtra + luckyExtra + clickBase + clickCombo;

  console.log(`\n=== ${label} (baseCpS=${fmt(baseCps)}, ${seconds}s, ${clicksPerSec} clk/s) ===`);
  console.log(`  mean golden spawns this window : ${full.goldenCount.toFixed(1)}  (combos: ${full.comboCount.toFixed(2)})`);
  console.log(`  avg passive CpS multiplier     : ${full.avgPassiveMult.toFixed(3)}x  (from Frenzy / Building Special)`);
  console.log(`  --- cookies over the window ---`);
  console.log(`  passive buildings only         : ${fmt(passiveOnly)}`);
  console.log(`  + golden passive (Frenzy etc.) : ${fmt(goldenPassiveExtra)}   (+${(goldenPassiveExtra / passiveOnly * 100).toFixed(1)}%)`);
  console.log(`  + Lucky! payouts (solo)        : ${fmt(luckyExtra)}   (+${(luckyExtra / passiveOnly * 100).toFixed(1)}%)`);
  console.log(`  + clicking (outside CF)        : ${fmt(clickBase)}   (+${(clickBase / passiveOnly * 100).toFixed(1)}%)`);
  console.log(`  + clicking combo (Click Frenzy): ${fmt(clickCombo)}   (+${(clickCombo / passiveOnly * 100).toFixed(1)}%)`);
  console.log(`  TOTAL                          : ${fmt(totalWithAll)}   (${(totalWithAll / passiveOnly).toFixed(2)}x passive)`);
  return { label, baseCps, passiveOnly, goldenPassiveExtra, luckyExtra, clickBase, clickCombo, totalWithAll };
}

console.log("Golden-cookie + clicking contribution model");
console.log("(assumes Lucky day + Serendipity + Get lucky owned; 100 min CpS banked)");
console.log(`mean spawn interval with those upgrades: ${meanInterval(makeConfig({})).toFixed(1)}s`);

const rows = [];
rows.push(scenario({ label: "low CpS",  baseCps: 1e3 }));
rows.push(scenario({ label: "mid CpS",  baseCps: 1e7 }));
rows.push(scenario({ label: "high CpS", baseCps: 1e11 }));

console.log("\n--- summary: multiple of passive income (1 hour, 50 clk/s) ---");
for (const r of rows) {
  console.log(
    `  ${r.label.padEnd(10)} total/passive=${(r.totalWithAll / r.passiveOnly).toFixed(2)}x  |  ` +
    `golden+lucky share=${((r.goldenPassiveExtra + r.luckyExtra) / r.totalWithAll * 100).toFixed(1)}%  |  ` +
    `click-combo share=${(r.clickCombo / r.totalWithAll * 100).toFixed(1)}%`
  );
}
