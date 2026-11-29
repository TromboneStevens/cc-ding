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
  // Auto-click the big cookie.
  //
  // Game.ClickCookie(e, amount) earns a click, but it self-throttles:
  //   if (... || now - Game.lastClick < 1000/((e?e.detail:1)===0?3:50)) {}  // ignored
  //   else { ...earn...; Game.lastClick = now; }
  // When called with no event the floor is 1000/50 = 20ms (max 50/s). Crucially
  // the game also updates Game.lastClick from *real* mouse clicks and its own
  // logic, so if anything else bumps it, our next call can land inside the 20ms
  // window and be silently dropped — which is why clicking appeared to "stop"
  // after a few hits.
  //
  // Fix: reset Game.lastClick to 0 immediately before each programmatic click
  // so the throttle check always passes, and pass the click amount explicitly.
  // We still pace ourselves with our own timer (using the game clock, Date.now,
  // to match Game.lastClick) so clicksPerSecond is honored.
  let lastClick = 0;
  function tickClick() {
    if (!settings.autoClick) return;
    if (typeof Game.ClickCookie !== "function") return;
    const cps = clamp(settings.clicksPerSecond, 1, 30);
    const interval = 1000 / cps;
    const now = Date.now();
    if (now - lastClick < interval) return;
    lastClick = now;
    guard(() => {
      // Defeat the game's own 20ms rate-limit so every scheduled click counts.
      Game.lastClick = 0;
      const amount =
        typeof Game.computedMouseCps === "number" ? Game.computedMouseCps : 1;
      Game.ClickCookie(0, amount);
    });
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
    tickClick();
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

  setInterval(fastLoop, 1000 / 30); // ~30 Hz: supports up to 30 CPS cleanly
  setInterval(slowLoop, 1000); // lumps + housekeeping
  setInterval(stockLoop, 60 * 1000); // trade once a minute (one tick/good)
  setInterval(gardenLoop, 5 * 1000); // garden cycles slowly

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
