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
  // Farm (Garden) minigame. Verified against the live minigameGarden.js:
  //   farm.plot[y][x] = [plantId+1, age]   (0 = empty); age 0..100, matures at
  //                                          plant.mature
  //   farm.plantsById[id] = { key, id, mature, unlocked, fungus, immortal, ... }
  //   farm.plants[key]    = same objects keyed by name
  //   farm.seedSelected   = id of seed to plant (-1 = none)
  //   farm.useTool(id,x,y): on an occupied tile -> harvest; on empty + id>=0 +
  //                         affordable -> plant seed id. Returns true if planted.
  //   farm.harvest(x,y,1): harvest/unearth a single tile.
  //   farm.isTileUnlocked(x,y): whether that tile exists at the current level.
  //   farm.plotLimits[level-1] = [xMin,yMin,xMax,yMax] (xMax/yMax exclusive).
  //   farm.soil: current soil id. Soil is changed by clicking #gardenSoil-<id>.
  // Soil ids: 0 dirt, 1 fertilizer (fast grow/spread), 2 clay (more mutations),
  // 3 pebbles (plants may unlock on death), 4 woodchips (slow aging).
  const SOIL = { dirt: 0, fertilizer: 1, clay: 2, pebbles: 3, woodchips: 4 };

  // Plant ids used by the "boost" convenience modes.
  const GARDEN = { bakeberry: 8, goldenClover: 5 };

  // --- Mutation recipes, transcribed from the game's M.getMuts ------------
  // For each child plant (by key): the set of PARENT plants that must be mature
  // and adjacent for the mutation to occur. "self" recipes list one parent that
  // must appear multiple times; "cross" recipes list two distinct parents.
  //   need: array of { key, count } mature-neighbor requirements
  //   type: "spawn" (appears from empty/fertilizer on its own, e.g. weeds)
  //         "self"  (one parent, planted densely)
  //         "cross" (two parents, interleaved)
  // Ordered roughly by dependency depth so a topological pick is natural.
  const RECIPES = {
    meddleweed: { type: "spawn", need: [] },
    bakeberry: { type: "self", need: [{ key: "bakerWheat", count: 2 }] },
    thumbcorn: { type: "self", need: [{ key: "bakerWheat", count: 2 }] },
    cronerice: {
      type: "cross",
      need: [{ key: "bakerWheat", count: 1 }, { key: "thumbcorn", count: 1 }],
    },
    gildmillet: {
      type: "cross",
      need: [{ key: "cronerice", count: 1 }, { key: "thumbcorn", count: 1 }],
    },
    clover: {
      type: "cross",
      need: [{ key: "bakerWheat", count: 1 }, { key: "gildmillet", count: 1 }],
    },
    goldenClover: {
      // very rare; same parents as clover, or dense clover. Use clover x4.
      type: "self",
      need: [{ key: "clover", count: 4 }],
    },
    shimmerlily: {
      type: "cross",
      need: [{ key: "clover", count: 1 }, { key: "gildmillet", count: 1 }],
    },
    elderwort: {
      type: "cross",
      need: [{ key: "shimmerlily", count: 1 }, { key: "cronerice", count: 1 }],
    },
    // fungus/mold line (roots at meddleweed & its children)
    brownMold: { type: "self", need: [{ key: "whiteMildew", count: 1 }] },
    whiteMildew: { type: "self", need: [{ key: "brownMold", count: 1 }] },
    chocoroot: {
      type: "cross",
      need: [{ key: "bakerWheat", count: 1 }, { key: "brownMold", count: 1 }],
    },
    whiteChocoroot: {
      type: "cross",
      need: [{ key: "chocoroot", count: 1 }, { key: "whiteMildew", count: 1 }],
    },
    queenbeet: {
      type: "cross",
      need: [{ key: "chocoroot", count: 1 }, { key: "bakeberry", count: 1 }],
    },
    queenbeetLump: { type: "self", need: [{ key: "queenbeet", count: 8 }] },
    duketater: { type: "self", need: [{ key: "queenbeet", count: 2 }] },
    crumbspore: { type: "self", need: [{ key: "meddleweed", count: 1 }] },
    doughshroom: { type: "self", need: [{ key: "crumbspore", count: 1 }] },
    greenRot: {
      type: "cross",
      need: [{ key: "whiteMildew", count: 1 }, { key: "clover", count: 1 }],
    },
    keenmoss: {
      type: "cross",
      need: [{ key: "greenRot", count: 1 }, { key: "brownMold", count: 1 }],
    },
    wardlichen: {
      type: "cross",
      need: [{ key: "cronerice", count: 1 }, { key: "keenmoss", count: 1 }],
    },
    whiskerbloom: {
      type: "cross",
      need: [
        { key: "shimmerlily", count: 1 },
        { key: "whiteChocoroot", count: 1 },
      ],
    },
    chimerose: {
      type: "cross",
      need: [
        { key: "shimmerlily", count: 1 },
        { key: "whiskerbloom", count: 1 },
      ],
    },
    nursetulip: { type: "self", need: [{ key: "whiskerbloom", count: 2 }] },
    drowsyfern: {
      type: "cross",
      need: [{ key: "chocoroot", count: 1 }, { key: "keenmoss", count: 1 }],
    },
    wrinklegill: {
      type: "cross",
      need: [{ key: "crumbspore", count: 1 }, { key: "brownMold", count: 1 }],
    },
    foolBolete: {
      type: "cross",
      need: [{ key: "doughshroom", count: 1 }, { key: "greenRot", count: 1 }],
    },
    glovemorel: {
      type: "cross",
      need: [{ key: "crumbspore", count: 1 }, { key: "thumbcorn", count: 1 }],
    },
    cheapcap: {
      type: "cross",
      need: [{ key: "crumbspore", count: 1 }, { key: "shimmerlily", count: 1 }],
    },
    shriekbulb: { type: "self", need: [{ key: "duketater", count: 3 }] },
    tidygrass: {
      type: "cross",
      need: [
        { key: "whiteChocoroot", count: 1 },
        { key: "bakerWheat", count: 1 },
      ],
    },
    everdaisy: {
      type: "cross",
      need: [{ key: "tidygrass", count: 1 }, { key: "elderwort", count: 1 }],
    },
    ichorpuff: {
      type: "cross",
      need: [{ key: "elderwort", count: 1 }, { key: "crumbspore", count: 1 }],
    },
  };

  // --- Low-level garden actions -------------------------------------------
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
      guard(() => farm.harvest(x, y, 1));
    } else if (typeof farm.clickTile === "function") {
      guard(() => farm.clickTile(x, y));
    }
  }

  function changeSoil(farm, soilId) {
    if (farm.soil === soilId) return;
    // Soil can only change on a cooldown; clicking the button is a no-op if
    // it's not ready yet, which is fine.
    const el = document.getElementById("gardenSoil-" + soilId);
    if (el) guard(() => el.click());
  }

  function tileUnlocked(farm, x, y) {
    if (x < 0 || x > 5 || y < 0 || y > 5) return false;
    if (typeof farm.isTileUnlocked === "function") return !!farm.isTileUnlocked(x, y);
    return true; // fallback: assume full plot
  }

  // Iterate the unlocked tiles of the current plot.
  function eachTile(farm, fn) {
    for (let y = 0; y < 6; y++) {
      for (let x = 0; x < 6; x++) {
        if (tileUnlocked(farm, x, y)) fn(x, y);
      }
    }
  }

  function plantKey(farm, x, y) {
    const tile = farm.plot[y][x];
    if (!tile || tile[0] === 0) return null;
    const p = farm.plantsById[tile[0] - 1];
    return p ? p.key : null;
  }

  function isUnlocked(farm, key) {
    const p = farm.plants[key];
    return !!(p && p.unlocked);
  }

  function parentsUnlocked(farm, recipe) {
    return recipe.need.every((n) => isUnlocked(farm, n.key));
  }

  // --- Auto-unlock solver --------------------------------------------------
  // Pick the next locked plant we can currently attempt: all its parents are
  // unlocked. Returns { key, recipe } or null if everything is unlocked.
  function pickTarget(farm) {
    for (const key of Object.keys(RECIPES)) {
      if (isUnlocked(farm, key)) continue;
      if (!farm.plants[key]) continue; // unknown on this game version
      if (parentsUnlocked(farm, RECIPES[key])) return { key, recipe: RECIPES[key] };
    }
    return null;
  }

  // Is this plant key currently growing anywhere on the plot?
  function isGrowing(farm, key) {
    let found = false;
    eachTile(farm, (x, y) => {
      if (!found && plantKey(farm, x, y) === key) found = true;
    });
    return found;
  }

  // Build a checkerboard of planting positions over the unlocked plot.
  // Parity 0 => "plant" cells, parity 1 => "gap" cells (where mutations land).
  function tilesByParity(farm, parity) {
    const out = [];
    eachTile(farm, (x, y) => {
      if (((x + y) & 1) === parity) out.push([x, y]);
    });
    return out;
  }

  // Lay out parents for a recipe, leaving empty gaps for mutations, and harvest
  // off anything that isn't a parent (weeds, old mutations) so the board stays
  // clean. Plants on the "plant" cells, keeps "gap" cells empty.
  function layoutRecipe(farm, target) {
    const recipe = target.recipe;
    const parentKeys = recipe.need.map((n) => n.key);
    const idOf = (key) => farm.plants[key].id;

    const plantCells = tilesByParity(farm, 0);
    const gapCells = tilesByParity(farm, 1);

    // Keep gap cells empty: harvest anything sitting on them UNLESS it's the
    // mature target mutation (that gets harvested below to bank the unlock).
    for (const [x, y] of gapCells) {
      const key = plantKey(farm, x, y);
      if (key && parentKeys.indexOf(key) === -1) {
        // leave the target mutation to mature; handled in harvestTargets
        if (key !== target.key) harvestTile(farm, x, y);
      }
    }

    // Fill plant cells with parents. For a cross, alternate the two parents so
    // every gap touches both; for self/spawn, use the single parent.
    for (let i = 0; i < plantCells.length; i++) {
      const [x, y] = plantCells[i];
      const existing = plantKey(farm, x, y);
      let want;
      if (recipe.type === "spawn") {
        want = null; // weeds spawn on their own; just keep cells empty
      } else if (recipe.type === "cross") {
        want = parentKeys[i % parentKeys.length];
      } else {
        want = parentKeys[0];
      }

      if (want === null) {
        // spawn recipe: clear non-target plants so weeds have room
        if (existing && existing !== target.key) harvestTile(farm, x, y);
        continue;
      }
      if (existing === want) continue; // already correct
      if (existing) harvestTile(farm, x, y); // wrong plant: clear it
      plantTile(farm, idOf(want), x, y);
    }
  }

  // Harvest any mature plant of the target species (maturing a mutation is what
  // actually unlocks it) and clear mature weeds/junk that aren't parents.
  function harvestTargets(farm, target) {
    const parentKeys = target ? target.recipe.need.map((n) => n.key) : [];
    eachTile(farm, (x, y) => {
      const key = plantKey(farm, x, y);
      if (!key) return;
      const p = farm.plants[key];
      const tile = farm.plot[y][x];
      const mature = tile[1] >= p.mature;
      if (!mature) return;
      if (target && key === target.key) {
        harvestTile(farm, x, y); // mature mutation -> harvest to bank the unlock
      } else if (target && parentKeys.indexOf(key) === -1 && !p.immortal) {
        // a stray mature mutation/weed that isn't our target or a parent
        harvestTile(farm, x, y);
      }
    });
  }

  // Convenience "boost" modes: keep the whole plot filled with one crop.
  function gardenHarvestAndReplant(farm, plantId, soilId) {
    changeSoil(farm, soilId);
    const plant = farm.plantsById && farm.plantsById[plantId];
    if (!plant || plant.unlocked !== 1) return;
    eachTile(farm, (x, y) => {
      const tile = farm.plot[y][x];
      if (tile[0] === 0) plantTile(farm, plantId, x, y);
      else if (tile[0] - 1 === plantId) {
        if (tile[1] >= plant.mature) harvestTile(farm, x, y);
      } else harvestTile(farm, x, y);
    });
  }

  function tickGarden() {
    if (!settings.autoGarden) return;
    const farm = getMinigame("Farm");
    if (!farm || !farm.plot || !farm.plants) return;
    const canAct =
      typeof farm.useTool === "function" || typeof farm.clickTile === "function";
    if (!canAct) return;

    if (settings.gardenMode === "bakeberry") {
      gardenHarvestAndReplant(farm, GARDEN.bakeberry, SOIL.fertilizer);
      return;
    }
    if (settings.gardenMode === "goldenclover") {
      gardenHarvestAndReplant(farm, GARDEN.goldenClover, SOIL.clay);
      return;
    }

    // "unlock" mode: drive the whole seed log to 100%.
    const target = pickTarget(farm);
    if (!target) {
      // Everything unlockable is unlocked. Nothing to do; leave the plot be.
      return;
    }
    // Soil choice: weeds (meddleweed) spawn from empty fertilizer soil, so use
    // fertilizer for spawn recipes; clay maximizes mutation chance for the rest.
    changeSoil(farm, target.recipe.type === "spawn" ? SOIL.fertilizer : SOIL.clay);
    // First bank any mature target mutations / clear mature junk, then (re)lay
    // out the parents for the current target.
    harvestTargets(farm, target);
    layoutRecipe(farm, target);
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
