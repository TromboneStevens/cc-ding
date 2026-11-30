// Standalone test of the broker auto-hire logic (mirrors tickBrokers in
// page.js). Mocks the game's Bank minigame + globals to verify: respects the
// target, the game max, the reserve, affordability, and one-buy-per-tick.
"use strict";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Re-implementation of tickBrokers' decision + effect, matching page.js exactly.
function tickBrokers(S, settings, Game, hasButton) {
  if (!settings.stockAutoBroker) return "disabled";
  if (typeof S.getMaxBrokers !== "function" || typeof S.getBrokerPrice !== "function") return "noapi";
  const have = S.brokers | 0;
  const gameMax = Math.max(0, S.getMaxBrokers() | 0);
  const want = clamp(Number(settings.stockBrokerTarget) || 0, 0, 1000);
  const target = Math.min(want, gameMax);
  if (have >= target) return "at-target";

  let price = 0;
  try { price = S.getBrokerPrice(); } catch (e) { return "price-threw"; }
  if (!(price > 0)) return "bad-price";

  const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
  const spendable = Game.cookies * (1 - reservePct);
  if (price > spendable) return "cant-afford";

  let ok = false;
  if (hasButton) {
    const before = S.brokers | 0;
    // simulate the game's button handler guard
    if (S.brokers < gameMax && Game.cookies >= price) { Game.cookies -= price; S.brokers++; }
    ok = (S.brokers | 0) > before;
  }
  if (!ok && S.brokers < gameMax && Game.cookies >= price) {
    Game.cookies -= price; S.brokers++; ok = true;
  }
  return ok ? "bought" : "noop";
}

function makeBank({ brokers = 0, maxBrokers = 200, price = 1200 }) {
  return {
    brokers,
    getMaxBrokers: () => maxBrokers,
    getBrokerPrice: () => price,
  };
}

let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; } else { fail++; console.log("  FAIL:", name); } }

// 1) disabled -> no purchase
{
  const S = makeBank({}); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: false, stockBrokerTarget: 162, optimizerReservePct: 0 }, Game, true);
  check("disabled does nothing", r === "disabled" && S.brokers === 0);
}
// 2) buys one when enabled, affordable, below target
{
  const S = makeBank({ brokers: 0 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 162, optimizerReservePct: 0 }, Game, true);
  check("buys one per tick", r === "bought" && S.brokers === 1 && Game.cookies === 1e9 - 1200);
}
// 3) stops at target
{
  const S = makeBank({ brokers: 59 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 59, optimizerReservePct: 0 }, Game, true);
  check("stops at target", r === "at-target" && S.brokers === 59);
}
// 4) capped by game max even if target higher
{
  const S = makeBank({ brokers: 40, maxBrokers: 40 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 162, optimizerReservePct: 0 }, Game, true);
  check("respects game max", r === "at-target" && S.brokers === 40);
}
// 5) reserve blocks purchase (price > spendable)
{
  const S = makeBank({ price: 1200 }); const Game = { cookies: 2000 };
  // 50% reserve -> spendable 1000 < 1200
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 162, optimizerReservePct: 50 }, Game, true);
  check("reserve blocks when unaffordable", r === "cant-afford" && S.brokers === 0);
}
// 6) reserve allows purchase when spendable covers it
{
  const S = makeBank({ price: 1200 }); const Game = { cookies: 3000 };
  // 50% reserve -> spendable 1500 >= 1200
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 162, optimizerReservePct: 50 }, Game, true);
  check("reserve allows when affordable", r === "bought" && S.brokers === 1);
}
// 7) string target from select UI is coerced
{
  const S = makeBank({ brokers: 0 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: "59", optimizerReservePct: 0 }, Game, true);
  check("string target coerced", r === "bought" && S.brokers === 1);
}
// 8) fallback path works when no button present
{
  const S = makeBank({ brokers: 0 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 162, optimizerReservePct: 0 }, Game, false);
  check("fallback buys without button", r === "bought" && S.brokers === 1);
}
// 9) target 0 => never buys
{
  const S = makeBank({ brokers: 0 }); const Game = { cookies: 1e9 };
  const r = tickBrokers(S, { stockAutoBroker: true, stockBrokerTarget: 0, optimizerReservePct: 0 }, Game, true);
  check("target 0 never buys", r === "at-target" && S.brokers === 0);
}

console.log(`\nbroker-logic-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
