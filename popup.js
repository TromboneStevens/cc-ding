// CC Auto - popup. Reads/writes settings in browser.storage.local; the content
// script and page script react to storage changes live.

// Use whichever extension namespace exists (Firefox: browser, Chromium: chrome).
const ext = typeof browser !== "undefined" ? browser : chrome;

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

// Which control type each setting uses.
const CHECKBOXES = [
  "masterEnabled",
  "autoClick",
  "autoGolden",
  "autoWrath",
  "autoLump",
  "autoStock",
  "autoGarden",
];
const RANGES = [
  "clicksPerSecond",
  "goldenDelayMs",
  "stockBuyBelow",
  "stockSellAbove",
];
const SELECTS = ["gardenMode"];

const $ = (id) => document.getElementById(id);

function reflectRangeLabels() {
  $("clicksPerSecondVal").textContent = $("clicksPerSecond").value;
  $("goldenDelayMsVal").textContent = $("goldenDelayMs").value;
  $("stockBuyBelowVal").textContent = $("stockBuyBelow").value + "%";
  $("stockSellAboveVal").textContent = $("stockSellAbove").value + "%";
}

function reflectMasterState() {
  // Dim the feature panel when automation is off, so it's clear nothing runs.
  // The controls stay clickable so you can configure them first.
  $("features").classList.toggle("dimmed", !$("masterEnabled").checked);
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
}

function save(key, value) {
  ext.storage.local.set({ [key]: value });
}

function wire() {
  for (const id of CHECKBOXES) {
    $(id).addEventListener("change", () => {
      save(id, $(id).checked);
      if (id === "masterEnabled") reflectMasterState();
    });
  }
  for (const id of RANGES) {
    $(id).addEventListener("input", () => {
      save(id, Number($(id).value));
      reflectRangeLabels();
    });
  }
  for (const id of SELECTS) {
    $(id).addEventListener("change", () => save(id, $(id).value));
  }
}

// Attach listeners first so the controls always respond, even if loading the
// saved values happens to fail. Then populate the controls from storage.
wire();
load();
