// CC Auto - popup. Reads/writes settings in browser.storage.local; the content
// script and page script react to storage changes live.

// Use whichever extension namespace exists (Firefox: browser, Chromium: chrome).
const ext = typeof browser !== "undefined" ? browser : chrome;

const DEFAULTS = {
  masterEnabled: false,
  autoClick: false,
  clicksPerSecond: 50,
  autoGolden: true,
  autoWrath: true,
  goldenDelayMs: 0,
  autoLump: true,
  autoStock: false,
  stockBuyBelow: 15,
  stockSellAbove: 85,
  stockAutoBroker: false,
  stockBrokerTarget: 162,
  autoSeason: true,
  seasonMaxSwitches: 30,
  autoOpenMinigames: true,
  autoPantheon: true,
  autoGarden: false,
  gardenMode: "unlock",
  gardenSoil: "auto",
  optimizer: false,
  optimizerAction: "buy",
  optimizerLookahead: true,
  optimizerReservePct: 0,
  optimizerBuyUpgrades: true,
  optimizerOverlay: true,
  optimizerBuyFreebies: true,
  optimizerPatience: 2,
  gardenPriority: "balanced",
  gardenPriorityThreshold: 60,
  godzamok: false,
  godzamokSellPct: 90,
  godzamokKeepTop: 0,
  godzamokProtectWrinklers: false,
  grimoire: false,
  grimoireRequireBuff: true,
  optimizerAchievements: true,
  debugLog: false,
};

// Which control type each setting uses.
const CHECKBOXES = [
  "masterEnabled",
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
  "optimizerLookahead",
  "optimizerBuyUpgrades",
  "optimizerOverlay",
  "optimizerBuyFreebies",
  "godzamok",
  "godzamokProtectWrinklers",
  "grimoire",
  "grimoireRequireBuff",
  "optimizerAchievements",
  "debugLog",
];
const RANGES = [
  "clicksPerSecond",
  "goldenDelayMs",
  "stockBuyBelow",
  "stockSellAbove",
  "optimizerReservePct",
  "optimizerPatience",
  "gardenPriorityThreshold",
  "godzamokSellPct",
  "godzamokKeepTop",
  "seasonMaxSwitches",
];
const SELECTS = ["gardenMode", "optimizerAction", "gardenPriority", "gardenSoil", "stockBrokerTarget"];

// Bots the "Enable all bots" button flips on (plus the master switch). Keep in
// sync with the in-game panel's BOT_TOGGLES.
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

const $ = (id) => document.getElementById(id);

function reflectRangeLabels() {
  $("clicksPerSecondVal").textContent = $("clicksPerSecond").value;
  $("goldenDelayMsVal").textContent = $("goldenDelayMs").value;
  $("stockBuyBelowVal").textContent = $("stockBuyBelow").value + "%";
  $("stockSellAboveVal").textContent = $("stockSellAbove").value + "%";
  $("optimizerReservePctVal").textContent = $("optimizerReservePct").value + "%";
  const pat = Number($("optimizerPatience").value);
  $("optimizerPatienceVal").textContent = pat <= 1 ? "off" : pat + "x";
  $("gardenPriorityThresholdVal").textContent =
    $("gardenPriorityThreshold").value + "s";
  $("godzamokSellPctVal").textContent = $("godzamokSellPct").value + "%";
  $("godzamokKeepTopVal").textContent = $("godzamokKeepTop").value;
  $("seasonMaxSwitchesVal").textContent = $("seasonMaxSwitches").value;
  // The threshold slider only matters in "balanced" mode.
  const row = $("gardenPriorityThresholdRow");
  if (row) row.style.display = $("gardenPriority").value === "balanced" ? "" : "none";
}

// Format a large number compactly (cookies can be enormous).
function fmt(n) {
  if (n === null || n === undefined || !isFinite(n)) return "?";
  const units = ["", "K", "M", "B", "T", "Qa", "Qi", "Sx", "Sp", "Oc"];
  let u = 0;
  let v = Number(n);
  while (Math.abs(v) >= 1000 && u < units.length - 1) {
    v /= 1000;
    u++;
  }
  return (u === 0 ? Math.round(v) : v.toFixed(2)) + units[u];
}

function fmtTime(secs) {
  if (secs === null || secs === undefined) return "no CpS gain";
  if (secs < 60) return Math.round(secs) + "s";
  if (secs < 3600) return Math.round(secs / 60) + "m";
  if (secs < 86400) return (secs / 3600).toFixed(1) + "h";
  return (secs / 86400).toFixed(1) + "d";
}

// Render the live-stats box: true cookies/sec, the best-buy pick, and (compact)
// ascension advice.
function renderStatus(status) {
  const rateEl = $("statusRate");
  const recoEl = $("statusReco");
  if (!status) {
    rateEl.textContent = "Enable automation to see live stats.";
    recoEl.textContent = "";
    return;
  }

  // True cookies/sec = passive CpS (with buffs) + what your clicking adds.
  if (typeof status.trueRate === "number") {
    rateEl.innerHTML =
      '<span class="big">' + fmt(status.trueRate) + "</span> cookies/sec" +
      (status.clickRate
        ? ' <span class="note">(' + fmt(status.clickRate) + "/s from clicks)</span>"
        : "");
  } else {
    rateEl.textContent = "Live stats unavailable.";
  }

  let line = "";
  if (status.reco) {
    const r = status.reco;
    line =
      "Best buy: <b>" + r.name + "</b> — " + fmt(r.price) +
      " (pays back " + fmtTime(r.payback) + ")";
  }
  if (status.ascension && status.ascension.gain > 0) {
    line +=
      (line ? "<br>" : "") +
      "Ascend now: +" + fmt(status.ascension.gain) + " prestige";
  }
  recoEl.innerHTML = line;
}

function reflectMasterState() {
  // Dim the feature panel when automation is off, so it's clear nothing runs.
  // The controls stay clickable so you can configure them first.
  $("features").classList.toggle("dimmed", !$("masterEnabled").checked);
}

// Safeguard: Godzamok sells your buildings, which only pays off while clicking.
// Don't let it be enabled unless auto-click is on. If auto-click is off we
// force the toggle off, disable it, and explain why. (The page script enforces
// this too, so the combo can never fire without auto-click regardless.)
function reflectGodzamokGuard() {
  const gz = $("godzamok");
  const note = $("godzamokGuardNote");
  const allowed = $("autoClick").checked;
  gz.disabled = !allowed;
  if (!allowed && gz.checked) {
    gz.checked = false;
    save("godzamok", false);
  }
  if (note) note.style.display = allowed ? "none" : "";
}

async function load() {
  let stored = {};
  try {
    stored = await ext.storage.local.get(DEFAULTS);
  } catch (e) {
    console.error("[CC Auto] failed to load settings:", e);
  }
  const s = { ...DEFAULTS, ...stored };
  for (const id of CHECKBOXES) $(id).checked = Boolean(s[id]);
  for (const id of RANGES) $(id).value = Number(s[id]);
  for (const id of SELECTS) $(id).value = s[id];
  reflectRangeLabels();
  reflectMasterState();
  reflectGodzamokGuard();
}

function save(key, value) {
  ext.storage.local.set({ [key]: value });
}

function wire() {
  // One-click "Enable all bots": master on + every bot toggle on. Persists each
  // via storage and reflects the checkboxes immediately.
  const allBtn = $("enableAllBots");
  if (allBtn) {
    allBtn.addEventListener("click", () => {
      save("masterEnabled", true);
      $("masterEnabled").checked = true;
      for (const id of BOT_TOGGLES) {
        save(id, true);
        if ($(id)) $(id).checked = true;
      }
      reflectMasterState();
      reflectGodzamokGuard();
      const prev = allBtn.textContent;
      allBtn.textContent = "✓ All bots on";
      setTimeout(() => (allBtn.textContent = prev), 1500);
    });
  }

  for (const id of CHECKBOXES) {
    $(id).addEventListener("change", () => {
      save(id, $(id).checked);
      if (id === "masterEnabled") reflectMasterState();
      if (id === "autoClick" || id === "godzamok") reflectGodzamokGuard();
    });
  }
  for (const id of RANGES) {
    $(id).addEventListener("input", () => {
      save(id, Number($(id).value));
      reflectRangeLabels();
    });
  }
  for (const id of SELECTS) {
    $(id).addEventListener("change", () => {
      save(id, $(id).value);
      // gardenPriority controls whether the threshold slider is shown.
      if (id === "gardenPriority") reflectRangeLabels();
    });
  }
}

// Poll the optimizer status (the page writes it to storage ~once a second)
// while the popup is open, so the recommendation stays fresh.
async function refreshStatus() {
  try {
    const { _optimizerStatus } = await ext.storage.local.get("_optimizerStatus");
    renderStatus(_optimizerStatus || null);
  } catch (e) {
    renderStatus(null);
  }
}

// Attach listeners first so the controls always respond, even if loading the
// saved values happens to fail. Then populate the controls from storage.
wire();
load();
refreshStatus();
setInterval(refreshStatus, 1000);
