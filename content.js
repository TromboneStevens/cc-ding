// CC Auto - content script (isolated world).
//
// MV3 content scripts run in an isolated world and cannot touch the page's
// `Game` object. So this script injects page.js into the page's MAIN world
// (via a <script src> tag), and the two halves talk over window.postMessage:
//
//   content.js  --(CC_AUTO_SETTINGS)-->  page.js     (push settings/config)
//   page.js     --(CC_AUTO_READY)------>  content.js (page asks for settings)
//
// Settings live in browser.storage.local so the popup, content script, and
// page script all stay in sync.
(() => {
  "use strict";

  const DEFAULTS = {
    masterEnabled: false,

    autoClick: false,
    clicksPerSecond: 50, // default to the game's hard cap (set-and-forget)

    autoGolden: true,
    autoWrath: true, // pop red (wrath) cookies too by default
    goldenDelayMs: 0, // pop instantly by default

    autoLump: true,

    autoStock: false,
    stockBuyBelow: 15, // buy when a stock's value is at/under this % of ceiling
    stockSellAbove: 85, // sell when at/over this % of ceiling
    stockAutoBroker: false, // auto-hire Stockbrokers (cuts stock-buy overhead)
    stockBrokerTarget: 162, // target broker count: 59 ≈ <1% overhead, 162 = shown 0%

    autoSeason: true, // autonomous season grinder (needs the Season switcher)
    seasonMaxSwitches: 30, // per-ascension safety cap on season switches
    autoOpenMinigames: true, // open each minigame once its building hits level 1
    autoPantheon: true, // auto-slot the best active Pantheon build, then leave it

    autoGarden: false,
    gardenMode: "unlock", // "goldenclover" | "bakeberry" | "unlock"
    gardenSoil: "auto", // "auto" | "fertilizer" | "clay" | "woodchips" | "dirt"

    optimizer: false,
    optimizerAction: "buy", // "recommend" | "buy" (default: auto-buy)
    optimizerLookahead: true,
    optimizerReservePct: 0,
    optimizerBuyUpgrades: true,
    optimizerOverlay: true,
    optimizerBuyFreebies: true,
    optimizerPatience: 2,
    gardenPriority: "balanced", // "gardenFirst" | "buildingsFirst" | "balanced"
    gardenPriorityThreshold: 60, // seconds of CpS (balanced-mode cutoff)
    godzamok: false,
    godzamokSellPct: 90,
    godzamokKeepTop: 0,
    godzamokProtectWrinklers: false,
    grimoire: false,
    grimoireRequireBuff: true,
    optimizerAchievements: true,
    debugLog: false,
  };

  let settings = { ...DEFAULTS };

  // --- Inject the page-world script ---------------------------------------
  function inject() {
    const s = document.createElement("script");
    s.src = browser.runtime.getURL("page.js");
    s.onload = function () {
      // Keep the DOM clean once the script has executed.
      this.remove();
    };
    (document.head || document.documentElement).appendChild(s);
  }

  // --- Messaging ----------------------------------------------------------
  function pushSettings() {
    window.postMessage(
      { source: "cc-auto-content", type: "CC_AUTO_SETTINGS", settings },
      "*"
    );
  }

  // Relay the optimizer's status into storage so the popup can show it. Throttle
  // writes to once per second to avoid hammering storage.
  let lastStatusWrite = 0;
  function relayStatus(status) {
    const now = Date.now();
    if (now - lastStatusWrite < 1000) return;
    lastStatusWrite = now;
    browser.storage.local.set({ _optimizerStatus: status }).catch(() => {});
  }

  // page.js announces it's alive and ready for config, and pushes status.
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "cc-auto-page") return;
    if (data.type === "CC_AUTO_READY") {
      pushSettings();
    } else if (data.type === "CC_AUTO_STATUS") {
      relayStatus(data.status);
    } else if (data.type === "CC_AUTO_SET" && data.key in DEFAULTS) {
      // The in-page settings panel changed a setting; persist it. storage's
      // onChanged below then pushes the updated settings back to the page.
      settings[data.key] = data.value;
      browser.storage.local.set({ [data.key]: data.value }).catch(() => {});
    }
  });

  // --- Settings load + live updates ---------------------------------------
  browser.storage.local
    .get(DEFAULTS)
    .then((stored) => {
      settings = { ...DEFAULTS, ...stored };
    })
    .catch(() => {})
    .finally(() => {
      inject();
      // Also push once shortly after injection in case READY was missed.
      setTimeout(pushSettings, 500);
    });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let changed = false;
    for (const key of Object.keys(changes)) {
      if (key in settings) {
        settings[key] = changes[key].newValue;
        changed = true;
      }
    }
    if (changed) pushSettings();
  });
})();
