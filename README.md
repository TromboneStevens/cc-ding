# CC Auto

A Firefox extension that automates most of
[Cookie Clicker](https://orteil.dashnet.org/cookieclicker/). It auto-clicks the
big cookie, pops golden and red cookies, trades the Stock Market minigame, and
tends the Garden minigame — all configurable from a toolbar popup.

> This is a cheat-style helper for a single-player idle game. Use it on your own
> save.

## Features

Everything is gated behind a master **Automation ON** switch, and each feature
has its own toggle so you can mix and match.

- **Auto-click the big cookie** — adjustable 1–30 clicks/second.
- **Golden cookies** — pops golden cookies (and reindeer) automatically, with a
  configurable delay so you can still catch combos manually if you want.
- **Red (wrath) cookies** — optional; off by default because wrath cookies can
  have negative effects.
- **Sugar lumps** — harvests a lump once it's ripe; waits on the special golden
  lump until just before it would rot.
- **Stock Market (Bank minigame)** — buys stocks priced below a threshold and
  sells them above one, with both thresholds expressed as a percentage of the
  market ceiling (which scales with your Bank level).
- **Garden (Farm minigame)** — three modes:
  - *Golden clover* — keeps the plot full of golden clover on clay soil to raise
    golden-cookie frequency.
  - *Bakeberry* — fast-cycles bakeberries on fertilizer soil for the harvest
    cookie boost.
  - *Harvest matured only* — leaves the plot alone except to harvest matured,
    already-unlocked crops (useful while hunting mutations manually).

## How it works

Cookie Clicker exposes a global `Game` object that holds the entire game state
and the minigames. An extension content script can't touch that object directly
because it runs in an isolated world, so the extension has two halves:

- `content.js` runs in the isolated content-script world. It loads settings from
  `browser.storage.local`, injects `page.js` into the page, and relays setting
  changes.
- `page.js` runs in the page's **main world**, where `Game` is reachable. It
  drives the automation on a few timers and reads settings pushed from
  `content.js` via `window.postMessage`.

The automation calls the game's own API rather than simulating DOM events:

- `Game.ClickCookie()` for the big cookie.
- `Game.shimmers[i].pop()` for golden/red cookies (checking `type` and `wrath`).
- `Game.clickLump()` for sugar lumps.
- `Game.Objects['Bank'].minigame` — `buyGood` / `sellGood` / `getGoodMaxStock`.
- `Game.Objects['Farm'].minigame` — `plot`, `plantsById`, `useTool` (plant),
  `harvest`, and the `#gardenSoil-<id>` buttons for soil (falls back to
  `clickTile` / `seedSelected` on older game versions).

Every call into game internals is wrapped so that an unloaded minigame or a
mid-ascension state is skipped rather than throwing.

## Files

- `manifest.json` — Manifest V3 extension definition (Firefox / Gecko).
- `content.js` — isolated-world bridge: settings + injection + messaging.
- `page.js` — main-world automation that drives the `Game` object.
- `popup.html` / `popup.js` — toolbar control panel for all the toggles.
- `icons/` — toolbar icons (a golden cookie).

## Settings

Click the extension's toolbar icon. Flip **Automation ON**, then enable the
features you want. Sliders and toggles apply live via `browser.storage.local`;
you don't need to reload the game page after changing a setting.

## Install (temporary, for testing)

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select the `manifest.json` file in this folder.
4. Open https://orteil.dashnet.org/cookieclicker/, wait for the game to load,
   then open the extension popup and turn automation on.

Temporary add-ons are removed when Firefox restarts. To keep it permanently you
need to package and sign it through [addons.mozilla.org](https://addons.mozilla.org/).

## Notes & caveats

- **Clicks per second**: the fast loop runs at ~30 Hz, so the slider maxes at 30
  CPS. That's plenty for clicking during buffs; the game itself doesn't reward
  absurd click rates, and higher rates mostly just burn CPU.
- **Golden-cookie combos** are the big earner in Cookie Clicker. Auto-popping
  takes the skill out of combos; set a pop delay or leave golden cookies off if
  you'd rather chain them yourself.
- The stock and garden features only do anything once those minigames are
  unlocked (Bank level 1 and Farm level 1 via sugar lumps). The garden's clover
  and bakeberry modes also need those seeds already unlocked.
- Garden automation is deliberately simple (keep-full / harvest-matured). It
  does not attempt the full seed-unlock crossbreeding layouts.
