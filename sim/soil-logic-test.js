// Standalone test of the auto-soil choice for the unlock crossbreeder (mirrors
// soilUsable/bestUnlockSoil in page.js). Verifies that "Auto" picks wood chips
// only when enough Farms are owned to use it, and falls back to clay otherwise.
"use strict";

const SOIL = { dirt: 0, fertilizer: 1, clay: 2, pebbles: 3, woodchips: 4 };

// Mirror of page.js soilUsable(): a soil is usable when farms owned >= soil.req.
function soilUsable(farm, soilId) {
  try {
    const soil = farm.soilsById && farm.soilsById[soilId];
    const farms = farm.parent ? farm.parent.amount : 0;
    if (!soil) return false;
    const req = typeof soil.req === "number" ? soil.req : 0;
    return farms >= req;
  } catch (e) {
    return false;
  }
}

function bestUnlockSoil(farm) {
  return soilUsable(farm, SOIL.woodchips) ? SOIL.woodchips : SOIL.clay;
}

// Mock farm with soilsById carrying the game's real req values and a Farm count.
function makeFarm(farms) {
  return {
    parent: { amount: farms },
    soilsById: [
      { req: 0 },   // dirt
      { req: 50 },  // fertilizer
      { req: 100 }, // clay
      { req: 200 }, // pebbles
      { req: 300 }, // woodchips
    ],
  };
}

let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) pass++; else { fail++; console.log("  FAIL:", name); } };

check("0 farms -> clay", bestUnlockSoil(makeFarm(0)) === SOIL.clay);
check("100 farms (clay ok, no woodchips) -> clay", bestUnlockSoil(makeFarm(100)) === SOIL.clay);
check("299 farms -> still clay", bestUnlockSoil(makeFarm(299)) === SOIL.clay);
check("300 farms -> wood chips", bestUnlockSoil(makeFarm(300)) === SOIL.woodchips);
check("500 farms -> wood chips", bestUnlockSoil(makeFarm(500)) === SOIL.woodchips);
check("woodchips usable at exactly req", soilUsable(makeFarm(300), SOIL.woodchips) === true);
check("woodchips not usable below req", soilUsable(makeFarm(250), SOIL.woodchips) === false);
// Safety: missing soilsById must not throw and must not claim usable.
check("missing soilsById is safe", soilUsable({ parent: { amount: 1000 } }, SOIL.woodchips) === false);

console.log(`\nsoil-logic-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
