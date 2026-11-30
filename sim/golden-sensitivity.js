// Sensitivity analysis: the golden/clicking contributions depend on two
// assumptions that vary a lot between real saves:
//   - clickCpsFraction: how much a single click is worth, as a fraction of CpS
//     (depends on cursor upgrades / "fingers" synergies). Range ~0.001..0.05.
//   - clicksPerSec: the question fixes this at 50, but we also show 0 and 15.
// This shows how the headline "total / passive" multiple moves across them, so
// the conclusions are reported as ranges, not a single fragile number.
"use strict";

const { simulateWindow } = require("./golden");

function avgTotal({ seconds, baseCps, config, seeds = 150 }) {
  let passiveExtra = 0, lucky = 0, clickBase = 0, clickCombo = 0, combos = 0, golden = 0;
  for (let s = 0; s < seeds; s++) {
    const r = simulateWindow({ seconds, baseCps, config, seed: 500 + s * 7919 });
    passiveExtra += r.fromFrenzyPassive;
    lucky += r.fromLucky;
    clickBase += r.fromClicks;
    clickCombo += r.fromComboClicks;
    combos += r.comboCount;
    golden += r.goldenCount;
  }
  const n = seeds;
  return {
    passiveExtra: passiveExtra / n, lucky: lucky / n,
    clickBase: clickBase / n, clickCombo: clickCombo / n,
    combos: combos / n, golden: golden / n,
  };
}

const seconds = 3600;
const baseCps = 1e7; // scale-invariant, any value works
const passive = baseCps * seconds;

console.log("Sensitivity of 'total / passive income' over 1 hour\n");
console.log("Rows = click value (fraction of CpS per click); Cols = clicks/sec");
console.log("Each cell: total income as a multiple of passive-buildings-only income.\n");

const fractions = [0.001, 0.005, 0.01, 0.02, 0.05];
const rates = [0, 15, 50];

// header
let header = "  clickFrac \\ cps |";
for (const r of rates) header += `   ${String(r).padStart(4)}/s`;
console.log(header);
console.log("  " + "-".repeat(header.length - 2));

for (const frac of fractions) {
  let line = `  ${frac.toFixed(3).padStart(14)} |`;
  for (const rate of rates) {
    const a = avgTotal({ seconds, baseCps, config: { clicksPerSec: rate, clickCpsFraction: frac } });
    const total = passive + a.passiveExtra + a.lucky + a.clickBase + a.clickCombo;
    line += `  ${(total / passive).toFixed(2).padStart(6)}x`;
  }
  console.log(line);
}

// Also break down the 50/s, 0.01 case into shares for reference.
function breakdown(label, cfg) {
  const a = avgTotal({ seconds, baseCps, config: cfg });
  const total = passive + a.passiveExtra + a.lucky + a.clickBase + a.clickCombo;
  console.log(`\n${label} (shares of total; total=${(total / passive).toFixed(2)}x passive):`);
  console.log(`  passive buildings      : ${(passive / total * 100).toFixed(1)}%`);
  console.log(`  golden passive (Frenzy): ${(a.passiveExtra / total * 100).toFixed(1)}%`);
  console.log(`  Lucky! payouts         : ${(a.lucky / total * 100).toFixed(1)}%`);
  console.log(`  clicking (solo)        : ${(a.clickBase / total * 100).toFixed(1)}%`);
  console.log(`  click combo (CF)       : ${(a.clickCombo / total * 100).toFixed(1)}%`);
  console.log(`  (mean ${a.golden.toFixed(1)} golden/hr, ${a.combos.toFixed(2)} Frenzy+ClickFrenzy combos/hr)`);
}

// Natural combos only vs Grimoire-summoned combos (the extension's grimoire
// feature). ~25% success per cast and mana refills over a frenzy, so roughly
// 1 summoned Click Frenzy per Frenzy is a reasonable "bot actively comboing"
// figure.
breakdown("Natural combos only @ 50 clk/s, clickFrac=0.01",
  { clicksPerSec: 50, clickCpsFraction: 0.01, grimoireCombosPerFrenzy: 0 });
breakdown("Grimoire comboing @ 50 clk/s, clickFrac=0.01 (~1 Click Frenzy per Frenzy)",
  { clicksPerSec: 50, clickCpsFraction: 0.01, grimoireCombosPerFrenzy: 1 });
