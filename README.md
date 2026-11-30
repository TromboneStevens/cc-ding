# CC Auto

A Firefox extension that automates most of
[Cookie Clicker](https://orteil.dashnet.org/cookieclicker/). It auto-clicks the
big cookie, pops golden and red cookies, trades the Stock Market minigame, and
tends the Garden minigame — all configurable from a toolbar popup.

> This is a cheat-style helper for a single-player idle game. Use it on your own
> save.

## Quick start (set and forget)

Open the **🍪 CC Auto** tab (left edge of the game) or the toolbar popup and
click **Enable all bots**. That flips on the master switch and every bot at
once, each with sensible defaults (auto-click at the 50/s cap, golden + wrath
cookies popped instantly, auto-buy on, garden set to unlock all seeds, Godzamok
selling 90%, stock + brokers + season grinder on). Nothing else needs touching —
every individual knob is tucked under the collapsed **Advanced** section if you
ever want it.

## Features

Everything is gated behind a master **Automation ON** switch, and each feature
has its own toggle so you can mix and match. Most people just press **Enable all
bots** and leave it.

- **Auto-click the big cookie** — adjustable 1–30 clicks/second.
- **Golden cookies** — pops golden cookies (and reindeer) automatically, with a
  configurable delay so you can still catch combos manually if you want.
- **Red (wrath) cookies** — optional; off by default because wrath cookies can
  have negative effects.
- **Sugar lumps** — harvests a lump once it's ripe; waits on the special golden
  lump until just before it would rot.
- **Stock Market (Bank minigame)** — buys stocks priced below a threshold and
  sells them above one, with both thresholds expressed as a percentage of the
  market ceiling (which scales with your Bank level). It can also **auto-hire
  Stockbrokers**, which cut the overhead paid on every stock *buy* (overhead =
  `20% × 0.95^brokers`, with diminishing returns). You pick a target broker
  count; the game's well-known break points are **59** (overhead drops under
  1%) and **162** (the game then displays 0.00% overhead), so those are offered
  as presets. The bot hires one broker per tick up to your target, but never
  past the game's own cap (`ceil(highest grandmas this run / 10 + grandma
  level)`) and never below the optimizer's cookie reserve, so hiring can't
  starve building purchases. Off by default.
- **Seasons (autonomous grinder)** — needs the **Season switcher** heavenly
  upgrade (bought during ascension); it's a no-op without it. Each season
  (Christmas, Halloween, Valentine's, Easter) drops *permanent* upgrades that
  raise CpS forever; Business Day has no drops so it's skipped. The grinder
  follows the wiki's season-grinding guide fully hands-off:
  - It measures how many of each season's drops you still need (from the game's
    own drop pools and counters).
  - It **stays** in a season while that season still has uncollected drops —
    switching mid-grind is wasteful because *every* switch permanently raises
    the price of all future switches by 50% (cost is `unbuffed CpS × 60 ×
    1.5^switches`).
  - It only **switches** when the current season is exhausted, picking the
    season with the most remaining drops, and only if the biscuit is affordable
    within your cookie reserve.
  - It **stops** once every season's drops are collected. Drops reset on
    ascension, so it re-engages automatically next run.
  - A *Max season switches* safeguard caps switches per ascension so the
    exponential switch cost can never run away. On by default.
- **Auto-open minigames** — once a building reaches level 1 (its minigame
  unlocks via a sugar lump), this makes sure the minigame is loaded and its
  panel opened, so the stock / garden / grimoire / Pantheon bots can act right
  away — especially after an ascension, when buildings rebuild and minigames
  reload. (The minigame *logic* actually runs whenever it's loaded, panel open
  or not; this just guarantees it's loaded and also opens the panel.) On by
  default.
- **Auto-slot Pantheon** — slots the best **active/clicking** build and then
  leaves it alone: **Godzamok** in the diamond slot (its combo click bonus
  scales hardest there), **Mokalsium** in ruby (its milk/CpS boost has the
  biggest slot-to-slot gap), **Muridal** in jade. It only ever moves a god
  that's in the wrong slot, uses the fewest swaps, requires a worship swap to be
  available, and **stops once the layout matches** — so it can't burn the game's
  scarce swaps (you only get 3, refilling over hours) or fight a manual change.
  On by default.
- **Garden (Farm minigame)** — three modes:
  - *Unlock all seeds* — a self-driving crossbreeder. It reads which seeds you
    currently have unlocked and your plot size, picks the next plant whose
    parents are all unlocked, lays those parents out in a checkerboard (leaving
    gaps for mutations to land), harvests mature mutations to bank the unlock,
    and keeps the board clean. Parent plants are left growing (they drive the
    mutations) but are harvested-and-replanted just before they would wither, so
    they never die of old age and break the layout. It works through the whole
    dependency tree on clay soil until the seed log is 100%. Mutations are
    random, so this can take
    a long time; just leave it running.
  - *Golden clover* — keeps the plot full of golden clover on clay soil to raise
    golden-cookie frequency.
  - *Bakeberry* — fast-cycles bakeberries on fertilizer soil for the harvest
    cookie boost.
  - *Harvest matured only* — leaves the plot alone except to harvest matured,
    already-unlocked crops (useful while hunting mutations manually).
  - *Soil* — a separate setting. *Auto* picks per mode and re-asserts the
    choice every garden tick so it can't get stuck on the wrong soil: for the
    unlock crossbreeder it uses **Wood chips** once you own 300 Farms (3× the
    spread/mutation rate and 3× faster ticks — the fastest way to breed new
    seeds), falling back to **Clay** (most mutations among the earlier soils)
    before then; fertilizer for weed-spawn recipes. Or force *Fertilizer*
    (fastest growth), *Clay*, *Wood chips*, or *Dirt* yourself.
- **Godzamok combo** — for the Godzamok ("ruin") Pantheon deity. When a **Click
  frenzy** or **Dragonflight** buff is active, it sells buildings to stack the
  Devastation clicking bonus (each building sold adds flat click power, so more
  sold = bigger bonus, up to a point), then buys them back when the combo ends.
  Configure the sell % per building and how many of your most expensive building
  *types* to spare. Several safeguards keep it from wrecking your run:
  - **Requires auto-click** — it won't sell anything unless the clicker is on
    (selling your economy with no clicking is pure loss). Enforced in both the
    popup and the page script, so it can't fire by accident.
  - **Keeps your economy** — never sells more than 90%, always leaves at least
    20% of your buildings and one of each type. Click power scales with how many
    buildings you own, so this stops clicks from collapsing to nothing.
  - **Self-checks** — after selling it recomputes your actual click value
    (including the Devastation bonus); if the sell didn't raise it, it undoes
    the sale immediately.
  - **Wrinkler-safe** — selling your last grandma ends the Grandmapocalypse,
    which destroys every wrinkler. So while the Grandmapocalypse is active the
    combo never sells grandmas, keeping the wrath (and your banked wrinklers)
    intact while still selling everything else for the Devastation bonus. An
    optional *Pause while wrinklers banked* toggle (off by default) halts the
    combo entirely instead, if you prefer.
- **Grimoire combo** — for the Grimoire minigame (unlocked by a level-1 Wizard
  tower). It casts **Force the Hand of Fate** — which summons a random golden
  cookie — but only when your mana is full *and* a CpS boost (Frenzy, etc.) is
  already active, so the summoned cookie chains into a combo. It also waits
  until no golden cookie is already on screen (each one raises the spell's
  backfire chance). Pair it with *Pop golden cookies* so the summoned cookie
  gets clicked. The "only cast during a boost" requirement can be turned off in
  Advanced if you'd rather cast at every full-mana opportunity.
- **Optimizer (best buys)** — ranks every available building and upgrade by
  *payback time* (price ÷ the extra CpS it would grant) and surfaces the best
  value. It can either just **recommend** the best buy or **auto-buy** it.
  Options:
  - *Action* — "Just recommend" (shows the pick in the popup) or "Auto-buy the
    best".
  - *Look ahead* — governs what to do while the top (gold) pick is still out of
    reach. The auto-buyer never sits idle: it always buys the best affordable
    *positive-CpS* item in the meantime (idle cookies earn nothing, and a good
    cheap upgrade speeds you toward the big one too), while the gold ring keeps
    pointing at the ultimate best buy. With *Look ahead* on, the one thing it
    won't do is waste the bank on zero-CpS filler when nothing good is
    affordable — in that case it banks toward the gold pick instead.
  - *Include upgrades* — rank store upgrades alongside buildings.
  - *Buy non-CpS upgrades too* — also buys upgrades that don't show a direct CpS
    gain (so the payback ranker ignores them) but are near-always worth owning:
    clicking upgrades, golden-cookie upgrades, kittens, cookie flavours, grandma
    synergies, etc. It grabs them as soon as they're affordable. It deliberately
    skips consequential ones — research/tech (which includes the
    Grandmapocalypse path), season switches, and toggle switches — so those stay
    a manual choice.
  - *Value building achievements* — when scoring a building, if buying the next
    one would unlock an "own N of this building" achievement, the extra CpS that
    achievement grants (through the milk/Kitten multipliers) is folded into the
    purchase's payback. This nudges the optimizer toward purchases that bag an
    achievement — e.g. rounding a building up to the next threshold (50, 100,
    150, …). Only building-count achievements qualify, since those are the only
    ones a purchase can actually trigger; cookie-total, click, and event
    achievements happen passively as you play and aren't buy decisions.
  - *In-game highlight & panel* — outlines the recommended building or store
    upgrade with a glowing ring right on its button in the game, and shows a
    small panel (bottom-left) with the current pick, its payback time, and the
    ascension tip. On by default. The highlight updates **instantly when you buy
    something**, so in recommend mode you can just keep clicking the highlighted
    item and follow the guide without waiting for a refresh.
    - **Gold ring** = the overall best-value buy (what it's saving up for).
    - **Blue ring** = the best buy you can afford *right now*, shown only when
      the gold pick is still out of range — so while you save for the big one,
      the blue ring tells you the in-range alternative to grab in the meantime.
  - *Cookie reserve* — keep a % of your bank untouched, so golden "Lucky"
    payouts (which scale with your bank) aren't starved. Recommended if you also
    auto-pop golden cookies.
  - *Ascension advice* — shows how much prestige ascending now would grant. This
    is advice only; the optimizer never ascends for you (it would reset the run).
  - *Garden vs. buildings* — the auto-garden and the optimizer share one cookie
    bank, so this decides who gets priority when the garden needs cookies for a
    seed:
    - *Garden first* — the optimizer reserves the garden's next seed cost and
      waits, so the garden always plants first.
    - *Buildings first* — the optimizer ignores the garden; the garden spends
      whatever is left.
    - *Balanced* (default) — garden first, but only while its seed costs no more
      than a set number of seconds of your current CpS (the *Garden-first if seed
      ≤* slider). A seed that's too expensive won't block cheap, fast-payback
      buildings. This is a transparent time threshold, not a true profit
      comparison: seed *unlocks* have no clean cookies-per-second value, so the
      extension doesn't pretend to compute one.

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
- Optimizer: `building.getPrice()` / `upgrade.getPrice()` for cost, and
  `Game.CalculateGains()` to measure a purchase's **marginal** CpS by simulating
  it (bump the building's `amount` or an upgrade's `bought` flag, recalc, read
  the `Game.cookiesPs` delta, then restore). Buying uses `building.buy(1)` /
  `upgrade.buy()`. Prestige advice uses `Game.HowMuchPrestige(cookies)`.

Every call into game internals is wrapped so that an unloaded minigame or a
mid-ascension state is skipped rather than throwing. All automation also pauses
entirely during ascension — the ascend animation and the ascension/reincarnation
screen (`Game.OnAscend` / `Game.AscendTimer`) — matching the game's own paused
logic, so nothing acts on half-reset state. The in-game settings panel stays
usable the whole time; it just doesn't act until you've reincarnated.

### Why payback time, and what "optimal" means here

The optimizer does not brute-force every possible build order — that space is
astronomically large and intractable. Instead it uses payback time, the metric
that actually drives idle-game purchasing: at every moment it buys the option
that recoups its cost fastest in extra CpS. Measuring the marginal CpS with the
game's own `CalculateGains` makes this exact (it includes synergies and
upgrade multipliers a formula would miss), and the lookahead avoids the classic
greedy mistake of spending on a weak buy right before a much better one. In
practice this plays within a hair of optimal and far better than buying by hand,
but it's a best-value-now engine, not a proof of the globally optimal run.

## Files

- `manifest.json` — Manifest V3 extension definition (Firefox / Gecko).
- `content.js` — isolated-world bridge: settings + injection + messaging.
- `page.js` — main-world automation that drives the `Game` object.
- `popup.html` / `popup.js` — toolbar popup (a fallback copy of the controls;
  the main UI is the in-game left-edge tab built by `page.js`).
- `icons/` — toolbar icons (a golden cookie).

## Settings

There are two ways to reach the same settings (they share storage and stay in
sync):

- **In-game panel (main way)** — a **🍪 CC Auto** tab sits on the left edge of
  the game page. Click it to slide out a settings panel with **Automation ON**,
  one toggle per feature, and an **Advanced** section for the rest. The
  recommendation / live-stats panel sits at the bottom-left.
- **Toolbar popup** — the extension's toolbar icon opens the same controls, as a
  fallback.

Both apply live via `browser.storage.local`; no page reload needed, and changes
in one show up in the other. The panel shows your **true cookies/sec** — passive
CpS (including active frenzies) plus what your auto-clicking adds — and the
current best buy.

## Install (temporary, for testing)

1. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select the `manifest.json` file in this folder.
4. Open https://orteil.dashnet.org/cookieclicker/, wait for the game to load,
   then open the extension popup and turn automation on.

Temporary add-ons are removed when Firefox restarts. To keep it permanently you
need to package and sign it through [addons.mozilla.org](https://addons.mozilla.org/).

## Notes & caveats

- **Clicks per second**: the slider goes up to **50**, which is Cookie Clicker's
  own hard cap — its `ClickCookie` ignores clicks that arrive less than 20 ms
  (1000/50) apart. The clicker issues catch-up clicks each tick so it hits the
  set rate regardless of loop timing, and resets the game's click timer per
  click so every one counts. Going above 50 does nothing in-game, so 50 is the
  real maximum.
- **Golden-cookie combos** are the big earner in Cookie Clicker. Auto-popping
  takes the skill out of combos; set a pop delay or leave golden cookies off if
  you'd rather chain them yourself.
- The stock and garden features only do anything once those minigames are
  unlocked (Bank level 1 and Farm level 1 via sugar lumps). The garden's clover
  and bakeberry modes also need those seeds already unlocked.
- Garden automation is deliberately simple (keep-full / harvest-matured). It
  does not attempt the full seed-unlock crossbreeding layouts.
- **Optimizer cost & speed**: the expensive step — re-ranking every building and
  upgrade via a simulated recalc — runs about once a second (and right after
  each purchase), which is why it's not every frame. But *buying* is decoupled
  from ranking: a lightweight loop checks the already-chosen pick ~10x a second
  and buys it the instant you can afford it, and a purchase triggers an immediate
  re-rank. So in auto-buy mode purchases happen essentially as soon as the
  cookies are there, not a second later.
- Some upgrades don't express their effect through `CalculateGains` (toggles,
  season switchers, one-off cookie gifts); these show no CpS gain and rank low,
  so auto-buy won't prioritize them. Buy those yourself if you want them sooner.
