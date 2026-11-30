// Standalone test of the autonomous season-grinder logic (mirrors tickSeason in
// page.js). Mocks the game's season API + drop pools to verify: no-op without
// the switcher, stay-don't-thrash, pick-richest-exhausted, reserve gating,
// switch cap, Business-Day skipped, and stop-when-complete.
"use strict";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const SEASON_GRIND = [
  { key: "valentines", trigger: "Lovesick biscuit", pools: [["heartDrops", "GetHowManyHeartDrops"]] },
  { key: "christmas", trigger: "Festive biscuit", pools: [["santaDrops", "GetHowManySantaDrops"], ["reindeerDrops", "GetHowManyReindeerDrops"]] },
  { key: "easter", trigger: "Bunny biscuit", pools: [["easterEggs", "GetHowManyEggs"]] },
  { key: "halloween", trigger: "Ghostly biscuit", pools: [["halloweenDrops", "GetHowManyHalloweenDrops"]] },
];

function seasonRemaining(entry, Game) {
  let remaining = 0;
  for (const [arrName, fnName] of entry.pools) {
    const arr = Game[arrName];
    const fn = Game[fnName];
    if (!Array.isArray(arr) || typeof fn !== "function") continue;
    let owned = 0;
    try { owned = fn() | 0; } catch (e) { owned = 0; }
    remaining += Math.max(0, arr.length - owned);
  }
  return remaining;
}

// Returns the season key it switched to, or a reason string if it didn't.
function tickSeason(Game, settings) {
  if (!settings.autoSeason) return "disabled";
  if (typeof Game.Has !== "function" || !Game.Has("Season switcher")) return "no-switcher";
  if (!Game.seasons || !Game.Upgrades) return "no-api";

  const maxSwitches = Math.max(0, clamp(settings.seasonMaxSwitches, 0, 1000));
  const used = Game.seasonUses | 0;
  const status = SEASON_GRIND.map((e) => ({ entry: e, remaining: seasonRemaining(e, Game) }));
  const current = Game.season || "";
  const currentInfo = status.find((s) => s.entry.key === current);

  if (currentInfo && currentInfo.remaining > 0) return "stay:" + current;

  let best = null;
  for (const s of status) {
    if (s.remaining <= 0) continue;
    if (s.entry.key === current) continue;
    if (!best || s.remaining > best.remaining) best = s;
  }
  if (!best) return "all-complete";
  if (used >= maxSwitches) return "cap-reached";

  const up = Game.Upgrades[best.entry.trigger];
  if (!up) return "no-upgrade";
  let price = 0;
  try { price = up.getPrice(); } catch (e) { return "price-threw"; }
  const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
  const spendable = Game.cookies * (1 - reservePct);
  if (!(price > 0) || price > spendable) return "cant-afford";

  // simulate buy
  up.buy();
  Game.seasonUses = used + 1;
  Game.season = best.entry.key;
  return "switch:" + best.entry.key;
}

// Build a mock game. `owned` maps pool-counter fn name -> owned count.
function makeGame({ hasSwitcher = true, season = "", seasonUses = 0, cookies = 1e12, price = 1e9, owned = {} } = {}) {
  const pools = {
    heartDrops: 7, santaDrops: 14, reindeerDrops: 7, easterEggs: 20, halloweenDrops: 7,
  };
  const Game = {
    season, seasonUses, cookies,
    Has: (n) => (n === "Season switcher" ? hasSwitcher : false),
    seasons: { christmas: {}, valentines: {}, fools: {}, easter: {}, halloween: {} },
    Upgrades: {},
  };
  for (const [name, len] of Object.entries(pools)) Game[name] = new Array(len).fill(0);
  const counters = {
    GetHowManyHeartDrops: "heartDrops", GetHowManySantaDrops: "santaDrops",
    GetHowManyReindeerDrops: "reindeerDrops", GetHowManyEggs: "easterEggs",
    GetHowManyHalloweenDrops: "halloweenDrops",
  };
  for (const [fn, pool] of Object.entries(counters)) {
    const o = owned[fn] != null ? owned[fn] : pools[pool]; // default: fully owned
    Game[fn] = () => o;
  }
  for (const e of SEASON_GRIND) Game.Upgrades[e.trigger] = { getPrice: () => price, buy() {} };
  return Game;
}

let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) pass++; else { fail++; console.log("  FAIL:", name); } };

// 1) disabled
check("disabled no-op", tickSeason(makeGame({}), { autoSeason: false, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "disabled");

// 2) no switcher owned
check("no switcher", tickSeason(makeGame({ hasSwitcher: false }), { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "no-switcher");

// 3) all drops owned -> nothing to grind
check("all complete", tickSeason(makeGame({ season: "" }), { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "all-complete");

// 4) current season has drops -> stay (don't thrash)
{
  const g = makeGame({ season: "christmas", owned: { GetHowManySantaDrops: 2 } }); // 12 santa remaining
  check("stay when current has drops", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "stay:christmas");
}

// 5) current exhausted, others have drops -> switch to richest (christmas 14>7)
{
  const g = makeGame({ season: "valentines", owned: { GetHowManyHeartDrops: 7, GetHowManySantaDrops: 0, GetHowManyReindeerDrops: 0, GetHowManyEggs: 20, GetHowManyHalloweenDrops: 0 } });
  // valentines done(0), christmas 14+7=21, easter 0, halloween 7 -> pick christmas
  check("switch to richest", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "switch:christmas");
}

// 6) no season active, something to grind -> switch
{
  const g = makeGame({ season: "", owned: { GetHowManyHalloweenDrops: 0, GetHowManyHeartDrops: 7, GetHowManySantaDrops: 14, GetHowManyReindeerDrops: 7, GetHowManyEggs: 20 } });
  check("switch from none", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "switch:halloween");
}

// 7) reserve blocks when biscuit unaffordable
{
  const g = makeGame({ season: "", cookies: 2e9, price: 1.5e9, owned: { GetHowManyHeartDrops: 0, GetHowManySantaDrops: 14, GetHowManyReindeerDrops: 7, GetHowManyEggs: 20, GetHowManyHalloweenDrops: 7 } });
  // 50% reserve -> spendable 1e9 < 1.5e9
  check("reserve blocks", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 50 }) === "cant-afford");
}

// 8) switch cap reached
{
  const g = makeGame({ season: "", seasonUses: 30, owned: { GetHowManyHeartDrops: 0, GetHowManySantaDrops: 14, GetHowManyReindeerDrops: 7, GetHowManyEggs: 20, GetHowManyHalloweenDrops: 7 } });
  check("cap reached", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "cap-reached");
}

// 9) Business Day never chosen (it's not in SEASON_GRIND): even if we're in it
//    and it's "exhausted", we switch to a real drop season.
{
  const g = makeGame({ season: "fools", owned: { GetHowManyHeartDrops: 0, GetHowManySantaDrops: 14, GetHowManyReindeerDrops: 7, GetHowManyEggs: 20, GetHowManyHalloweenDrops: 7 } });
  check("business day skipped, grind valentines", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "switch:valentines");
}

// 10) missing pools/counters -> treated as 0 remaining -> all-complete (safe)
{
  const g = makeGame({ season: "" });
  delete g.heartDrops; delete g.GetHowManyHeartDrops;
  // remove all so nothing measurable remains
  for (const k of ["santaDrops","reindeerDrops","easterEggs","halloweenDrops"]) delete g[k];
  check("missing API is safe", tickSeason(g, { autoSeason: true, seasonMaxSwitches: 30, optimizerReservePct: 0 }) === "all-complete");
}

console.log(`\nseason-logic-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
