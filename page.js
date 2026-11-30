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
    clicksPerSecond: 50, // default to the game's hard cap (set-and-forget)
    autoGolden: true,
    autoWrath: true, // pop red (wrath) cookies too by default
    goldenDelayMs: 0, // pop instantly by default
    autoLump: true,
    autoStock: false,
    stockBuyBelow: 15,
    stockSellAbove: 85,
    // Auto-hire Stockbrokers. Each broker reduces stock-buying overhead
    // multiplicatively (overhead = 20% * 0.95^brokers), with diminishing
    // returns. stockBrokerTarget is how many to hold: the wiki's well-known
    // break points are 59 (overhead drops under 1%) and 162 (the game displays
    // 0.00% overhead). Capped in-game by getMaxBrokers() = ceil(highest grandmas
    // this run / 10 + grandma level), so a high target just means "as many as
    // the game allows, up to this".
    stockAutoBroker: false,
    stockBrokerTarget: 162, // 0 = none; 59 ≈ <1% overhead; 162 = shown 0%
    // Autonomous season grinder: switches seasons to collect each one's
    // permanent upgrade drops, following the wiki grind, then stops when done.
    // Needs the "Season switcher" heavenly upgrade; no-op without it.
    autoSeason: true,
    seasonMaxSwitches: 30, // per-ascension safety cap on switches (cost rises 50%/switch)
    // Auto-open minigames: once a building reaches level 1 (minigame unlocked),
    // make sure its minigame is loaded + its panel opened, so the stock/garden/
    // grimoire/pantheon bots can act right away after an ascension.
    autoOpenMinigames: true,
    // Auto-slot the Pantheon to the best active (clicking) build and leave it:
    // Godzamok (diamond) / Mokalsium (ruby) / Muridal (jade). Only ever slots a
    // god that's in the wrong place, uses the fewest swaps, and stops once the
    // layout matches — so it can't thrash the game's scarce worship swaps.
    autoPantheon: true,
    autoGarden: false,
    gardenMode: "unlock", // default to the self-driving seed crossbreeder
    gardenSoil: "auto", // "auto" | "fertilizer" | "clay" | "woodchips" | "dirt"

    // Optimizer: ranks every building + upgrade by payback time (price divided
    // by the extra CpS it grants) and acts on the best value.
    optimizer: false,
    optimizerAction: "buy", // default to auto-buy (set-and-forget bot)
    optimizerLookahead: true, // don't buy a worse option if a better one is near
    optimizerReservePct: 0, // keep this % of cookies in the bank (golden-cookie safe)
    optimizerBuyUpgrades: true, // include upgrades in the ranking, not just buildings
    optimizerOverlay: true, // highlight the recommended buy in-game + show a panel
    // Also buy "non-CpS" upgrades the moment they're affordable — the ones that
    // don't show a direct CpS gain in the ranker but are near-always worth it
    // (clicking upgrades, golden-cookie upgrades, kittens, etc.). Excludes
    // consequential ones (research/tech, season switches, toggles) which stay
    // manual.
    optimizerBuyFreebies: true,
    // Patience: when the top payback pick isn't affordable yet, save for it
    // (buy nothing) rather than spending on a much-worse cheap buy, IF the top
    // pick's payback is at least this many times better. 1 = always buy the
    // cheapest available now (no patience); higher = hold out for the big ones.
    optimizerPatience: 2,

    // Coordination between the garden and the optimizer (they share one bank).
    //   "gardenFirst"    - optimizer reserves the garden's next seed cost; the
    //                      garden always gets first dibs on cookies.
    //   "buildingsFirst" - optimizer ignores the garden (garden gets leftovers).
    //   "balanced"       - garden first, UNLESS its seed would cost more than
    //                      gardenPriorityThreshold seconds of current CpS, in
    //                      which case the optimizer proceeds (a too-expensive
    //                      seed shouldn't block cheap, fast-payback buildings).
    gardenPriority: "balanced",
    gardenPriorityThreshold: 60, // seconds of CpS (balanced-mode cutoff)

    // Godzamok combo: when a click buff (Click frenzy / Dragonflight) is active
    // and Godzamok is slotted, sell buildings to stack the Devastation click
    // bonus, then rebuy them when the combo ends.
    godzamok: false,
    godzamokSellPct: 90, // % of each building to sell during the combo (max 90)
    godzamokKeepTop: 0, // leave this many of your most expensive building TYPES unsold
    godzamokProtectWrinklers: false, // optional: pause combo while wrinklers banked
    //                                  (OFF by default — selling does NOT pop
    //                                  wrinklers, so the combo is safe with them)

    // Auto-Grimoire: cast "Force the Hand of Fate" (summons a random golden
    // cookie) to chase a combo. Only fires when mana is full and — if
    // grimoireRequireBuff is on — a CpS boost (Frenzy etc.) is already active,
    // so the summoned cookie stacks on top for a big combo.
    grimoire: false,
    grimoireRequireBuff: true, // only cast while a frenzy/boost is already on

    // Optimizer: when valuing a building, also credit the CpS gain from any
    // "own N of this building" achievement the purchase would unlock (which
    // raises milk and thus the Kitten multipliers). Only building-count
    // achievements qualify — those are the ones a purchase can trigger.
    optimizerAchievements: true,

    // Debug: when on, logs the optimizer/buy/garden/godzamok/grimoire decisions
    // to the browser console. Equivalent to setting window.__ccOptDebug etc.
    debugLog: false,
  };

  let settings = { ...DEFAULTS };

  const log = (...args) => console.log("[CC Auto]", ...args);

  function gameReady() {
    if (
      typeof window.Game !== "object" ||
      !window.Game ||
      typeof Game.ClickCookie !== "function" ||
      !Game.ready
    ) {
      return false;
    }
    // Stand down during ascension: the ascend animation (AscendTimer > 0) and
    // the ascension/reincarnation screen (OnAscend) are transitional states
    // where the game is mid-reset. The game's own Logic loop pauses here, so we
    // do too — acting on half-reset state (buildings being wiped, minigames
    // reloading) is pointless and could misfire. All loops gate on gameReady(),
    // so this covers every feature at once.
    if (Game.OnAscend || Game.AscendTimer > 0) return false;
    return true;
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
  // The game's hard cap is 50 clicks/second (the 1000/50 = 20ms floor in
  // ClickCookie for an eventless call). We reset Game.lastClick=0 per click so
  // every one counts, and issue as many clicks as the elapsed time allows each
  // tick (a catch-up loop), so the achieved rate isn't limited by how often the
  // fast loop happens to fire. Capped per tick so a long pause can't dump a huge
  // burst at once.
  const MAX_CPS = 50;
  let lastClick = 0;
  function tickClick() {
    if (!settings.autoClick) return;
    if (typeof Game.ClickCookie !== "function") return;
    const cps = clamp(settings.clicksPerSecond, 1, MAX_CPS);
    const interval = 1000 / cps;
    const now = Date.now();
    if (lastClick === 0) lastClick = now - interval;
    let due = Math.floor((now - lastClick) / interval);
    if (due <= 0) return;
    due = Math.min(due, 60); // never fire more than ~2s worth in one tick
    const amount =
      typeof Game.computedMouseCps === "number" ? Game.computedMouseCps : 1;
    guard(() => {
      for (let i = 0; i < due; i++) {
        Game.lastClick = 0; // defeat the game's rate-limit so each click counts
        Game.ClickCookie(0, amount);
      }
    });
    lastClick += due * interval;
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
  function sdbg(...args) {
    if (window.__ccStockDebug || window.__ccOptDebug)
      console.log("[CC Auto stock]", ...args);
  }

  // Auto-hire Stockbrokers up to the user's target (capped by the game's max).
  // Brokers cut the overhead on every stock BUY (overhead = 20% * 0.95^brokers),
  // so hiring them before trading makes this tick's buys cheaper. A broker costs
  // a flat 20 minutes of raw CpS (getBrokerPrice()); the benefit is paid back
  // the more you trade, which is exactly why we only run this when auto-stock
  // trading is on.
  //
  // We buy at most ONE broker per tick (cheap, avoids a burst) and respect the
  // optimizer's cookie reserve so hiring never starves building purchases. We
  // buy via the game's own #bankBrokersBuy button when present (it applies the
  // same max/affordability guard the game uses), falling back to replicating
  // that guarded transaction directly.
  function tickBrokers(S) {
    if (!settings.stockAutoBroker) return;
    if (typeof S.getMaxBrokers !== "function" || typeof S.getBrokerPrice !== "function") {
      sdbg("broker API missing on this game version");
      return;
    }
    const have = S.brokers | 0;
    const gameMax = Math.max(0, S.getMaxBrokers() | 0);
    // stockBrokerTarget may arrive as a string from the select UI; coerce it.
    const want = clamp(Number(settings.stockBrokerTarget) || 0, 0, 1000);
    const target = Math.min(want, gameMax);
    if (have >= target) {
      sdbg("brokers at target: have=" + have + " target=" + target + " (gameMax=" + gameMax + ")");
      return;
    }

    let price = 0;
    try {
      price = S.getBrokerPrice();
    } catch (e) {
      return;
    }
    if (!(price > 0)) return;

    // Respect the optimizer's reserve so brokers don't eat cookies the building
    // buyer is saving. Only the spendable portion may go to a broker.
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    const spendable = Game.cookies * (1 - reservePct);
    if (price > spendable) {
      sdbg(
        "want a broker (have=" + have + "/" + target + ") but can't afford within reserve: " +
          "price=" + Math.round(price) + " spendable=" + Math.round(spendable)
      );
      return;
    }

    let ok = false;
    // Preferred path: click the game's own buy button (reuses its guard).
    const btn = document.getElementById("bankBrokersBuy");
    if (btn) {
      const before = S.brokers | 0;
      guard(() => btn.click());
      ok = (S.brokers | 0) > before;
    }
    // Fallback: replicate the game's guarded transaction directly.
    if (!ok && S.brokers < gameMax && Game.cookies >= price) {
      guard(() => {
        if (typeof Game.Spend === "function") Game.Spend(price);
        else Game.cookies -= price;
        S.brokers = (S.brokers | 0) + 1;
        ok = true;
      });
    }
    if (ok) {
      const overhead = 20 * Math.pow(0.95, S.brokers | 0);
      sdbg(
        "HIRED broker -> have=" + (S.brokers | 0) + "/" + target +
          " (overhead now " + overhead.toFixed(2) + "%, cost " + Math.round(price) + ")"
      );
    }
  }

  function tickStock() {
    if (!settings.autoStock) return;
    const S = getMinigame("Bank");
    if (!S) {
      sdbg("Bank minigame not loaded (level up a Bank with a sugar lump)");
      return;
    }
    if (!S.goodsById || typeof S.buyGood !== "function") {
      sdbg("Bank minigame present but API missing");
      return;
    }

    // Hire brokers first so this tick's buys get the reduced overhead.
    tickBrokers(S);

    const level = (S.parent && S.parent.level) || 1;
    const ceiling = 100 + (level - 1) * 3;
    const buyBelow = (ceiling * clamp(settings.stockBuyBelow, 0, 100)) / 100;
    const sellAbove = (ceiling * clamp(settings.stockSellAbove, 0, 100)) / 100;
    sdbg(
      "tick: level=" + level + " ceiling=" + Math.round(ceiling) +
        " buyBelow=" + buyBelow.toFixed(1) + " sellAbove=" + sellAbove.toFixed(1) +
        " cookies=" + (typeof Beautify === "function" ? Beautify(Math.round(Game.cookies)) : Math.round(Game.cookies))
    );

    for (const good of S.goodsById) {
      if (!good) continue;
      const price = good.val; // stock value (same units as the ceiling)
      const room = S.getGoodMaxStock(good) - good.stock;
      if (price <= buyBelow) {
        if (room <= 0) {
          sdbg(good.symbol + " @" + price.toFixed(1) + " want to BUY but warehouse full");
          continue;
        }
        // The game's cost is cookiesPsRawHighest * val * overhead per share; let
        // buyGood figure out how many we can afford via its 10000 sentinel
        // (buy as many as cookies allow, capped to room). This is why a cheap
        // stock may still not be bought: each share costs cookiesPsRawHighest *
        // val cookies, which can exceed your bank early in an ascension.
        let ok = false;
        guard(() => {
          ok = S.buyGood(good.id, 10000); // 10000 = "buy as many as affordable"
        });
        sdbg(
          (ok ? "BOUGHT " : "buy FAILED ") + good.symbol + " @" + price.toFixed(1) +
            (ok ? "" : " (last=" + good.last + " stock=" + good.stock +
              " rawCpsHigh=" + (typeof Beautify === "function" ? Beautify(Math.round(Game.cookiesPsRawHighest || 0)) : Math.round(Game.cookiesPsRawHighest || 0)) +
              " — likely can't afford a share yet, or sold this tick)")
        );
      } else if (price >= sellAbove && good.stock > 0) {
        let ok = false;
        guard(() => {
          ok = S.sellGood(good.id, good.stock);
        });
        sdbg((ok ? "SOLD " : "sell FAILED ") + good.symbol + " @" + price.toFixed(1) + " stock=" + good.stock);
      }
    }
  }

  // ------------------------------------------------------------------ seasons
  // Autonomous season grinder. Seasons (Christmas/Halloween/Valentine's/Easter/
  // Business Day) each drop PERMANENT upgrades (festive hats, reindeer cookies,
  // spooky cookies, heart biscuits, eggs) that raise CpS forever. The Season
  // Switcher heavenly upgrade unlocks the five "biscuit" toggle upgrades that
  // force a season for 24h. Verified against main.js:
  //   Game.season            - current season key ('' | christmas | halloween |
  //                            valentines | fools | easter)
  //   Game.seasons[key]      - { name, trigger }  (trigger = biscuit name)
  //   Game.seasonUses        - switches this ascension; biscuit price is
  //                            1e9 + unbuffedCps*60*1.5^seasonUses, so each
  //                            switch makes the NEXT one 50% pricier.
  //   drop pools + counters  - Game.santaDrops/reindeerDrops/halloweenDrops/
  //                            heartDrops/easterEggs (arrays) and
  //                            Game.GetHowMany{Santa,Reindeer,Halloween,Heart}
  //                            Drops()/GetHowManyEggs() (owned counts).
  //
  // Strategy (follows the wiki's season-grinding guide, fully hands-off):
  //   * Only a season with UNCOLLECTED drops is worth being in. We compute each
  //     season's remaining = poolSize - owned.
  //   * Business Day ('fools') has NO permanent drops (it's a buff season), so
  //     the grinder never switches to it.
  //   * DON'T THRASH: if the CURRENT season still has remaining drops, stay —
  //     switching mid-grind wastes a switch and permanently raises the price of
  //     all future switches. Only switch when the current season is exhausted
  //     (or no season is active).
  //   * When switching, pick the season with the most remaining drops (ties in
  //     wiki order). Buy its biscuit only if affordable within the cookie
  //     reserve, and never exceed seasonMaxSwitches (a runaway-cost safety).
  //   * When ALL seasons are complete, stop (nothing left to grind). Drops reset
  //     on ascension, so it re-engages automatically next run.
  function ssdbg(...args) {
    if (window.__ccSeasonDebug || window.__ccOptDebug)
      console.log("[CC Auto season]", ...args);
  }

  // Seasons that yield permanent drops, each with the drop pools to measure and
  // its biscuit trigger. Ordered by the wiki's recommended grind priority.
  const SEASON_GRIND = [
    {
      key: "valentines",
      trigger: "Lovesick biscuit",
      pools: [["heartDrops", "GetHowManyHeartDrops"]],
    },
    {
      key: "christmas",
      trigger: "Festive biscuit",
      pools: [
        ["santaDrops", "GetHowManySantaDrops"],
        ["reindeerDrops", "GetHowManyReindeerDrops"],
      ],
    },
    {
      key: "easter",
      trigger: "Bunny biscuit",
      pools: [["easterEggs", "GetHowManyEggs"]],
    },
    {
      key: "halloween",
      trigger: "Ghostly biscuit",
      pools: [["halloweenDrops", "GetHowManyHalloweenDrops"]],
    },
    // 'fools' (Business Day) intentionally omitted: no permanent drops.
  ];

  // Remaining (uncollected) permanent drops for a grind-season entry. Returns a
  // number, or 0 if the game doesn't expose its pools/counters (so we never act
  // on missing data).
  function seasonRemaining(entry) {
    let remaining = 0;
    for (const [arrName, fnName] of entry.pools) {
      const arr = Game[arrName];
      const fn = Game[fnName];
      if (!Array.isArray(arr) || typeof fn !== "function") continue;
      let owned = 0;
      try {
        owned = fn() | 0;
      } catch (e) {
        owned = 0;
      }
      remaining += Math.max(0, arr.length - owned);
    }
    return remaining;
  }

  function tickSeason() {
    if (!settings.autoSeason) return;
    // Needs the Season Switcher; without it the biscuits can't be bought.
    if (typeof Game.Has !== "function" || !Game.Has("Season switcher")) {
      ssdbg("Season switcher not owned - nothing to do");
      return;
    }
    if (!Game.seasons || !Game.Upgrades) return;

    // Runaway-cost safety: never switch more than the user's cap per ascension.
    const maxSwitches = Math.max(0, clamp(settings.seasonMaxSwitches, 0, 1000));
    const used = Game.seasonUses | 0;

    // How much does each grindable season still have to give?
    const status = SEASON_GRIND.map((e) => ({
      entry: e,
      remaining: seasonRemaining(e),
    }));
    const current = Game.season || "";
    const currentInfo = status.find((s) => s.entry.key === current);

    ssdbg(
      "current=" + (current || "none") +
        " switches=" + used + "/" + maxSwitches +
        " | " + status.map((s) => s.entry.key + ":" + s.remaining).join(" ")
    );

    // If the current season still has uncollected drops, STAY — don't thrash.
    if (currentInfo && currentInfo.remaining > 0) {
      ssdbg("staying in " + current + " (" + currentInfo.remaining + " drops left)");
      return;
    }

    // Pick the best season to switch to: most remaining drops, wiki order ties.
    let best = null;
    for (const s of status) {
      if (s.remaining <= 0) continue;
      if (s.entry.key === current) continue; // already here & exhausted
      if (!best || s.remaining > best.remaining) best = s;
    }

    if (!best) {
      ssdbg("all seasons complete this ascension - no switching needed");
      return;
    }

    if (used >= maxSwitches) {
      ssdbg("switch cap reached (" + used + "/" + maxSwitches + "); not switching");
      return;
    }

    // Buy the biscuit for `best`, respecting the cookie reserve so we never
    // starve building purchases. Biscuit price = unbuffed CpS * 60 * 1.5^uses
    // (+1e9), read straight from the upgrade.
    const up = Game.Upgrades[best.entry.trigger];
    if (!up) {
      ssdbg("biscuit upgrade missing: " + best.entry.trigger);
      return;
    }
    let price = 0;
    try {
      price = up.getPrice();
    } catch (e) {
      return;
    }
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    const spendable = Game.cookies * (1 - reservePct);
    if (!(price > 0) || price > spendable) {
      ssdbg(
        "want to switch to " + best.entry.key + " (" + best.remaining +
          " drops) but can't afford biscuit within reserve: price=" +
          Math.round(price) + " spendable=" + Math.round(spendable)
      );
      return;
    }

    let ok = false;
    try {
      if (typeof up.buy === "function") {
        up.buy();
        ok = true;
      } else if (typeof up.click === "function") {
        up.click();
        ok = true;
      }
    } catch (e) {
      ssdbg("biscuit buy threw for " + best.entry.trigger, e);
    }
    if (ok) {
      ssdbg(
        "SWITCHED to " + best.entry.key + " (" + best.remaining +
          " drops to grind, cost " + Math.round(price) + ", switch #" + (used + 1) + ")"
      );
    }
  }

  // --------------------------------------------------------- open minigames
  // Make sure every unlocked minigame is loaded and its panel opened, so the
  // other bots can act immediately (especially right after an ascension, when
  // buildings are rebuilt and minigames reload). Verified against main.js:
  //   Game.LoadMinigames()        - loads scripts for any building with
  //                                 minigameUrl & level>0 & !minigameLoaded
  //                                 (the game calls this on level-up/load; we
  //                                 just nudge it in case the timing lagged).
  //   building.minigameLoaded     - true once the minigame script is active.
  //   building.switchMinigame(on) - shows/opens the minigame panel (gated by
  //                                 Game.isMinigameReady).
  //   building.onMinigame         - whether its panel is currently open.
  // Note: the minigame LOGIC runs whenever minigameLoaded is true, panel open or
  // not — so the bots don't strictly need the panel open. We open it anyway
  // because the user asked to have them opened, and it's harmless.
  const MINIGAME_BUILDINGS = ["Farm", "Bank", "Temple", "Wizard tower"];

  function omdbg(...args) {
    if (window.__ccMinigameDebug || window.__ccOptDebug)
      console.log("[CC Auto minigame]", ...args);
  }

  function tickOpenMinigames() {
    if (!settings.autoOpenMinigames) return;
    if (!Game.Objects) return;

    // Any unlocked-but-unloaded minigame? Ask the game to load them. This is
    // idempotent: LoadMinigames only touches ones not already loaded/loading.
    let needLoad = false;
    for (const name of MINIGAME_BUILDINGS) {
      const b = Game.Objects[name];
      if (b && b.minigameUrl && b.level > 0 && !b.minigameLoaded && !b.minigameLoading) {
        needLoad = true;
        break;
      }
    }
    if (needLoad && typeof Game.LoadMinigames === "function") {
      omdbg("loading unlocked minigames");
      guard(() => Game.LoadMinigames());
    }

    // Open the panel for each loaded minigame that isn't open yet.
    for (const name of MINIGAME_BUILDINGS) {
      const b = Game.Objects[name];
      if (!b || !b.minigameLoaded) continue;
      if (b.onMinigame) continue; // already open
      if (typeof b.switchMinigame === "function") {
        omdbg("opening " + name + " minigame panel");
        guard(() => b.switchMinigame(true));
      }
    }
  }

  // ---------------------------------------------------------------- pantheon
  // Auto-slot the Pantheon (Temple minigame) to the best active/clicking build
  // and then leave it alone. Verified against minigamePantheon.js:
  //   P.gods[key]        - { id, slot }  (slot: 0 diamond, 1 ruby, 2 jade, -1 none)
  //   P.slot[0..2]       - god id in each slot (-1 empty)
  //   P.slotGod(god,slot)- assign god to slot (handles swapping the occupant)
  //   P.swaps            - worship swaps left (max 3); each slotGod uses one and
  //                        they refill VERY slowly (1h/4h/16h). So we must set
  //                        the layout ONCE and never thrash it.
  //   God keys: ruin=Godzamok, mother=Mokalsium, labor=Muridal.
  //
  // Target (community + source-verified best for an active/clicking build):
  //   diamond = Godzamok (combo click multiplier scales hardest in diamond)
  //   ruby    = Mokalsium (milk/CpS; its 10%>3% diamond-jade spread wants ruby)
  //   jade    = Muridal   (click %; smaller spread, fine in the mild slot)
  //
  // SAFETY: we only slot a god that is in the WRONG slot, do the minimum number
  // of swaps, require at least one swap available, and never touch a slot that's
  // already correct. Once the layout matches the target we do nothing — so this
  // can't burn the scarce swaps or fight a manual change mid-combo.
  const PANTHEON_TARGET = [
    { key: "ruin", slot: 0 },   // Godzamok -> diamond
    { key: "mother", slot: 1 }, // Mokalsium -> ruby
    { key: "labor", slot: 2 },  // Muridal -> jade
  ];

  function pdbg(...args) {
    if (window.__ccPantheonDebug || window.__ccOptDebug)
      console.log("[CC Auto pantheon]", ...args);
  }

  function tickPantheon() {
    if (!settings.autoPantheon) return;
    const P = getMinigame("Temple");
    if (!P) {
      pdbg("Pantheon not loaded (level up a Temple with a sugar lump)");
      return;
    }
    if (!P.gods || !Array.isArray(P.slot) || typeof P.slotGod !== "function") {
      pdbg("Pantheon API missing on this game version");
      return;
    }

    // All three target gods must exist in this game version.
    for (const t of PANTHEON_TARGET) {
      if (!P.gods[t.key]) {
        pdbg("target god missing: " + t.key);
        return;
      }
    }

    // Is the layout already exactly the target? If so, do nothing (the common
    // case after the first correction) — never spend swaps re-asserting it.
    const correct = PANTHEON_TARGET.every((t) => P.slot[t.slot] === P.gods[t.key].id);
    if (correct) {
      pdbg("layout already optimal (Godzamok/Mokalsium/Muridal in D/R/J)");
      return;
    }

    const swapsLeft = typeof P.swaps === "number" ? P.swaps : 0;
    if (swapsLeft <= 0) {
      pdbg("no worship swaps left; will fix the layout when one refills");
      return;
    }

    // Fix ONE wrong placement per tick (each costs a swap). Pick the first
    // target slot that isn't holding the right god and slot the right god there.
    // slotGod handles moving whatever currently occupies the slot. Doing one per
    // tick keeps swap use minimal and visible in the log.
    for (const t of PANTHEON_TARGET) {
      const god = P.gods[t.key];
      if (P.slot[t.slot] === god.id) continue; // this slot already correct
      pdbg(
        "slotting " + t.key + " into " + ["diamond", "ruby", "jade"][t.slot] +
          " (swaps left " + swapsLeft + ")"
      );
      guard(() => {
        P.slotGod(god, t.slot);
        if (typeof P.useSwap === "function") P.useSwap(1);
      });
      return; // one swap per tick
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
  // Soil ids: 0 dirt, 1 fertilizer (fast grow/spread), 2 clay (+25% effect, max
  // mutation among early soils), 3 pebbles (plants may unlock on death), 4
  // woodchips (3x spread/mutation + 3x faster ticks; needs 300 farms; best for
  // unlocking seeds).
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
    // fungus/mold line. Both brownMold and whiteMildew first arise near
    // meddleweed (per getMuts: meddleweed neighbors spawn crumbspore/brownMold,
    // and brownMold<->whiteMildew convert into each other). So their practical
    // parent is meddleweed, not each other (which would deadlock).
    brownMold: { type: "self", need: [{ key: "meddleweed", count: 1 }] },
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
  // Garden debug: when on, logs why the solver does (or can't do) each action.
  // Enable from the console with:  window.__ccGardenDebug = true
  function gdbg(...args) {
    if (window.__ccGardenDebug) console.log("[CC Auto garden]", ...args);
  }

  // Plant seed `plantId` on tile (x,y). Returns true if it actually planted.
  // The game's useTool only plants on an EMPTY tile when you can afford the
  // seed (canPlant = Game.cookies >= getCost(seed)), and silently does nothing
  // otherwise — the #1 reason planting "doesn't happen". We check affordability
  // up front so we can log it instead of failing invisibly.
  function plantTile(farm, plantId, x, y) {
    const seed = farm.plantsById[plantId];
    if (!seed) return false;
    let cost = 0;
    try {
      cost = farm.getCost ? farm.getCost(seed) : 0;
    } catch (e) {}
    if (typeof Game !== "undefined" && Game.cookies < cost) {
      gdbg(
        "cannot afford",
        seed.key,
        "cost",
        Math.round(cost),
        "have",
        Math.round(Game.cookies)
      );
      return false;
    }
    let ok = false;
    guard(() => {
      if (typeof farm.useTool === "function") {
        ok = farm.useTool(plantId, x, y) === true;
      } else if (typeof farm.clickTile === "function") {
        farm.seedSelected = plantId;
        farm.clickTile(x, y);
        ok = plantKey(farm, x, y) === seed.key;
      }
    });
    gdbg(ok ? "planted" : "plant failed", seed.key, "at", x, y);
    return ok;
  }

  function harvestTile(farm, x, y) {
    guard(() => {
      if (typeof farm.harvest === "function") farm.harvest(x, y, 1);
      else if (typeof farm.clickTile === "function") farm.clickTile(x, y);
    });
  }

  function changeSoil(farm, soilId) {
    if (farm.soil === soilId) return; // already using it (so we respect manual choice too)
    // Soil can only change on a cooldown; clicking the button is a no-op if
    // it's not ready yet, which is fine.
    const el = document.getElementById("gardenSoil-" + soilId);
    if (el) guard(() => el.click());
  }

  // Resolve which soil to use: the user's explicit choice from settings, or the
  // mode's default ("auto") passed in. Named soils map to their ids.
  function resolveSoil(defaultSoilId) {
    const choice = settings.gardenSoil;
    if (!choice || choice === "auto") return defaultSoilId;
    if (choice in SOIL) return SOIL[choice];
    return defaultSoilId;
  }

  // Is a soil id currently USABLE? The game gates each soil behind owning a
  // certain number of Farms (soil.req, checked against farm.parent.amount in
  // the game's own click handler). We read req straight from the game so we
  // never hardcode the threshold (wood chips = 300 farms at time of writing).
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

  // Best soil for the unlock crossbreeder. Wood chips makes plants spread and
  // mutate 3x as often AND ticks 3x faster (5 min vs clay's 15), so it's much
  // faster for hunting new seeds — the whole point of unlock mode. Its -75%
  // passive-effect penalty is irrelevant here (we're not harvesting for CpS),
  // and its 3x-faster aging is already handled (we replant parents just before
  // they wither). But it needs 300 Farms, so fall back to clay (the max-
  // mutation soil available earlier) when wood chips isn't usable yet.
  function bestUnlockSoil(farm) {
    return soilUsable(farm, SOIL.woodchips) ? SOIL.woodchips : SOIL.clay;
  }

  function tileUnlocked(farm, x, y) {
    if (x < 0 || x > 5 || y < 0 || y > 5) return false;
    // Prefer computing from plotLimits + the building level directly, which is
    // the same data the game uses, rather than trusting a possibly-stale cached
    // result. plotLimits[level-1] = [xMin, yMin, xMax, yMax] (max exclusive).
    try {
      if (farm.plotLimits && farm.parent) {
        const lvl = Math.max(
          1,
          Math.min(farm.plotLimits.length, farm.parent.level || 1)
        );
        const lim = farm.plotLimits[lvl - 1];
        if (lim) {
          return x >= lim[0] && x < lim[2] && y >= lim[1] && y < lim[3];
        }
      }
    } catch (e) {}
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
  //
  // Priority: deterministic breeds (cross/self) before weed "spawn" recipes, so
  // we don't rip up useful crops to sit and wait for a weed. Meddleweed and its
  // fungus line are only pursued once the normal plant line is exhausted.
  function pickTarget(farm) {
    const candidates = [];
    for (const key of Object.keys(RECIPES)) {
      if (isUnlocked(farm, key)) continue;
      if (!farm.plants[key]) continue; // unknown on this game version
      if (parentsUnlocked(farm, RECIPES[key])) {
        candidates.push({ key, recipe: RECIPES[key] });
      }
    }
    if (!candidates.length) return null;
    // Rank: non-spawn first; then by recipe depth implied by insertion order.
    const spawnRank = (r) => (r.recipe.type === "spawn" ? 1 : 0);
    candidates.sort((a, b) => spawnRank(a) - spawnRank(b));
    return candidates[0];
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

    // Fill plant cells with parents. For a cross, assign the two parents by
    // COLUMN parity (parent A on even x, parent B on odd x) rather than by scan
    // index. On the checkerboard, each empty gap cell's horizontal neighbours
    // are plant cells in adjacent columns — so with column-based assignment
    // every gap sits between the two different parents and the mutation can
    // occur. (The old index-based A,B,A alternation left some gaps touching only
    // one parent, especially on non-square plots like the level-2 3x2 garden.)
    for (let i = 0; i < plantCells.length; i++) {
      const [x, y] = plantCells[i];
      const existing = plantKey(farm, x, y);
      let want;
      if (recipe.type === "spawn") {
        want = null; // weeds spawn on their own; just keep cells empty
      } else if (recipe.type === "cross") {
        want = parentKeys[x % parentKeys.length];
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

  // A non-immortal plant dies of old age at age 100, advancing ~ageTick +
  // ageTickR*rand per garden tick. Treat it as "about to wither" when it's
  // within ~2 ticks of death, so we can harvest-and-replant it before it dies.
  function nearWither(p, tile) {
    if (!p || p.immortal) return false;
    const perTick = (p.ageTick || 0) + (p.ageTickR || 0);
    const margin = Math.max(5, perTick * 2);
    return tile[1] >= 100 - margin;
  }

  // Harvest plants that should be cleared:
  //   - the matured TARGET mutation (harvesting is what banks the unlock),
  //   - stray mature weeds/junk that aren't parents,
  //   - PARENTS that are about to wither — we harvest them a touch early so
  //     layoutRecipe (which runs right after) replants a fresh young one. This
  //     stops parents from dying of old age and leaving the breeding layout
  //     broken (previously the bot let them wither and only replanted after
  //     death, which wasted the plant and briefly stalled the layout).
  function harvestTargets(farm, target) {
    const parentKeys = target ? target.recipe.need.map((n) => n.key) : [];
    eachTile(farm, (x, y) => {
      const key = plantKey(farm, x, y);
      if (!key) return;
      const p = farm.plants[key];
      const tile = farm.plot[y][x];
      const isParent = parentKeys.indexOf(key) !== -1;
      const mature = tile[1] >= p.mature;

      if (target && key === target.key && mature) {
        harvestTile(farm, x, y); // mature mutation -> harvest to bank the unlock
      } else if (target && isParent) {
        // keep parents growing for mutations, but harvest just before they'd
        // wither so a fresh one can be replanted in their place
        if (nearWither(p, tile)) harvestTile(farm, x, y);
      } else if (target && !isParent && mature && !p.immortal) {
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

  // How many cookies the garden wants kept available for its next plant, so the
  // optimizer can avoid starving it. 0 = the garden needs nothing right now.
  // Published each garden tick; read by the optimizer.
  let gardenReserve = 0;

  function seedCost(farm, plantId) {
    const seed = farm.plantsById && farm.plantsById[plantId];
    if (!seed) return 0;
    try {
      return farm.getCost ? farm.getCost(seed) : 0;
    } catch (e) {
      return 0;
    }
  }

  // Is there at least one empty tile the garden would want to plant on?
  function hasEmptyPlantCell(farm) {
    let empty = false;
    eachTile(farm, (x, y) => {
      if (!empty && farm.plot[y][x][0] === 0) empty = true;
    });
    return empty;
  }

  // Compute what the garden will want to spend next, for the reserve. We reserve
  // one seed's cost (enough for its next single planting action) rather than a
  // whole plot, so we don't over-hoard.
  function computeGardenReserve(farm, mode, target) {
    if (!hasEmptyPlantCell(farm)) return 0; // nothing to plant => no reserve
    if (mode === "bakeberry") return seedCost(farm, GARDEN.bakeberry);
    if (mode === "goldenclover") return seedCost(farm, GARDEN.goldenClover);
    // unlock mode: reserve the most expensive parent seed we'd plant.
    if (target) {
      let max = 0;
      for (const n of target.recipe.need) {
        const p = farm.plants[n.key];
        if (p) max = Math.max(max, seedCost(farm, p.id));
      }
      return max;
    }
    return 0;
  }

  function tickGarden() {
    gardenReserve = 0; // reset; recomputed below if the garden is active
    if (!settings.autoGarden) return;
    const farm = getMinigame("Farm");
    if (!farm || !farm.plot || !farm.plants) return;
    const canAct =
      typeof farm.useTool === "function" || typeof farm.clickTile === "function";
    if (!canAct) return;

    if (window.__ccGardenDebug) {
      const cells = [];
      eachTile(farm, (x, y) => cells.push(x + "," + y));
      const lvl = farm.parent ? farm.parent.level : "?";
      gdbg(
        "farm level",
        lvl,
        "| unlocked tiles (" + cells.length + "):",
        cells.join("  ")
      );
    }

    if (settings.gardenMode === "bakeberry") {
      gardenReserve = computeGardenReserve(farm, "bakeberry", null);
      gardenHarvestAndReplant(farm, GARDEN.bakeberry, resolveSoil(SOIL.fertilizer));
      return;
    }
    if (settings.gardenMode === "goldenclover") {
      gardenReserve = computeGardenReserve(farm, "goldenclover", null);
      gardenHarvestAndReplant(farm, GARDEN.goldenClover, resolveSoil(SOIL.clay));
      return;
    }

    // "unlock" mode: drive the whole seed log to 100%.
    const target = pickTarget(farm);
    if (!target) {
      // Everything unlockable is unlocked. Nothing to do; leave the plot be.
      gdbg("all targets unlocked - nothing to breed");
      return;
    }
    gardenReserve = computeGardenReserve(farm, "unlock", target);
    gdbg(
      "target:",
      target.key,
      "(" + target.recipe.type + ") parents:",
      target.recipe.need.map((n) => n.key).join("+"),
      "soil:",
      farm.soil
    );
    // Soil choice: weeds (meddleweed) spawn from empty fertilizer soil, so
    // default to fertilizer for spawn recipes. For breeding recipes use the
    // best mutation soil available — wood chips once you own 300 Farms, else
    // clay. The user's gardenSoil setting overrides this when it isn't "auto".
    const defaultSoil =
      target.recipe.type === "spawn" ? SOIL.fertilizer : bestUnlockSoil(farm);
    changeSoil(farm, resolveSoil(defaultSoil));
    // First bank any mature target mutations / clear mature junk, then (re)lay
    // out the parents for the current target.
    harvestTargets(farm, target);
    layoutRecipe(farm, target);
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

  // If owning `targetAmount` of this building would unlock an "own N of this
  // building" achievement that isn't won yet, return that achievement; else
  // null. These are the tiered achievements (threshold = Tiers[tier].achievUnlock
  // = 1,50,100,150,200,...). Only normal-pool, not-yet-won ones count.
  function buildingCountAchievementAt(b, targetAmount) {
    try {
      const tiered = b.tieredAchievs;
      if (!tiered || !Game.Tiers) return null;
      for (const tier in tiered) {
        const ach = tiered[tier];
        if (!ach || ach.won) continue;
        if (ach.pool && ach.pool !== "" && ach.pool !== "normal") continue;
        const t = Game.Tiers[tier];
        if (t && typeof t.achievUnlock === "number" && targetAmount >= t.achievUnlock) {
          // Only the threshold we're newly crossing (previous amount was below).
          return { ach: ach, threshold: t.achievUnlock };
        }
      }
    } catch (e) {}
    return null;
  }

  // Marginal CpS of buying one more of a building, measured non-destructively:
  // bump amount, recalc, read delta, restore. No cookies spent, price base uses
  // (amount - free) so nothing is corrupted.
  //
  // If the purchase would cross a building-count achievement threshold (and the
  // optimizerAchievements setting is on), we also temporarily mark that
  // achievement won and bump the milk level before recalculating, so the delta
  // includes the extra CpS the achievement grants through the Kitten (milk)
  // multipliers. This nudges the optimizer toward purchases that bag an
  // achievement. Everything is restored afterward.
  function buildingMarginalCps(b, baseCps) {
    // PRECISION: do NOT compute this as (CalculateGains after +1) - baseCps.
    // Late game both totals are enormous (e.g. 6e20) and one building's extra
    // CpS is tiny by comparison, so the subtraction of two near-equal huge
    // floats rounds to 0 — which made every building look like zero gain and
    // the optimizer refuse to buy anything ("affordableBest=none"). Instead we
    // read the building's OWN per-unit contribution directly from the game's
    // stored values, which has no cancellation.
    //
    // The game computes: me.storedCps = per-unit CpS (incl. its level), and
    // Game.cookiesPs includes sum(amount*storedCps) * Game.globalCpsMult. So one
    // more unit adds ~ storedCps * globalCpsMult. (Second-order synergy effects
    // from the extra building are negligible for ranking.)
    let marginal = 0;
    try {
      const perUnit =
        typeof b.storedCps === "number"
          ? b.storedCps
          : typeof b.cps === "function"
          ? b.cps(b)
          : 0;
      const mult = typeof Game.globalCpsMult === "number" ? Game.globalCpsMult : 1;
      marginal = perUnit * mult;
    } catch (e) {
      marginal = 0;
    }

    // Achievement bonus: if buying the next one crosses an "own N" achievement,
    // add the CpS the extra milk/Kitten multiplier would grant. This part is a
    // multiplier on the WHOLE CpS, so it's large enough to measure safely via a
    // single simulated recalc (bump milk, recalc, compare to baseCps).
    if (settings.optimizerAchievements) {
      const hit = buildingCountAchievementAt(b, b.amount + 1);
      if (hit) {
        const prevMilk = Game.milkProgress;
        const prevOwned = Game.AchievementsOwned;
        try {
          hit.ach.won = 1;
          Game.AchievementsOwned = (Game.AchievementsOwned || 0) + 1;
          Game.milkProgress = Game.AchievementsOwned / 25;
          const after = recalcCps();
          hit.ach.won = 0;
          Game.AchievementsOwned = prevOwned;
          Game.milkProgress = prevMilk;
          recalcCps();
          const achBonus = after - baseCps; // milk multiplier delta (large, safe)
          if (achBonus > 0) marginal += achBonus;
        } catch (e) {
          try {
            hit.ach.won = 0;
            Game.AchievementsOwned = prevOwned;
            Game.milkProgress = prevMilk;
            recalcCps();
          } catch (e2) {}
        }
      }
    }
    return marginal;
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

    // Buildings. Game.ObjectsById / Game.UpgradesById are id-keyed collections
    // (the game iterates them with for..in, not for..of), so we take their
    // values. Object.values works whether they're arrays or plain objects.
    if (Game.ObjectsById) {
      for (const b of Object.values(Game.ObjectsById)) {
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

    // Upgrades: only the handful the store is actually showing right now
    // (Game.UpgradesInStore), NOT the whole 700+ catalog — each candidate costs
    // two CalculateGains() passes, so scanning the full list every rank is pure
    // waste (and heavy late-game). The store list is the correct candidate set.
    if (settings.optimizerBuyUpgrades && Array.isArray(Game.UpgradesInStore)) {
      for (const u of Game.UpgradesInStore) {
        if (!u || u.bought) continue;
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
    if (window.__ccOptDebug) {
      const r = (n) =>
        n === Infinity ? "∞" : typeof Beautify === "function" ? Beautify(Math.round(n)) : Math.round(n);
      const top = out
        .slice(0, 6)
        .map((e) => e.name + "[dcps=" + r(e.dcps) + " pay=" + r(e.payback) + "]")
        .join("  ");
      const affordableCount = out.filter((e) => e.payback < Infinity).length;
      console.log(
        "[CC Auto opt] ranked " + out.length + " items, " + affordableCount +
          " with CpS gain | baseCps=" + r(baseCps) + " | top: " + top
      );
    }
    return { baseCps, list: out };
  }

  // Record the latest recommendation so the UI/console can surface it.
  // lastReco  = the overall best-value buy (gold highlight).
  // lastSecondary = the best buy we can actually afford right now, shown (blue)
  //                 only when it differs from lastReco — i.e. the best is still
  //                 out of range and this is the in-range alternative.
  let lastReco = null;
  let lastSecondary = null;
  // The purchase the optimizer settled on last re-rank, plus how many cookies
  // to keep in reserve, so the fast execute loop can buy it the moment it's
  // affordable without re-ranking. null target = holding/saving.
  let lastTarget = null;
  let lastReserveAmount = 0;

  function tickOptimizer() {
    if (!settings.optimizer) {
      lastReco = null; // clear any stale pick so the UI/overlay don't show it
      lastSecondary = null;
      return;
    }
    const odbg = window.__ccOptDebug
      ? (reason) => console.log("[CC Auto opt] no-op: " + reason)
      : null;
    if (!Game.ObjectsById) {
      if (odbg) odbg("Game.ObjectsById not ready");
      return;
    }
    // Stand down while a Godzamok combo is in progress: the optimizer must not
    // rebuy the buildings Godzamok just sold (that would waste cookies and kill
    // the Devastation click bonus). godzamokRebuy handles buying them back.
    if (gzState === "sold") {
      if (odbg) odbg("Godzamok combo in progress (gzState=sold)");
      return;
    }

    const { baseCps, list } = rankPurchases();
    if (!list.length) {
      if (odbg) odbg("ranked list is empty (no buildings/upgrades found)");
      return;
    }

    // The best *value* purchase (finite payback). Fall back to the cheapest
    // zero-CpS upgrade only if literally nothing produces CpS.
    let best = list.find((e) => e.payback < Infinity);
    if (!best) {
      // nothing improves CpS; optionally grab a cheap unlock upgrade
      best = list.find((e) => e.kind === "upgrade") || null;
    }
    if (!best) {
      if (odbg) odbg("no best pick (nothing with finite payback or any upgrade)");
      return;
    }

    lastReco = best;
    lastSecondary = null; // recomputed in the lookahead block below if applicable

    // Cookie reserve: keep a % of the current bank untouched (useful so golden
    // "Lucky" payouts, which scale with your bank, aren't starved).
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    let spendable = Game.cookies * (1 - reservePct);

    // Garden coordination: if the auto-garden needs cookies for its next seed,
    // decide whether to hold that amount back so the garden gets first dibs.
    const gReserve = settings.autoGarden ? gardenReserve : 0;
    let gReserveHold = 0; // absolute cookies actually held for the garden
    if (gReserve > 0) {
      const mode = settings.gardenPriority;
      let hold = false;
      if (mode === "gardenFirst") {
        hold = true;
      } else if (mode === "buildingsFirst") {
        hold = false;
      } else {
        // balanced: hold only if the seed is "cheap enough" — costs no more than
        // gardenPriorityThreshold seconds of current CpS. Too-expensive seeds
        // shouldn't block cheap, fast-payback buildings.
        const thresholdCookies =
          baseCps > 0
            ? baseCps * clamp(settings.gardenPriorityThreshold, 0, 100000)
            : Infinity;
        hold = gReserve <= thresholdCookies;
      }
      // Only hold for the garden if the garden can actually BUY the seed right
      // now (its cost fits in the bank). If the seed costs more than you have,
      // the garden can't plant it this moment anyway, so reserving for it is a
      // pure deadlock — it would block every building for a seed that won't be
      // bought. In that case hold nothing and let buildings progress; the garden
      // plants once the bank naturally reaches the seed price.
      if (hold && gReserve > Game.cookies) {
        hold = false;
        if (window.__ccOptDebug) {
          console.log(
            "[CC Auto opt] NOT holding for garden: seed costs " +
              Math.round(gReserve) + " > bank " + Math.round(Game.cookies) +
              " (can't afford it yet); letting buildings buy"
          );
        }
      }
      if (hold) {
        gReserveHold = gReserve;
        spendable = Math.max(0, spendable - gReserveHold);
        if (window.__ccOptDebug) {
          console.log(
            "[CC Auto opt] holding",
            Math.round(gReserveHold),
            "for garden (" + mode + ", seed wants " + Math.round(gReserve) +
              ", capped at 50% of bank); spendable",
            Math.round(spendable)
          );
        }
      }
    }

    // Lookahead: if a strictly better-value buy is almost affordable, don't
    // spend on a worse one now — wait for it. "Almost" = we could afford the
    // better option within the time its own payback would take to matter; we
    // `best` is the lowest-payback buy overall (the gold goal). When it isn't
    // affordable yet, we still buy the best affordable positive-CpS item now
    // rather than idling — that's mathematically optimal: idle cookies earn
    // nothing, and a positive-payback upgrade both pays for itself AND speeds us
    // toward the gold buy. (Protecting a cookie bank for golden "Lucky" payouts
    // is a separate concern, handled by the reserve % below, not by refusing to
    // buy buildings.) The gold ring still marks `best` as the goal; blue marks
    // what we buy in the meantime.
    let target = best;
    // The best buy we can afford right now (used for the "in-range" blue
    // highlight and as the lookahead fallback). Null if we can't afford any
    // CpS-positive buy yet.
    const affordableBest = list.find(
      (e) => e.payback < Infinity && e.price <= spendable
    );
    const bestAffordable = best.price <= spendable;

    // What to actually BUY now. Idle cookies earn nothing, so by default we buy
    // the best affordable positive-payback item right now — even while the gold
    // best buy is still out of reach (a good affordable upgrade accelerates
    // everything, including reaching that gold buy). The gold ring still points
    // at the ultimate best as the goal; blue points at what we're buying now.
    //
    // The optional "idle-save" behaviour (buy NOTHING and bank cookies for the
    // gold buy) only kicks in when Look ahead is on AND there's no affordable
    // positive-payback buy at all — i.e. the only things we could afford are
    // zero-CpS items we'd rather not waste the bank on. We never sit idle when a
    // genuinely good affordable buy exists.
    if (!bestAffordable) {
      // Candidate to buy "on the way": the best-payback item we can afford now,
      // or if none affordable, the cheapest positive-CpS item (soonest to reach).
      let soonCandidate = affordableBest;
      if (!soonCandidate) {
        for (const e of list) {
          if (e.payback < Infinity && (!soonCandidate || e.price < soonCandidate.price)) {
            soonCandidate = e;
          }
        }
      }

      // PATIENCE: don't fritter cookies on a much-worse buy when `best` (the
      // top payback-time pick) is clearly superior and reachable. Buying a tiny
      // <1%-CpS upgrade while saving for a transformative one is wasteful —
      // especially during a frenzy, when banking reaches the big one fast.
      //
      // Rule: prefer to SAVE for `best` when its payback is at least
      // `optimizerPatience`x better than the candidate's, and `best` is within a
      // sane wait (<= best's own payback time of banking — i.e. we'd afford it
      // before it would even pay itself back). Otherwise buy the candidate now.
      const patience = Math.max(1, Number(settings.optimizerPatience) || 1);
      let saveForBest = false;
      if (soonCandidate && best && best.obj !== soonCandidate.obj && baseCps > 0) {
        const betterRatio = soonCandidate.payback / best.payback; // >1 means best is better
        const waitForBest = (best.price - Game.cookies) / baseCps;
        // During a frenzy, income is inflated so the wait estimate is short and
        // saving is extra attractive; relax the reachability bound then.
        const frenzyOn = cpsBoostActive();
        const reachable = waitForBest <= best.payback * (frenzyOn ? 4 : 1);
        if (betterRatio >= patience && reachable) saveForBest = true;
      }

      if (saveForBest) {
        target = null; // hold and bank toward `best`
        if (window.__ccOptDebug) {
          const waitSecs = baseCps > 0 ? (best.price - Game.cookies) / baseCps : Infinity;
          console.log(
            "[CC Auto opt] saving for " + best.name + " (payback " +
              Math.round(best.payback) + "s, ~" + Math.round(waitSecs) +
              "s away) instead of weaker " +
              (soonCandidate ? soonCandidate.name : "?")
          );
        }
      } else {
        target = soonCandidate || null;
        if (window.__ccOptDebug && target) {
          const waitSecs = baseCps > 0 ? (target.price - Game.cookies) / baseCps : Infinity;
          console.log(
            "[CC Auto opt] buying on the way: " + target.name +
              " (payback " + Math.round(target.payback) + "s, ~" + Math.round(waitSecs) + "s away)"
          );
        }
      }
    }

    // Blue highlight = the thing we'll actually buy next (target), shown only
    // when it differs from the gold best buy (i.e. best is out of range and
    // we're working up to it via a cheaper pick).
    lastSecondary =
      target && best && target.obj !== best.obj ? target : null;

    // Remember the chosen target + the garden hold so the fast execute loop can
    // buy it the instant it's affordable, without waiting for the next
    // (expensive) re-rank. null target = we're holding/saving.
    lastTarget = target;
    lastReserveAmount = gReserveHold; // absolute cookies held for the garden

    if (window.__ccOptDebug) {
      const r = (n) => (typeof Beautify === "function" ? Beautify(Math.round(n)) : Math.round(n));
      console.log(
        "[CC Auto opt] rank:",
        "cookies=" + r(Game.cookies),
        "| reserve%=" + Math.round(reservePct * 100),
        "| gardenHold=" + r(gReserveHold),
        "| spendable=" + r(spendable),
        "| best=" + (best ? best.name + "@" + r(best.price) + (bestAffordable ? " (affordable)" : " (NOT yet)") : "none"),
        "| affordableBest=" + (affordableBest ? affordableBest.name + "@" + r(affordableBest.price) : "none"),
        "| target=" + (target ? target.name : "HOLD (buy nothing)"),
        "| action=" + settings.optimizerAction
      );
    }

    if (settings.optimizerAction !== "buy") return; // recommend-only: stop here
    buyTargetIfAffordable();
  }

  // Buy the current target if we can afford it within the reserve. Called at the
  // end of a re-rank and by the fast execute loop (~10x/s), so a purchase
  // happens as soon as the cookies are there rather than up to a second later.
  // Cheap: no ranking, just an affordability check + a single buy per call.
  //
  // IMPORTANT: this does exactly ONE buy and does NOT re-rank or recurse. After
  // buying it clears lastTarget; the next target is chosen by the normal 1 Hz
  // optimizerLoop (or an on-click bump). The earlier version re-ranked itself
  // via setTimeout after every buy, which — with many cheap items affordable at
  // once — spawned a flood of full re-ranks and froze the page. We rely on the
  // steady loops instead, which is bounded and safe.
  function buyTargetIfAffordable() {
    const dbg = window.__ccOptDebug
      ? (reason, extra) =>
          console.log("[CC Auto buy] skip: " + reason, extra || "")
      : null;

    if (settings.optimizerAction !== "buy") {
      if (dbg) dbg("action is not 'buy' (recommend mode)");
      return;
    }
    if (gzState === "sold") {
      if (dbg) dbg("Godzamok combo in progress");
      return;
    }
    const target = lastTarget;
    if (!target || !target.obj) {
      if (dbg) dbg("no target queued (holding/saving or nothing chosen)");
      return;
    }
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    const spendable = Game.cookies * (1 - reservePct) - (lastReserveAmount || 0);
    let price;
    try {
      price = target.obj.getPrice();
    } catch (e) {
      if (dbg) dbg("getPrice() threw for " + target.name, e);
      lastTarget = null;
      return;
    }
    const r = (n) => (typeof Beautify === "function" ? Beautify(Math.round(n)) : Math.round(n));
    if (!(price > 0)) {
      if (dbg) dbg("price not > 0 for " + target.name, price);
      return;
    }
    if (price > spendable) {
      if (dbg)
        dbg(
          "can't afford " + target.name,
          "price=" + r(price) + " spendable=" + r(spendable) +
            " (cookies=" + r(Game.cookies) + " reserve%=" + Math.round(reservePct * 100) +
            " gardenHold=" + r(lastReserveAmount || 0) + ")"
        );
      return; // keep waiting
    }
    let ok = false;
    try {
      if (target.kind === "building") { target.obj.buy(1); ok = true; }
      else if (typeof target.obj.buy === "function") { target.obj.buy(); ok = true; }
    } catch (e) {
      if (dbg) dbg("buy() threw for " + target.name, e);
    }
    if (window.__ccOptDebug && ok) {
      console.log("[CC Auto buy] BOUGHT " + target.name + " @" + r(price));
    }
    // Spent: clear it. The next optimizerLoop (<=1s) or an on-click bump picks
    // the next target. No re-rank here — that's what caused the freeze.
    lastTarget = null;
  }

  // Upgrades we must NOT auto-buy even though they're cheap/non-CpS, because
  // they change the run in ways the player should choose: season switches, and
  // anything that starts/advances the Grandmapocalypse. (The Grandmapocalypse
  // research is pool 'tech' and already excluded below, but we name a few
  // explicitly as belt-and-suspenders.)
  const FREEBIE_DENY = new Set([
    "One mind",
    "Communal brainsweep",
    "Elder Pact",
    "Elder Covenant",
    "Festive biscuit", // Christmas season switch
    "Ghostly biscuit", // Halloween
    "Lovesick biscuit", // Valentine's
    "Fool's biscuit", // Business Day
    "Bunny biscuit", // Easter
    "Chocolate egg", // one-time giant cookie gift — let the player time it
  ]);

  // Buy affordable "freebie" upgrades — ones that don't show a direct CpS gain
  // in the ranker but are near-always worth owning (clicking upgrades,
  // golden-cookie upgrades, kittens, cookie flavours, grandma synergies, etc.).
  // Safe filter: in the store, unlocked, not bought, cookie-priced, NOT in a
  // consequential pool (prestige/tech/toggle/debug) and not on the denylist.
  // Buys at most one per call (cheap). Runs even in "recommend" mode? No — only
  // when auto-buy is on, so it never surprises a recommend-only user.
  function buyFreebieUpgrades() {
    if (!settings.optimizerBuyFreebies) return;
    if (settings.optimizerAction !== "buy") return;
    if (gzState === "sold") return;
    if (!Array.isArray(Game.UpgradesInStore)) return;
    const reservePct = clamp(settings.optimizerReservePct, 0, 95) / 100;
    const spendable = Game.cookies * (1 - reservePct);
    for (const u of Game.UpgradesInStore) {
      if (!u || u.bought) continue;
      if (u.pool === "prestige" || u.pool === "tech" || u.pool === "toggle" || u.pool === "debug") continue;
      if (u.priceLumps > 0) continue;
      if (FREEBIE_DENY.has(u.name)) continue;
      let price;
      try {
        price = u.getPrice();
      } catch (e) {
        continue;
      }
      if (!(price > 0) || price > spendable) continue;
      try {
        if (typeof u.buy === "function") u.buy();
        else if (typeof u.click === "function") u.click();
        if (window.__ccOptDebug) console.log("[CC Auto buy] freebie upgrade: " + u.name + " @" + Math.round(price));
      } catch (e) {}
      return; // one per call; next tick gets the next
    }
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

  // ------------------------------------------------------- in-game settings UI
  // A tab button pinned to the left edge of the game that opens a settings
  // panel. The panel is built in the page from a schema, reads the live
  // `settings`, and writes changes back via setSetting() (-> content script ->
  // storage). This is the same control set as the toolbar popup, now on-page.
  const PANEL_ID = "ccAutoPanel";
  const TAB_ID = "ccAutoTab";
  let panelInited = false;

  // Control schema. type: "toggle" | "range" | "select".
  // range: [min,max,step,suffix]; select: [[value,label],...]. adv:true tucks
  // it under the Advanced section.
  // Simplified schema. The visible panel is deliberately tiny: a master switch
  // and an "Enable all bots" button (added in initPanel) are all you normally
  // touch. Every individual knob lives under the collapsed "Advanced" section,
  // pre-set to sensible defaults, so a set-and-forget user never has to look at
  // them — but they remain fully editable for anyone who wants to.
  //
  // The list of bot toggles the "Enable all bots" button flips on. Keeping it
  // here (next to the schema) so it stays in sync if bots are added/removed.
  const BOT_TOGGLES = [
    "autoClick",
    "autoGolden",
    "autoWrath",
    "autoLump",
    "autoStock",
    "stockAutoBroker",
    "autoSeason",
    "autoOpenMinigames",
    "autoPantheon",
    "autoGarden",
    "optimizer",
    "godzamok",
    "grimoire",
  ];

  const UI = [
    { section: "Advanced", adv: true },
    { k: "autoClick", t: "toggle", label: "Auto-click cookie", adv: true },
    { k: "clicksPerSecond", t: "range", label: "Clicks / sec", r: [1, 50, 1, ""], adv: true },
    { k: "autoGolden", t: "toggle", label: "Pop golden cookies", adv: true },
    { k: "optimizer", t: "toggle", label: "Buy best value", adv: true },
    {
      k: "optimizerAction",
      t: "select",
      label: "Auto-buy mode",
      o: [["recommend", "Highlight only"], ["buy", "Auto-buy"]],
      adv: true,
    },
    { k: "autoLump", t: "toggle", label: "Harvest sugar lumps", adv: true },
    { k: "autoStock", t: "toggle", label: "Stock market", adv: true },
    { k: "autoGarden", t: "toggle", label: "Garden", adv: true },
    {
      k: "gardenMode",
      t: "select",
      label: "Garden mode",
      o: [
        ["unlock", "Unlock all seeds"],
        ["goldenclover", "Golden clover"],
        ["bakeberry", "Bakeberry"],
      ],
      adv: true,
    },
    { k: "godzamok", t: "toggle", label: "Godzamok combo", adv: true },
    { k: "grimoire", t: "toggle", label: "Grimoire combo", adv: true },
    { k: "autoWrath", t: "toggle", label: "Pop red (wrath) cookies", adv: true },
    { k: "goldenDelayMs", t: "range", label: "Golden pop delay", r: [0, 3000, 100, "ms"], adv: true },
    { k: "optimizerOverlay", t: "toggle", label: "In-game highlight", adv: true },
    { k: "optimizerLookahead", t: "toggle", label: "Look ahead (save for best)", adv: true },
    { k: "optimizerBuyUpgrades", t: "toggle", label: "Include upgrades", adv: true },
    { k: "optimizerBuyFreebies", t: "toggle", label: "Buy non-CpS upgrades too", adv: true },
    { k: "optimizerAchievements", t: "toggle", label: "Value building achievements", adv: true },

    { k: "optimizerReservePct", t: "range", label: "Cookie reserve", r: [0, 95, 5, "%"], adv: true },
    { k: "optimizerPatience", t: "range", label: "Patience (save for big buys)", r: [1, 5, 0.5, "x"], adv: true },
    {
      k: "gardenSoil",
      t: "select",
      label: "Garden soil",
      o: [
        ["auto", "Auto"], ["fertilizer", "Fertilizer"], ["clay", "Clay"],
        ["woodchips", "Wood chips"], ["dirt", "Dirt"],
      ],
      adv: true,
    },
    {
      k: "gardenPriority",
      t: "select",
      label: "Garden vs. buildings",
      o: [["balanced", "Balanced"], ["gardenFirst", "Garden first"], ["buildingsFirst", "Buildings first"]],
      adv: true,
    },
    { k: "gardenPriorityThreshold", t: "range", label: "Garden-first if ≤", r: [0, 600, 10, "s"], adv: true },
    { k: "stockBuyBelow", t: "range", label: "Stock buy below", r: [0, 100, 5, "%"], adv: true },
    { k: "stockSellAbove", t: "range", label: "Stock sell above", r: [0, 100, 5, "%"], adv: true },
    { k: "stockAutoBroker", t: "toggle", label: "Auto-hire brokers", adv: true },
    {
      k: "stockBrokerTarget",
      t: "select",
      label: "Broker target",
      o: [
        ["0", "None"],
        ["59", "59 (≈1% overhead)"],
        ["100", "100"],
        ["162", "162 (0% shown)"],
      ],
      adv: true,
    },
    { k: "autoSeason", t: "toggle", label: "Auto-grind seasons", adv: true },
    { k: "seasonMaxSwitches", t: "range", label: "Max season switches", r: [0, 100, 5, ""], adv: true },
    { k: "autoOpenMinigames", t: "toggle", label: "Auto-open minigames", adv: true },
    { k: "autoPantheon", t: "toggle", label: "Auto-slot Pantheon", adv: true },
    { k: "godzamokSellPct", t: "range", label: "Godzamok sell %", r: [10, 90, 10, "%"], adv: true },
    { k: "godzamokKeepTop", t: "range", label: "Keep top buildings", r: [0, 10, 1, ""], adv: true },
    { k: "godzamokProtectWrinklers", t: "toggle", label: "Godzamok: pause on wrinklers", adv: true },
    { k: "grimoireRequireBuff", t: "toggle", label: "Grimoire: only during a boost", adv: true },
    { k: "debugLog", t: "toggle", label: "Debug log (console)", adv: true },
  ];

  function panelCss() {
    return (
      "#" + TAB_ID + "{position:fixed;left:0;top:45%;z-index:2000001;cursor:pointer;" +
      "background:#d9a441;color:#2b1d10;font:700 12px system-ui,sans-serif;" +
      "padding:10px 6px;border-radius:0 8px 8px 0;writing-mode:vertical-rl;" +
      "text-orientation:mixed;box-shadow:2px 2px 8px rgba(0,0,0,0.5);user-select:none;}" +
      "#" + TAB_ID + ":hover{background:#e7b858;}" +
      "#" + PANEL_ID + "{position:fixed;left:0;top:0;bottom:0;width:270px;z-index:2000002;" +
      "background:#2b1d10;color:#f4e3c6;font:13px/1.4 system-ui,sans-serif;" +
      "border-right:1px solid #d9a441;box-shadow:3px 0 14px rgba(0,0,0,0.6);" +
      "overflow-y:auto;transform:translateX(-100%);transition:transform 0.2s;padding:12px 14px;}" +
      "#" + PANEL_ID + ".open{transform:translateX(0);}" +
      "#" + PANEL_ID + " h2{font-size:15px;margin:0 0 10px;color:#e7b858;}" +
      "#" + PANEL_ID + " .ccSec{font-weight:700;color:#e7b858;margin:12px 0 4px;font-size:12px;" +
      "border-top:1px solid #52412b;padding-top:8px;}" +
      "#" + PANEL_ID + " .ccRow{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 0;}" +
      "#" + PANEL_ID + " .ccRow label{flex:1;user-select:none;}" +
      "#" + PANEL_ID + " .ccVal{min-width:40px;text-align:right;opacity:0.8;font-variant-numeric:tabular-nums;}" +
      "#" + PANEL_ID + " input[type=range]{width:100px;}" +
      "#" + PANEL_ID + " select{background:#3a2a18;color:#f4e3c6;border:1px solid #52412b;border-radius:5px;padding:2px 5px;max-width:150px;}" +
      "#" + PANEL_ID + " .ccMaster{background:#3a2a18;border:1px solid #52412b;border-radius:8px;padding:8px 10px;margin-bottom:8px;font-weight:700;}" +
      "#" + PANEL_ID + " .ccClose{position:absolute;right:10px;top:10px;cursor:pointer;opacity:0.7;font-size:16px;}" +
      "#" + PANEL_ID + " .ccAdv{color:#e7b858;cursor:pointer;margin-top:10px;user-select:none;font-weight:600;}" +
      "#" + PANEL_ID + " .ccCheck{width:38px;height:20px;}" +
      "#" + PANEL_ID + " .ccAllBtn{background:#d9a441;color:#2b1d10;font-weight:700;text-align:center;" +
      "padding:10px;border-radius:8px;cursor:pointer;user-select:none;margin-bottom:6px;}" +
      "#" + PANEL_ID + " .ccAllBtn:hover{background:#e7b858;}" +
      "#" + PANEL_ID + " .ccHint{font-size:11px;opacity:0.6;margin-bottom:4px;}"
    );
  }

  // Build one control row; returns the DOM element and registers listeners.
  function buildRow(item) {
    const row = document.createElement("div");
    row.className = "ccRow";
    row.dataset.key = item.k;
    const label = document.createElement("label");
    label.textContent = item.label;
    row.appendChild(label);

    if (item.t === "toggle") {
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "ccCheck";
      input.checked = !!settings[item.k];
      input.addEventListener("change", () => setSetting(item.k, input.checked));
      row.appendChild(input);
    } else if (item.t === "range") {
      const [min, max, step, suffix] = item.r;
      const input = document.createElement("input");
      input.type = "range";
      input.min = min; input.max = max; input.step = step;
      input.value = Number(settings[item.k]);
      const val = document.createElement("span");
      val.className = "ccVal";
      const fmtVal = () =>
        (val.textContent =
          suffix === "s" && Number(input.value) === 0
            ? "∞"
            : input.value + suffix);
      fmtVal();
      input.addEventListener("input", () => {
        fmtVal();
        setSetting(item.k, Number(input.value));
      });
      row.appendChild(input);
      row.appendChild(val);
    } else if (item.t === "select") {
      const sel = document.createElement("select");
      for (const [v, lbl] of item.o) {
        const opt = document.createElement("option");
        opt.value = v; opt.textContent = lbl;
        sel.appendChild(opt);
      }
      sel.value = settings[item.k];
      sel.addEventListener("change", () => setSetting(item.k, sel.value));
      row.appendChild(sel);
    }
    return row;
  }

  function initPanel() {
    if (panelInited) return;
    panelInited = true;

    const style = document.createElement("style");
    style.id = "ccAutoPanelStyle";
    style.textContent = panelCss();
    document.head.appendChild(style);

    // Left-edge tab
    const tab = document.createElement("div");
    tab.id = TAB_ID;
    tab.textContent = "🍪 CC Auto";
    document.body.appendChild(tab);

    // Panel
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.innerHTML = '<div class="ccClose">✕</div><h2>🍪 CC Auto</h2>';

    // Master toggle
    const master = document.createElement("div");
    master.className = "ccMaster ccRow";
    const mLabel = document.createElement("label");
    mLabel.textContent = "Automation ON";
    const mInput = document.createElement("input");
    mInput.type = "checkbox";
    mInput.className = "ccCheck";
    mInput.dataset.key = "masterEnabled";
    mInput.checked = !!settings.masterEnabled;
    mInput.addEventListener("change", () => setSetting("masterEnabled", mInput.checked));
    master.appendChild(mLabel);
    master.appendChild(mInput);
    panel.appendChild(master);

    // One-click "Enable all bots": turns on the master switch plus every bot
    // toggle, so the set-and-forget user just clicks this once. Each bot keeps
    // its own default (clicks=50, delay=0, godzamok sell=90%, auto-buy, garden=
    // unlock, etc.), so this is all most people ever need to press.
    const allBtn = document.createElement("div");
    allBtn.className = "ccAllBtn";
    allBtn.textContent = "▶ Enable all bots";
    allBtn.addEventListener("click", () => {
      setSetting("masterEnabled", true);
      for (const k of BOT_TOGGLES) setSetting(k, true);
      // Reflect immediately in the panel without waiting for the storage echo.
      refreshPanelControls();
      const m = document.querySelector("#" + PANEL_ID + " .ccMaster input");
      if (m) m.checked = true;
      allBtn.textContent = "✓ All bots on";
      setTimeout(() => (allBtn.textContent = "▶ Enable all bots"), 1500);
    });
    panel.appendChild(allBtn);

    // A one-line hint so it's obvious nothing else needs touching.
    const hint = document.createElement("div");
    hint.className = "ccHint";
    hint.textContent = "That's it — everything else is pre-tuned under Advanced.";
    panel.appendChild(hint);

    // Build rows; Advanced rows go into a hidden container toggled by a header.
    let advWrap = null;
    for (const item of UI) {
      if (item.section) {
        const h = document.createElement("div");
        h.className = "ccSec";
        h.textContent = item.section;
        if (item.adv) {
          h.className = "ccAdv";
          h.textContent = "▸ Advanced";
          advWrap = document.createElement("div");
          advWrap.style.display = "none";
          h.addEventListener("click", () => {
            const open = advWrap.style.display === "none";
            advWrap.style.display = open ? "" : "none";
            h.textContent = (open ? "▾" : "▸") + " Advanced";
          });
          panel.appendChild(h);
          panel.appendChild(advWrap);
        } else {
          panel.appendChild(h);
        }
        continue;
      }
      const row = buildRow(item);
      if (item.adv && advWrap) advWrap.appendChild(row);
      else panel.appendChild(row);
    }

    document.body.appendChild(panel);

    tab.addEventListener("click", () => panel.classList.toggle("open"));
    panel.querySelector(".ccClose").addEventListener("click", () =>
      panel.classList.remove("open")
    );
  }

  // Re-sync the panel's controls to the current settings (after an external
  // change). We only update values, not rebuild, to avoid losing focus.
  function refreshPanelControls() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    panel.querySelectorAll("[data-key]").forEach((el) => {
      const k = el.dataset.key;
      if (!(k in settings)) return;
      if (el.type === "checkbox") el.checked = !!settings[k];
    });
    panel.querySelectorAll(".ccRow").forEach((row) => {
      const k = row.dataset.key;
      if (!k || !(k in settings)) return;
      const range = row.querySelector("input[type=range]");
      const sel = row.querySelector("select");
      const chk = row.querySelector("input[type=checkbox]");
      if (range) range.value = Number(settings[k]);
      if (sel) sel.value = settings[k];
      if (chk) chk.checked = !!settings[k];
    });
  }

  // ----------------------------------------------------- optimizer overlay
  // In-game visuals: a glowing outline on the recommended building/upgrade and
  // a small floating panel. This reads lastReco directly in the page, so it
  // works regardless of the popup messaging.
  const OVERLAY_ID = "ccAutoOverlay";
  let overlayInited = false;

  function initOverlay() {
    if (overlayInited) return;
    overlayInited = true;

    const style = document.createElement("style");
    style.id = "ccAutoOverlayStyle";
    style.textContent =
      // Floating rings we position over the recommended buttons each frame. They
      // sit on top of the game and never touch its DOM, so store rebuilds can't
      // wipe them. pointer-events:none so they never block clicks.
      // Gold = overall best buy (what we're saving for). Blue = best in-range
      // buy right now (shown only when the best is out of range).
      "#" +
      rings.gold.id +
      "{position:fixed;z-index:1000000;pointer-events:none;box-sizing:border-box;" +
      "border:3px solid #ffd34d;border-radius:5px;" +
      "box-shadow:0 0 14px 4px rgba(255,211,77,0.85),inset 0 0 8px 1px rgba(255,211,77,0.55);" +
      "animation:ccAutoPulse 1.2s ease-in-out infinite;}" +
      "@keyframes ccAutoPulse{0%,100%{box-shadow:0 0 10px 2px rgba(255,211,77,0.55),inset 0 0 6px 1px rgba(255,211,77,0.4);}" +
      "50%{box-shadow:0 0 20px 7px rgba(255,211,77,1),inset 0 0 10px 2px rgba(255,211,77,0.7);}}" +
      "#" +
      rings.blue.id +
      "{position:fixed;z-index:999999;pointer-events:none;box-sizing:border-box;" +
      "border:3px solid #58b6ff;border-radius:5px;" +
      "box-shadow:0 0 12px 3px rgba(88,182,255,0.8),inset 0 0 7px 1px rgba(88,182,255,0.5);" +
      "animation:ccAutoPulseBlue 1.2s ease-in-out infinite;}" +
      "@keyframes ccAutoPulseBlue{0%,100%{box-shadow:0 0 9px 2px rgba(88,182,255,0.5),inset 0 0 6px 1px rgba(88,182,255,0.4);}" +
      "50%{box-shadow:0 0 16px 5px rgba(88,182,255,0.95),inset 0 0 9px 2px rgba(88,182,255,0.65);}}" +
      "#" +
      OVERLAY_ID +
      "{position:fixed;left:10px;bottom:10px;z-index:2000000;max-width:260px;" +
      "font:12px/1.4 system-ui,sans-serif;background:rgba(32,22,12,0.92);" +
      "color:#f4e3c6;border:1px solid #d9a441;border-radius:8px;padding:8px 10px;" +
      "box-shadow:0 2px 10px rgba(0,0,0,0.5);pointer-events:none;}" +
      "#" +
      OVERLAY_ID +
      " b{color:#ffd34d;}" +
      "#" +
      OVERLAY_ID +
      " .ccAutoTitle{font-weight:700;color:#e7b858;margin-bottom:3px;}";
    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = OVERLAY_ID;
    panel.style.display = "none";
    document.body.appendChild(panel);

    // Instant refresh: when you click a building or store upgrade, recompute the
    // recommendation right away so the highlight jumps to the next buy without
    // waiting for the 1s timer. We listen on the store containers (capture +
    // bubble) and re-rank on the next microtask, after the game has processed
    // the purchase. Mouse and touch both covered.
    const bump = () => {
      // Defer so the game's own click handler (the actual buy) runs first.
      setTimeout(() => {
        if (!settings.optimizer) return;
        guard(tickOptimizer);
        updateOverlay();
      }, 0);
    };
    for (const sel of ["products", "upgrades", "toggleUpgrades", "techUpgrades"]) {
      const el = document.getElementById(sel);
      if (el) {
        el.addEventListener("click", bump, true);
        el.addEventListener("touchend", bump, true);
      }
    }
    // Also catch the big-cookie-driven affordability changes cheaply: nothing
    // needed here, the 1s timer covers passive income.
  }

  // Highlights are floating rings positioned OVER the target element's bounding
  // box every animation frame. We don't put a class on the game's own element
  // because the game rebuilds the store DOM constantly (building rows refresh,
  // the upgrade store's innerHTML is rewritten), which would wipe the class and
  // make the outline blink out. A floating overlay we own is immune to that.
  //
  // Two rings: "gold" on the overall best buy (what we're saving for), and
  // "blue" on the best buy we can afford right now (shown only when the best is
  // out of range). Each ring carries a getter for its live reco, so when the
  // tracked element is rebuilt we re-resolve it immediately.
  const rings = {
    gold: { id: "ccAutoRing", el: null, raf: false, get: () => lastReco },
    blue: { id: "ccAutoRing2", el: null, raf: false, get: () => lastSecondary },
  };

  function ensureRingEl(ring) {
    let el = document.getElementById(ring.id);
    if (!el) {
      el = document.createElement("div");
      el.id = ring.id;
      el.style.display = "none";
      document.body.appendChild(el);
    }
    return el;
  }

  function positionRing(ring) {
    ring.raf = false;
    const box = document.getElementById(ring.id);
    if (!box) return;
    let target = ring.el;
    if (!target || !target.isConnected) {
      target = recoElement(ring.get());
      ring.el = target || null;
    }
    if (!target || !target.isConnected) {
      box.style.display = "none";
      if (ring.el) scheduleRing(ring);
      return;
    }
    const r = target.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) {
      box.style.display = "none";
    } else {
      box.style.display = "block";
      box.style.left = r.left + "px";
      box.style.top = r.top + "px";
      box.style.width = r.width + "px";
      box.style.height = r.height + "px";
    }
    if (ring.el) scheduleRing(ring);
  }

  function scheduleRing(ring) {
    if (ring.raf) return;
    ring.raf = true;
    requestAnimationFrame(() => positionRing(ring));
  }

  // Point a ring at a DOM element (or hide it if null).
  function setRing(ring, el) {
    ensureRingEl(ring);
    ring.el = el || null;
    if (!el) {
      const box = document.getElementById(ring.id);
      if (box) box.style.display = "none";
      return;
    }
    scheduleRing(ring);
  }

  // Convenience: set both rings from the current recos.
  function setHilite(bestEl) {
    setRing(rings.gold, bestEl);
    setRing(rings.blue, recoElement(lastSecondary));
  }

  function hideHilites() {
    setRing(rings.gold, null);
    setRing(rings.blue, null);
  }

  // Find the DOM element for a recommendation so we can outline it.
  function recoElement(reco) {
    if (!reco || !reco.obj) return null;
    try {
      if (reco.kind === "building") {
        return document.getElementById("product" + reco.obj.id);
      }
      if (reco.kind === "upgrade") {
        // Store upgrades render inside #upgrades with data-id = upgrade id.
        const store = document.getElementById("upgrades");
        if (!store) return null;
        return store.querySelector('[data-id="' + reco.obj.id + '"]');
      }
    } catch (e) {}
    return null;
  }

  function fmtNum(n) {
    if (n === null || n === undefined || !isFinite(n)) return "?";
    try {
      if (typeof Beautify === "function") return Beautify(Math.round(n));
    } catch (e) {}
    return String(Math.round(n));
  }

  function fmtSecs(s) {
    if (s === null || s === undefined || !isFinite(s)) return "no CpS gain";
    if (s < 60) return Math.round(s) + "s";
    if (s < 3600) return Math.round(s / 60) + "m";
    if (s < 86400) return (s / 3600).toFixed(1) + "h";
    return (s / 86400).toFixed(1) + "d";
  }

  function updateOverlay() {
    if (!settings.optimizer || !settings.optimizerOverlay) {
      // tear down visuals when off
      hideHilites();
      const p = document.getElementById(OVERLAY_ID);
      if (p) p.style.display = "none";
      return;
    }
    initOverlay();
    const panel = document.getElementById(OVERLAY_ID);
    if (!panel) return;

    const reco = lastReco;
    const el = recoElement(reco);
    setHilite(el);

    // Live "true cookies/sec" line, always shown.
    const rates = computeTrueRate();
    const rateLine =
      "<div style='opacity:.85'>" +
      fmtNum(rates.total) +
      "/s" +
      (rates.click > 0 ? " <span style='opacity:.7'>(+" + fmtNum(rates.click) + "/s clicks)</span>" : "") +
      "</div>";

    panel.style.display = "block";
    if (!reco) {
      panel.innerHTML =
        '<div class="ccAutoTitle">🍪 CC Auto</div>' + rateLine;
      return;
    }
    const asc = ascensionAdvice();
    const mode = settings.optimizerAction === "buy" ? "auto-buying" : "recommended";
    panel.innerHTML =
      '<div class="ccAutoTitle">🍪 Best buy (' +
      mode +
      ")</div>" +
      rateLine +
      "<b>" +
      reco.name +
      "</b> <span style='opacity:.7'>(" +
      reco.kind +
      ")</span><br>cost " +
      fmtNum(reco.price) +
      " &middot; pays back in " +
      fmtSecs(reco.payback === Infinity ? null : reco.payback) +
      // Blue in-range alternative, when the gold best buy is out of reach.
      (lastSecondary
        ? "<br><span style='color:#58b6ff'>In range: <b>" +
          lastSecondary.name +
          "</b> &middot; " +
          fmtNum(lastSecondary.price) +
          "</span>"
        : "") +
      (asc && asc.gain > 0
        ? "<br><span style='opacity:.8'>Ascend now: +" +
          fmtNum(asc.gain) +
          " prestige</span>"
        : "");
  }

  // ----------------------------------------------------------------- godzamok
  // Godzamok ("ruin" god) combo: selling buildings grants the Devastation buff,
  // which multiplies CLICKING power (+rate% per building sold; rate is 0.01 on
  // the diamond slot, 0.005 ruby, 0.0025 jade). Devastation lasts 10s. So during
  // a click buff (Click frenzy x777 / Dragonflight x1111) you sell buildings,
  // click like crazy for the overlap, then buy the buildings back.
  //
  // "How many to sell for max profit": each building sold adds flat click power
  // with no cap, so more is always more bonus — the limit is just what you're
  // willing to rebuy. We sell a configurable % of each building (optionally
  // sparing your most expensive building types), in ONE batch per combo so the
  // Devastation stack jumps to 1 + (total sold)*rate immediately, then rebuy the
  // exact amounts when the combo ends.
  //
  // Only worth it while you're actually clicking, so this pairs with the
  // auto-clicker (or your own manual clicking during the frenzy).
  let gzState = "idle"; // "idle" -> "sold" -> (combo ends) -> rebuy -> "idle"
  let gzSold = null; // { buildingName: amountSold } to rebuy later

  function godzamokActive() {
    try {
      // Safeguard: never sell buildings unless the auto-clicker is on. Godzamok
      // only pays off while clicking, and selling your whole economy with no
      // clicking would just be a loss. This is the hard guard (independent of
      // the popup UI), so the combo can't fire by accident.
      if (!settings.autoClick) return false;
      return !!(settings.godzamok && Game.hasGod && Game.hasGod("ruin"));
    } catch (e) {
      return false;
    }
  }

  function clickBuffActive() {
    try {
      return !!(Game.hasBuff("Click frenzy") || Game.hasBuff("Dragonflight"));
    } catch (e) {
      return false;
    }
  }

  function tickGodzamok() {
    if (!godzamokActive()) {
      // If disabled mid-combo, make sure we still rebuy what we sold.
      if (gzState === "sold") godzamokRebuy();
      return;
    }

    const inCombo = clickBuffActive();

    if (gzState === "idle" && inCombo) {
      // Start of a combo: sell buildings to stack Devastation.
      godzamokSell();
    } else if (gzState === "sold" && !inCombo && !Game.hasBuff("Devastation")) {
      // Combo over (click buff gone and Devastation faded): rebuy.
      godzamokRebuy();
    }
  }

  // Order building TYPES by current price so we can optionally spare the
  // most expensive ones (keepTop).
  function buildingsByPrice() {
    const list = [];
    for (const b of Object.values(Game.ObjectsById || {})) {
      if (b && b.amount > 0) {
        let price = 0;
        try {
          price = b.getPrice();
        } catch (e) {}
        list.push({ b, price });
      }
    }
    list.sort((a, z) => z.price - a.price); // most expensive first
    return list;
  }

  // Total count of non-cursor buildings — this is the `num` that drives click
  // power through the Thousand Fingers upgrade line (see Game.mouseCps). If this
  // collapses to ~0, clicks become worthless, so the combo must never sell so
  // much that this drops too far.
  function nonCursorBuildingCount() {
    let n = 0;
    for (const b of Object.values(Game.ObjectsById || {})) {
      if (b && b.name !== "Cursor") n += b.amount || 0;
    }
    return n;
  }

  function wrinklersPresent() {
    try {
      if (!Game.wrinklers) return false;
      for (const w of Game.wrinklers) {
        if (w && w.phase > 0) return true; // a wrinkler actually attached/sucking
      }
    } catch (e) {}
    return false;
  }

  // The Grandmapocalypse (and therefore ALL your wrinklers) ends the instant
  // Game.Objects['Grandma'].amount hits 0 — the game forces Game.elderWrath=0
  // in UpdateGrandmapocalypse when you have no grandmas. THIS is how the combo
  // lost wrinklers: selling grandmas away ended the wrath. So whenever the
  // Grandmapocalypse is active we must not sell grandmas down to zero (we skip
  // them entirely, which is safest and keeps wrinklers banked).
  function grandmapocalypseActive() {
    try {
      return (Game.elderWrath || 0) > 0;
    } catch (e) {
      return false;
    }
  }

  function godzamokSell() {
    const wrathOn = grandmapocalypseActive();

    // OPTIONAL hard pause while wrinklers are banked (off by default). Even with
    // this off, we still protect grandmas below so the wrath never ends.
    if (settings.godzamokProtectWrinklers && wrinklersPresent()) {
      if (window.__ccGodzamokDebug)
        console.log("[CC Auto godzamok] wrinklers present + pause-on - skipping");
      return;
    }

    const pct = clamp(settings.godzamokSellPct, 1, 90) / 100; // never 100%
    const keepTop = Math.max(0, settings.godzamokKeepTop | 0);

    // SAFETY 2: keep click power alive. Click value scales with the number of
    // non-cursor buildings, so we require a floor of buildings to REMAIN after
    // selling. Never sell the last `keepEach` of any building, and never let the
    // total non-cursor count drop below `minRemain`.
    const keepEach = 1; // always leave at least 1 of each building type
    const totalNonCursor = nonCursorBuildingCount();
    const minRemain = Math.ceil(totalNonCursor * 0.2); // keep >=20% of the economy

    const ranked = buildingsByPrice();
    const baseMouse = typeof Game.computedMouseCps === "number" ? Game.computedMouseCps : 0;

    gzSold = {};
    let totalSold = 0;
    let remaining = totalNonCursor;
    for (let i = 0; i < ranked.length; i++) {
      if (i < keepTop) continue; // spare the N most expensive building types
      const b = ranked[i].b;
      if (b.name === "Cursor") continue; // cursors don't add to click `num`; keep them
      if (wrathOn && b.name === "Grandma") continue; // selling grandmas ends the
      //   Grandmapocalypse and destroys all wrinklers — never during wrath
      let n = Math.floor(b.amount * pct);
      n = Math.min(n, Math.max(0, b.amount - keepEach)); // leave keepEach behind
      n = Math.min(n, Math.max(0, remaining - minRemain)); // respect the economy floor
      if (n <= 0) continue;
      try {
        b.sell(n); // triggers / stacks the Devastation buff
        gzSold[b.name] = (gzSold[b.name] || 0) + n;
        totalSold += n;
        remaining -= n;
      } catch (e) {}
    }

    if (totalSold <= 0) {
      gzSold = null;
      return;
    }

    // SAFETY 3: verify the sell actually HELPED clicking. Devastation is now
    // active; recompute click value. If selling somehow left click power lower
    // than before (e.g. we sold too much of a small economy), undo immediately.
    recalcCps();
    const afterMouse = typeof Game.computedMouseCps === "number" ? Game.computedMouseCps : 0;
    if (afterMouse < baseMouse) {
      if (window.__ccGodzamokDebug)
        console.log("[CC Auto godzamok] click power dropped (" + Math.round(baseMouse) +
          " -> " + Math.round(afterMouse) + "); rebuying, combo aborted");
      godzamokRebuy();
      return;
    }

    gzState = "sold";
    if (window.__ccGodzamokDebug) {
      console.log(
        "[CC Auto godzamok] sold", totalSold, "buildings; click power",
        Math.round(baseMouse), "->", Math.round(afterMouse), gzSold
      );
    }
  }

  function godzamokRebuy() {
    if (gzSold) {
      // Buy back exactly what we sold, cheapest types first (reverse of sell
      // order doesn't matter for cost; buy each building's own count).
      for (const name in gzSold) {
        const b = Game.Objects && Game.Objects[name];
        if (!b) continue;
        try {
          b.buy(gzSold[name]);
        } catch (e) {}
      }
      if (window.__ccGodzamokDebug) {
        console.log("[CC Auto godzamok] rebought", gzSold);
      }
    }
    gzSold = null;
    gzState = "idle";
  }

  // ----------------------------------------------------------------- grimoire
  // Auto-cast "Force the Hand of Fate" (Grimoire minigame on Wizard towers).
  // FtHoF summons a random golden cookie; popping that cookie during an existing
  // Frenzy stacks a second buff for a big combo. So we cast only when:
  //   - the Grimoire is unlocked (Wizard tower minigame loaded),
  //   - mana is full (M.magic >= M.magicM) and covers the spell cost,
  //   - no golden cookie is already on screen (each one adds +15% backfire),
  //   - and (if grimoireRequireBuff) a CpS boost is already active.
  // We auto-pop the summoned cookie via the existing golden-cookie popper.
  function getGrimoire() {
    return getMinigame("Wizard tower");
  }

  // Is a cookie-production boost currently active (Frenzy, Elder frenzy, a
  // building special, Dragon Harvest, Sugar frenzy, etc.)? Any buff with
  // multCpS > 1 counts.
  function cpsBoostActive() {
    try {
      for (const name in Game.buffs) {
        const b = Game.buffs[name];
        if (b && b.time > 0 && typeof b.multCpS === "number" && b.multCpS > 1) {
          return true;
        }
      }
    } catch (e) {}
    return false;
  }

  function goldenCookieOnScreen() {
    try {
      return (Game.shimmerTypes && Game.shimmerTypes["golden"].n) > 0;
    } catch (e) {
      return false;
    }
  }

  function tickGrimoire() {
    if (!settings.grimoire) return;
    const M = getGrimoire();
    if (!M || typeof M.castSpell !== "function" || !M.spells) return;
    const spell = M.spells["hand of fate"];
    if (!spell) return;

    // Mana must be full (and enough for the spell).
    if (typeof M.magic !== "number" || typeof M.magicM !== "number") return;
    if (M.magic < M.magicM) return;
    let cost = 0;
    try {
      cost = M.getSpellCost(spell);
    } catch (e) {}
    if (M.magic < cost) return;

    // Don't stack the backfire risk: skip if a golden cookie is already up.
    if (goldenCookieOnScreen()) return;

    // Only chase the combo when a boost is already running (unless disabled).
    if (settings.grimoireRequireBuff && !cpsBoostActive()) return;

    if (window.__ccGrimoireDebug) {
      console.log("[CC Auto grimoire] casting Force the Hand of Fate (magic " +
        Math.round(M.magic) + "/" + Math.round(M.magicM) + ")");
    }
    guard(() => M.castSpell(spell));
    // The summoned golden cookie is handled by the golden-cookie popper (if
    // enabled); nothing else to do here.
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

  function seasonLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickSeason();
  }

  function minigameLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickOpenMinigames();
    tickPantheon();
  }

  function godzamokLoop() {
    // If an ascension happens mid-combo, the buildings we "sold" are gone
    // (Reset wipes them), so drop any pending rebuy state rather than trying to
    // rebuy nonexistent buildings afterward.
    try {
      if (Game.OnAscend || Game.AscendTimer > 0) {
        gzSold = null;
        gzState = "idle";
      }
    } catch (e) {}
    if (!gameReady()) return;
    // Run even when master is off only to finish a pending rebuy; otherwise gate
    // on master so it doesn't act while automation is disabled.
    if (!settings.masterEnabled && gzState !== "sold") return;
    tickGodzamok();
  }

  function grimoireLoop() {
    if (!settings.masterEnabled || !gameReady()) return;
    tickGrimoire();
  }

  // Fast execute loop (~10x/s): buys the already-chosen target the instant it's
  // affordable. If we just spent the target (lastTarget === null), re-rank to
  // line up the next one — but THROTTLED so rapid buys can't trigger a flood of
  // full re-ranks (that froze the page before). At most one re-rank per
  // OPT_RERANK_MIN_MS, independent of how fast we're buying.
  let lastRerankAt = 0;
  const OPT_RERANK_MIN_MS = 200;
  function buyLoop() {
    if (!settings.masterEnabled || !settings.optimizer || !gameReady()) return;
    if (settings.optimizerAction !== "buy") return;
    // Grab any affordable freebie (non-CpS) upgrades first — they're near-always
    // worth it and cheap, independent of the ranked building/upgrade target.
    buyFreebieUpgrades();
    if (lastTarget) {
      buyTargetIfAffordable();
      return;
    }
    // No target queued (just bought, or nothing chosen yet): re-rank, throttled.
    const now = Date.now();
    if (now - lastRerankAt < OPT_RERANK_MIN_MS) return;
    lastRerankAt = now;
    guard(tickOptimizer);
    updateOverlay();
  }

  function optimizerLoop() {
    if (!settings.masterEnabled || !gameReady()) {
      updateOverlay(); // still tear the overlay down if we're disabled
      return;
    }
    tickOptimizer();
    updateOverlay();
    // Push a status snapshot to the popup: live true cookies/sec, the current
    // best-buy pick, and ascension advice.
    const reco = lastReco
      ? {
          kind: lastReco.kind,
          name: lastReco.name,
          price: Math.round(lastReco.price),
          payback: lastReco.payback === Infinity ? null : Math.round(lastReco.payback),
        }
      : null;
    if (window.__ccOptDebug) {
      console.log("[CC Auto opt]", reco ? reco.name + " payback " + reco.payback : "no reco");
    }
    const rates = computeTrueRate();
    window.postMessage(
      {
        source: "cc-auto-page",
        type: "CC_AUTO_STATUS",
        status: {
          reco,
          ascension: ascensionAdvice(),
          trueRate: rates.total,
          clickRate: rates.click,
        },
      },
      "*"
    );
  }

  // "True" cookies per second: passive CpS (Game.cookiesPs already includes
  // buildings AND active buffs like frenzies) plus what the auto-clicker is
  // currently adding. Each click earns Game.computedMouseCps cookies, and we
  // click up to clicksPerSecond times a second, so clicks add
  // computedMouseCps * CPS. If auto-click is off we count 0 from clicks (we
  // can't know your manual click rate).
  function computeTrueRate() {
    let passive = 0;
    let click = 0;
    try {
      passive = Game.cookiesPs || 0;
      if (settings.autoClick) {
        const cps = clamp(settings.clicksPerSecond, 1, 50);
        const perClick =
          typeof Game.computedMouseCps === "number" ? Game.computedMouseCps : 0;
        click = perClick * cps;
      }
    } catch (e) {}
    return { total: passive + click, click: click, passive: passive };
  }

  // Build the in-game tab/panel once the page body exists. Runs regardless of
  // the master toggle so you can turn automation on from the panel itself.
  function uiLoop() {
    if (document.body) initPanel();
  }

  setInterval(fastLoop, 1000 / 60); // ~60 Hz; tickClick catches up to 50 CPS
  setInterval(slowLoop, 1000); // lumps + housekeeping
  setInterval(stockLoop, 3 * 1000); // check the market every few seconds
  setInterval(gardenLoop, 5 * 1000); // garden cycles slowly
  setInterval(seasonLoop, 10 * 1000); // seasons change infrequently (24h each)
  setInterval(minigameLoop, 5 * 1000); // open minigames + keep pantheon slotted
  setInterval(optimizerLoop, 1000); // re-rank (expensive) once a second
  setInterval(buyLoop, 100); // buy the chosen target the instant it's affordable
  setInterval(godzamokLoop, 500); // react quickly to click-frenzy windows
  setInterval(grimoireLoop, 1000); // cast FtHoF when conditions line up
  setInterval(uiLoop, 1000); // ensure the in-game panel exists
  uiLoop(); // try immediately too

  // ------------------------------------------------------------- messaging
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "cc-auto-content") return;
    if (data.type === "CC_AUTO_SETTINGS" && data.settings) {
      settings = { ...DEFAULTS, ...data.settings };
      applyDebugFlags();
      refreshPanelControls(); // keep the in-game panel in sync
    }
  });

  // Persist a setting changed from the in-game panel: send it to the content
  // script, which writes storage.local and echoes the full settings back.
  // Update our local copy immediately so the UI feels instant.
  function setSetting(key, value) {
    if (!(key in DEFAULTS)) return;
    settings[key] = value;
    if (key === "debugLog") applyDebugFlags();
    window.postMessage(
      { source: "cc-auto-page", type: "CC_AUTO_SET", key: key, value: value },
      "*"
    );
  }

  // Mirror the single debugLog setting onto the per-feature window flags, so the
  // in-game toggle and the console flags stay consistent. You can still set an
  // individual flag (e.g. window.__ccGardenDebug = true) by hand.
  function applyDebugFlags() {
    const on = !!settings.debugLog;
    window.__ccOptDebug = on;
    window.__ccGardenDebug = on;
    window.__ccGodzamokDebug = on;
    window.__ccGrimoireDebug = on;
    window.__ccStockDebug = on;
    if (on) console.log("[CC Auto] debug logging ON");
  }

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
