// CC Auto - page-world script.
//
// Runs in the Cookie Clicker page's MAIN world, so it has direct access to the
// game's global `Game` object. It receives settings from the content script
// over window.postMessage and drives the automation on a set of timers.
//
// Nothing here runs until `masterEnabled` is true; each feature also has its
// own toggle. All game access is wrapped so that a missing object (e.g. a
// minigame that isn't unlocked yet) never throws.
(() => {
  "use strict";

  if (window.__ccAutoLoaded) return;
  window.__ccAutoLoaded = true;

  const DEFAULTS = {
    masterEnabled: false,
    autoClick: false,
    clicksPerSecond: 15,
    autoGolden: true,
    autoWrath: false,
    goldenDelayMs: 300,
    autoLump: true,
    autoStock: false,
    stockBuyBelow: 15,
    stockSellAbove: 85,
    autoGarden: false,
    gardenMode: "goldenclover",

    // Optimizer: ranks every building + upgrade by payback time (price divided
    // by the extra CpS it grants) and acts on the best value.
    optimizer: false,
    optimizerAction: "recommend", // "recommend" | "buy"
    optimizerLookahead: true, // don't buy a worse option if a better one is near
    optimizerReservePct: 0, // keep this % of cookies in the bank (golden-cookie safe)
    optimizerBuyUpgrades: true, // include upgrades in the ranking, not just buildings
  };

  let settings = { ...DEFAULTS };

  const log = (...args) => console.log("[CC Auto]", ...args);

  function gameReady() {
    return (
      typeof window.Game === "object" &&
      window.Game &&
      typeof Game.ClickCookie === "function" &&
      Game.ready
    );
  }

  // Safely run a function that touches game internals.
  function guard(fn) {
    try {
      fn();
    } catch (e) {
      // Swallow: the game state can change under us (minigame not loaded,
      // ascension in progress, etc.). Better to skip a tick than to spam.
    }
  }

  function getMinigame(name) {
    const obj = Game.Objects && Game.Objects[name];
    if (!obj || !obj.minigameLoaded || !obj.minigame) return null;
    return obj.minigame;
  }

  // ------------------------------------------------------------------ click
  // Auto-click the big cookie. We throttle to clicksPerSecond; the game
  // registers a click per call to Game.ClickCookie().
  let lastClick = 0;
  function tickClick(now) {
    if (!settings.autoClick) return;
    const cps = Math.max(1, Math.min(50, settings.clicksPerSecond));
    const interval = 1000 / cps;
    if (now - lastClick >= interval) {
      lastClick = now;
      guard(() => Game.ClickCookie());
    }
  }

  // ---------------------------------------------------------------- shimmers
  // Golden cookies and red (wrath) cookies are entries in Game.shimmers.
  // shimmer.type is "golden" (also used for wrath) or "reindeer"; for golden
  // shimmers, shimmer.wrath === 1 marks the red Grandmapocalypse cookie.
  const popScheduled = new WeakSet();
  function tickShimmers() {
    if (!settings.autoGolden && !settings.autoWrath) return;
    const shimmers = Game.shimmers;
    if (!shimmers || !shimmers.length) return;
    for (const sh of shimmers) {
      if (!sh || popScheduled.has(sh)) continue;
      const isWrath = sh.type === "golden" && sh.wrath;
      const wanted =
        sh.type === "reindeer"
          ? settings.autoGolden
          : isWrath
          ? settings.autoWrath
          : settings.autoGolden;
      if (!wanted) continue;
      popScheduled.add(sh);
      const delay = Math.max(0, settings.goldenDelayMs | 0);
      setTimeout(() => guard(() => sh.pop && sh.pop()), delay);
    }
  }

  // ------------------------------------------------------------- sugar lumps
  // Harvest a sugar lump once it's ripe. Avoid the special "golden" lump
  // (type 4) early so it has a chance to over-ripen into more lumps, but still
  // claim it before it rots.
  function tickLump() {
    if (!settings.autoLump) return;
    if (typeof Game.clickLump !== "function") return;
    if (typeof Game.lumpT !== "number") return; // lumps not unlocked yet
    const age = Date.now() - Game.lumpT;
    const ripe = Game.lumpRipeAge;
    const overripe = Game.lumpOverripeAge;
    if (typeof ripe !== "number") return;
    if (Game.lumpCurrentType === 4) {
      // golden lump: wait until shortly before it rots
      if (typeof overripe === "number" && age > overripe - 30000) {
        guard(() => Game.clickLump());
      }
    } else if (age > ripe) {
      guard(() => Game.clickLump());
    }
  }

  // --------------------------------------------------------------- stock mkt
  // Bank minigame. Each good has: val (current price), stock (shares held),
  // id, mode. The market ceiling scales with bank level. We buy low and
  // sell high relative to that ceiling, using the user's thresholds.
  function tickStock() {
    if (!settings.autoStock) return;
    const S = getMinigame("Bank");
    if (!S || !S.goodsById || typeof S.buyGood !== "function") return;

    const level = (S.parent && S.parent.level) || 1;
    const ceiling = 100 + (level - 1) * 3;
    const buyBelow = (ceiling * clamp(settings.stockBuyBelow, 0, 100)) / 100;
    const sellAbove = (ceiling * clamp(settings.stockSellAbove, 0, 100)) / 100;

    for (const good of S.goodsById) {
      if (!good) continue;
      const price = good.val;
      guard(() => {
        if (price <= buyBelow) {
          const room = S.getGoodMaxStock(good) - good.stock;
          if (room > 0) S.buyGood(good.id, room);
        } else if (price >= sellAbove && good.stock > 0) {
          S.sellGood(good.id, good.stock);
        }
      });
    }
  }

  // ------------------------------------------------------------------ garden
  // Farm minigame. plot[y][x] = [plantId+1, age]; 0 means empty.
  // Soil ids: 0 dirt, 1 fertilizer (fast grow), 2 clay (slow, more mutation),
  // 3 pebbles, 4 wood chips (slow aging).
  //
  // Current game API (verified against the live game):
  //   farm.useTool(plantId, x, y)  -> plant a seed on an empty tile
  //   farm.harvest(x, y)           -> harvest/remove the plant on a tile
  //   farm.soil                    -> id of the currently selected soil
  // Soil is switched by clicking the UI button #gardenSoil-<id>. Older game
  // versions exposed farm.clickTile(x, y); we fall back to it if the newer
  // methods are missing.
  const GARDEN = {
    bakeberry: 8, // id in plantsById
    goldenClover: 5,
  };

  function plantTile(farm, plantId, x, y) {
    if (typeof farm.useTool === "function") {
      guard(() => farm.useTool(plantId, x, y));
    } else if (typeof farm.clickTile === "function") {
      farm.seedSelected = plantId;
      guard(() => farm.clickTile(x, y));
    }
  }

  function harvestTile(farm, x, y) {
    if (typeof farm.harvest === "function") {
      guard(() => farm.harvest(x, y));
    } else if (typeof farm.clickTile === "function") {
      guard(() => farm.clickTile(x, y));
    }
  }

  function changeSoil(farm, soilId) {
    if (farm.soil === soilId) return;
    // The game switches soil when its toolbar button is clicked.
    const el = document.getElementById("gardenSoil-" + soilId);
    if (el) guard(() => el.click());
  }

  function gardenHarvestAndReplant(farm, plantId, soilId) {
    changeSoil(farm, soilId);
    const plant = farm.plantsById && farm.plantsById[plantId];
    if (!plant || plant.unlocked !== 1) return;
    const rows = farm.plot.length;
    const cols = farm.plot[0].length;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const tile = farm.plot[y][x];
        if (!tile) continue;
        if (tile[0] === 0) {
          plantTile(farm, plantId, x, y); // empty: plant our crop
        } else if (tile[0] - 1 === plantId) {
          if (tile[1] >= plant.mature) harvestTile(farm, x, y); // mature: harvest
        } else {
          harvestTile(farm, x, y); // other crop/mutation: clear the tile
        }
      }
    }
  }

  function tickGarden() {
    if (!settings.autoGarden) return;
    const farm = getMinigame("Farm");
    if (!farm || !farm.plot) return;
    const canPlant =
      typeof farm.useTool === "function" || typeof farm.clickTile === "function";
    if (!canPlant) return;

    if (settings.gardenMode === "bakeberry") {
      // fertilizer soil for fast cycling of bakeberries (cookie boost on harvest)
      gardenHarvestAndReplant(farm, GARDEN.bakeberry, 1);
    } else if (settings.gardenMode === "goldenclover") {
      // clay soil: golden clovers raise golden-cookie frequency
      gardenHarvestAndReplant(farm, GARDEN.goldenClover, 2);
    } else if (settings.gardenMode === "unlock") {
      // "unlock" mode: leave mutations alone so new species can appear;
      // only harvest matured mutations we don't already have unlocked, to
      // bank them. This is intentionally conservative.
      harvestMatureMutations(farm);
    }
  }

  function harvestMatureMutations(farm) {
    const rows = farm.plot.length;
    const cols = farm.plot[0].length;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const tile = farm.plot[y][x];
        if (!tile || tile[0] === 0) continue;
        const plant = farm.plantsById[tile[0] - 1];
        if (plant && plant.unlocked === 1 && tile[1] >= plant.mature) {
          harvestTile(farm, x, y);
        }
      }
    }
  }

  // ---------------------------------------------------------------- optimizer
  // Rank every available purchase by "payback time": price divided by the extra
  // CpS it grants. The lowest payback time is the best value right now. This is
  // the standard, provably-best short-horizon move for idle games (what the
  // Cookie Monster / Frozen Cookies mods use), and the game gives us the two
  // hard parts directly:
  //   - building.getPrice() / upgrade.getPrice() for the cost
  //   - Game.CalculateGains() to measure the MARGINAL CpS of a purchase, by
  //     simulating it (temporarily) and reading how Game.cookiesPs changes.
  //     Measuring the delta is exact: it folds in synergies and multipliers
  //     that a hand-written formula would get wrong.
  //
  // We do NOT claim to find the globally optimal whole-game sequence (that's
  // intractable). We make the best-value purchase at every moment, with a
  // lookahead so we don't waste cookies on a mediocre buy when a far better one
  // is seconds away.

  // Safely recompute CpS. Returns Game.cookiesPs or 0 on failure.
  function recalcCps() {
    try {
      Game.CalculateGains();
      return Game.cookiesPs || 0;
    } catch (e) {
      return 0;
    }
  }

  // Marginal CpS of buying one more of a building, measured non-destructively:
  // bump amount, recalc, read delta, restore. No cookies spent, price base uses
  // (amount - free) so nothing is corrupted.
  function buildingMarginalCps(b, baseCps) {
    let delta = 0;
    try {
      b.amount++;
      const after = recalcCps();
      b.amount--;
      recalcCps(); // restore
      delta = after - baseCps;
    } catch (e) {
      try {
        b.amount = Math.max(0, b.amount);
        recalcCps();
      } catch (e2) {}
    }
    return delta;
  }

  // Marginal CpS of an upgrade. Most CpS-relevant upgrades are multipliers or
  // unlocks that CalculateGains reads from Game.Has(...) / the upgrade's bought
  // flag. We temporarily mark it bought (WITHOUT running its buyFunction, which
  // could have side effects), recalc, read the delta, and restore. Upgrades
  // whose value isn't raw CpS (toggles, pure-cookie gifts) produce ~0 delta and
  // naturally fall to the bottom of the ranking.
  function upgradeMarginalCps(u, baseCps) {
    let delta = 0;
    const wasBought = u.bought;
    try {
      u.bought = 1;
      const after = recalcCps();
      u.bought = wasBought;
      recalcCps(); // restore
      delta = after - baseCps;
    } catch (e) {
      try {
        u.bought = wasBought;
        recalcCps();
      } catch (e2) {}
    }
    return delta;
  }

  // Build the ranked list of candidate purchases. Each entry:
  //   { kind, name, price, dcps, payback, obj }
  // payback = price / dcps (seconds to recoup), Infinity if no CpS gain.
  function rankPurchases() {
    const baseCps = recalcCps();
    const out = [];

    // Buildings
    if (Game.ObjectsById) {
      for (const b of Game.ObjectsById) {
        if (!b) continue;
        let price;
        try {
          price = b.getPrice();
        } catch (e) {
          continue;
        }
        if (!(price > 0)) continue;
        const dcps = buildingMarginalCps(b, baseCps);
        out.push({
          kind: "building",
          name: b.name,
          price,
          dcps,
          payback: dcps > 0 ? price / dcps : Infinity,
          obj: b,
        });
      }
    }

    // Upgrades currently in the store (unlocked, affordable-or-not, not bought).
    // We only consider cookie-affordable upgrades (pool !== 'prestige'/'tech'
    // debug) that the store would show.
    if (settings.optimizerBuyUpgrades && Game.UpgradesById) {
      for (const u of Game.UpgradesById) {
        if (!u || u.bought) continue;
        if (!u.unlocked) continue;
        if (u.pool === "prestige" || u.pool === "debug" || u.pool === "toggle") continue;
        if (u.priceLumps > 0) continue; // lump-priced, not cookie-priced
        let price;
        try {
          price = u.getPrice();
        } catch (e) {
          continue;
        }
        if (!(price > 0)) continue;
        const dcps = upgradeMarginalCps(u, baseCps);
        // Give a tiny value to zero-CpS but cheap unlock upgrades so they still
        // get bought eventually when nothing better exists and they're trivial.
        out.push({
          kind: "upgrade",
          name: u.name,
          price,
          dcps,
          payback: dcps > 0 ? price / dcps : Infinity,
          obj: u,
        });
      }
    }

    // Best payback first; Infinity (no CpS gain) sinks to the end.
    out.sort((a, b) => a.payback - b.payback);
    return { baseCps, list: out };
  }

  // Record the latest recommendation so the UI/console can surface it.
  let lastReco = null;

  function tickOptimizer() {
    if (!settings.optimizer) return;
    if (!Game.ObjectsById) return;

    const { baseCps, list } = rankPurchases();
    if (!list.length) return;

    // The best *value* purchase (finite payback). Fall back to the cheapest
    // zero-CpS upgrade only if literally nothing produces CpS.
    let best = list.find((e) => e.payback < Infinity);
    if (!best) {
      // nothing improves CpS; optionally grab a cheap unlock upgrade
      best = list.find((e) => e.kind === "upgrade") || null;
    }
    if (!best) return;

    lastReco = best;

    // Cookie reserve: keep a % of the current bank untouched (useful so golden
    // "Lucky" payouts, which scale with your bank, aren't starved).
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    const spendable = Game.cookies * (1 - reservePct);

    // Lookahead: if a strictly better-value buy is almost affordable, don't
    // spend on a worse one now — wait for it. "Almost" = we could afford the
    // better option within the time its own payback would take to matter; we
    // approximate with: better option affordable within 15s at current CpS.
    let target = best;
    if (settings.optimizerLookahead && baseCps > 0) {
      // find the best-payback item that we cannot yet afford but is close
      const soon = list.filter(
        (e) => e.payback < Infinity && e.price > spendable
      );
      if (soon.length) {
        const nextBest = soon[0]; // best payback among not-yet-affordable
        const affordableBest = list.find(
          (e) => e.payback < Infinity && e.price <= spendable
        );
        const waitSecs = (nextBest.price - Game.cookies) / baseCps;
        // If the not-yet-affordable option has a better payback and is <15s
        // away, prefer to wait (buy nothing) rather than spend on a worse buy.
        if (
          (!affordableBest || nextBest.payback < affordableBest.payback) &&
          waitSecs <= 15
        ) {
          target = null; // hold
        } else if (affordableBest) {
          target = affordableBest;
        }
      }
    }

    if (settings.optimizerAction !== "buy") return; // recommend-only: stop here

    if (!target) return; // lookahead says wait
    if (target.price > spendable) return; // can't afford within reserve

    try {
      if (target.kind === "building") {
        target.obj.buy(1);
      } else if (target.kind === "upgrade") {
        // buy() respects cost and runs the upgrade's real buyFunction.
        if (typeof target.obj.buy === "function") target.obj.buy();
      }
    } catch (e) {}
  }

  // Read-only ascension advice. Prestige math (from the game):
  //   chipsOwned = (cookiesReset / 1e12) ^ (1/3)
  //   chips if ascending now = floor(((cookiesReset + cookiesEarned)/1e12)^(1/3))
  // Each prestige level = +1% CpS permanently. We only advise; ascending resets
  // the run, so we never do it automatically.
  function ascensionAdvice() {
    try {
      const owned = Math.floor(Game.HowMuchPrestige(Game.cookiesReset));
      const ifNow = Math.floor(
        Game.HowMuchPrestige(Game.cookiesReset + Game.cookiesEarned)
      );
      const gain = ifNow - owned;
      return { owned, gain };
    } catch (e) {
      return null;
    }
  }

  // ------------------------------------------------------------------ helpers
  function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) return lo;
    return Math.max(lo, Math.min(hi, v));
  }

  // ------------------------------------------------------------------- loops
  // A single fast loop drives clicking + shimmers (they need to be snappy);
  // the heavier minigame logic runs on slower intervals.
  function fastLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    const now = performance.now();
    tickClick(now);
    tickShimmers();
  }

  function slowLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickLump();
  }

  function stockLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickStock();
  }

  function gardenLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickGarden();
  }

  function optimizerLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickOptimizer();
    // Push the current recommendation + ascension advice to the popup.
    const reco = lastReco
      ? {
          kind: lastReco.kind,
          name: lastReco.name,
          price: Math.round(lastReco.price),
          payback: lastReco.payback === Infinity ? null : Math.round(lastReco.payback),
        }
      : null;
    window.postMessage(
      {
        source: "cc-auto-page",
        type: "CC_AUTO_STATUS",
        status: { reco, ascension: ascensionAdvice() },
      },
      "*"
    );
  }

  setInterval(fastLoop, 1000 / 30); // ~30 Hz: supports up to 30 CPS cleanly
  setInterval(slowLoop, 1000); // lumps + housekeeping
  setInterval(stockLoop, 60 * 1000); // trade once a minute (one tick/good)
  setInterval(gardenLoop, 5 * 1000); // garden cycles slowly
  setInterval(optimizerLoop, 1000); // re-rank + act once a second

  // ------------------------------------------------------------- messaging
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "cc-auto-content") return;
    if (data.type === "CC_AUTO_SETTINGS" && data.settings) {
      settings = { ...DEFAULTS, ...data.settings };
    }
  });

  // Tell the content script we're alive and ready for settings.
  function announce() {
    window.postMessage({ source: "cc-auto-page", type: "CC_AUTO_READY" }, "*");
  }
  announce();
  // Retry a few times in case the content script wasn't listening yet.
  let tries = 0;
  const retry = setInterval(() => {
    announce();
    if (++tries >= 5) clearInterval(retry);
  }, 400);

  log("loaded (waiting for master toggle).");
})();
