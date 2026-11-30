// Standalone test of the Pantheon auto-slotter (mirrors tickPantheon in
// page.js). Verifies it reaches the target layout, uses one swap per change,
// does nothing when already correct, and stops when out of swaps — so it can't
// thrash the game's scarce worship swaps.
"use strict";

const PANTHEON_TARGET = [
  { key: "ruin", slot: 0 },   // Godzamok -> diamond
  { key: "mother", slot: 1 }, // Mokalsium -> ruby
  { key: "labor", slot: 2 },  // Muridal -> jade
];

// One tick of the slotter. Returns the action taken (for assertions).
function tickPantheon(P, settings) {
  if (!settings.autoPantheon) return "disabled";
  if (!P || !P.gods || !Array.isArray(P.slot) || typeof P.slotGod !== "function") return "no-api";
  for (const t of PANTHEON_TARGET) if (!P.gods[t.key]) return "god-missing";

  const correct = PANTHEON_TARGET.every((t) => P.slot[t.slot] === P.gods[t.key].id);
  if (correct) return "optimal";

  const swapsLeft = typeof P.swaps === "number" ? P.swaps : 0;
  if (swapsLeft <= 0) return "no-swaps";

  for (const t of PANTHEON_TARGET) {
    const god = P.gods[t.key];
    if (P.slot[t.slot] === god.id) continue;
    P.slotGod(god, t.slot);
    if (typeof P.useSwap === "function") P.useSwap(1);
    return "slotted:" + t.key;
  }
  return "noop";
}

// Mock Pantheon faithful to minigamePantheon.js: slotGod moves the occupant,
// updates god.slot and P.slot; useSwap decrements P.swaps.
function makePantheon(initialSlots, swaps = 3) {
  // Gods with ids matching the game's ordering is irrelevant; just give unique ids.
  const gods = {
    asceticism: { id: 0, slot: -1 }, decadence: { id: 1, slot: -1 },
    ruin: { id: 2, slot: -1 }, ages: { id: 3, slot: -1 },
    seasons: { id: 4, slot: -1 }, creation: { id: 5, slot: -1 },
    labor: { id: 6, slot: -1 }, industry: { id: 7, slot: -1 },
    mother: { id: 8, slot: -1 }, scorn: { id: 9, slot: -1 }, order: { id: 10, slot: -1 },
  };
  const byId = {};
  for (const k in gods) byId[gods[k].id] = gods[k];
  const P = {
    gods, swaps,
    slot: [-1, -1, -1],
    slotGod(god, slot) {
      if (slot === god.slot) return false;
      if (slot !== -1 && P.slot[slot] !== -1) {
        byId[P.slot[slot]].slot = god.slot;        // occupant takes god's old slot
        if (god.slot !== -1) P.slot[god.slot] = P.slot[slot];
      } else if (god.slot !== -1) {
        P.slot[god.slot] = -1;
      }
      if (slot !== -1) P.slot[slot] = god.id;
      god.slot = slot;
      return true;
    },
    useSwap(n) { P.swaps = Math.max(0, P.swaps - n); },
  };
  // Apply initial slotting (key -> slotIndex), without consuming swaps.
  for (const [key, slot] of Object.entries(initialSlots)) {
    const g = gods[key];
    g.slot = slot;
    P.slot[slot] = g.id;
  }
  return P;
}

// Run the slotter repeatedly (as the 5s loop would) until stable or capped.
function runToStable(P, settings, maxTicks = 20) {
  const actions = [];
  for (let i = 0; i < maxTicks; i++) {
    const a = tickPantheon(P, settings);
    actions.push(a);
    if (a === "optimal" || a === "no-swaps" || a === "disabled" || a === "no-api" || a === "god-missing") break;
  }
  return actions;
}

let pass = 0, fail = 0;
const check = (n, c) => { if (c) pass++; else { fail++; console.log("  FAIL:", n); } };
const on = { autoPantheon: true };

// Helper: is the final layout the target?
function isTarget(P) {
  return PANTHEON_TARGET.every((t) => P.slot[t.slot] === P.gods[t.key].id);
}

// 1) Empty pantheon -> fills all three correctly, 3 swaps used.
{
  const P = makePantheon({}, 3);
  const acts = runToStable(P, on);
  check("empty -> reaches target", isTarget(P));
  check("empty -> ends optimal", acts[acts.length - 1] === "optimal");
  check("empty -> used 3 swaps", P.swaps === 0);
}

// 2) Your current layout (Muridal ruby, Mokalsium jade, Godzamok diamond):
//    only the ruby/jade swap is wrong -> fixes with minimal swaps.
{
  const P = makePantheon({ ruin: 0, labor: 1, mother: 2 }, 3);
  const acts = runToStable(P, on);
  check("misordered -> reaches target", isTarget(P));
  check("misordered -> Godzamok stays diamond", P.slot[0] === P.gods.ruin.id);
  check("misordered -> Mokalsium now ruby", P.slot[1] === P.gods.mother.id);
  check("misordered -> Muridal now jade", P.slot[2] === P.gods.labor.id);
}

// 3) Already optimal -> no swaps spent, ever.
{
  const P = makePantheon({ ruin: 0, mother: 1, labor: 2 }, 3);
  const acts = runToStable(P, on);
  check("optimal -> no action", acts.length === 1 && acts[0] === "optimal");
  check("optimal -> swaps untouched", P.swaps === 3);
}

// 4) Out of swaps -> does not thrash; waits.
{
  const P = makePantheon({ ruin: 1, mother: 0, labor: 2 }, 0); // wrong, 0 swaps
  const acts = runToStable(P, on);
  check("no swaps -> stops", acts[acts.length - 1] === "no-swaps");
  check("no swaps -> layout unchanged", P.slot[0] === P.gods.mother.id);
}

// 5) Two gods simply SWAPPED (Godzamok<->Mokalsium): one slotGod displaces the
//    occupant into the other's slot, fixing BOTH in a single swap. Verifies the
//    slotter uses the game's swap-efficient behavior (not two swaps).
{
  const P = makePantheon({ ruin: 1, mother: 0, labor: 2 }, 1);
  const a1 = tickPantheon(P, on);
  check("swapped pair -> one slot action", a1.startsWith("slotted:"));
  check("swapped pair -> only one swap used", P.swaps === 0);
  check("swapped pair -> now at target", isTarget(P));
  const a2 = tickPantheon(P, on);
  check("swapped pair -> then optimal (no more swaps spent)", a2 === "optimal");
}

// 5b) Three gods needing independent placement with only 1 swap -> does one,
//     then genuinely runs out and waits.
{
  // diamond has a non-target god (decadence); ruby/jade empty. Needs real swaps.
  const P = makePantheon({ decadence: 0 }, 1);
  const a1 = tickPantheon(P, on);
  check("1 swap/3 needed -> one action", a1.startsWith("slotted:"));
  check("1 swap/3 needed -> swaps now 0", P.swaps === 0);
  const a2 = tickPantheon(P, on);
  check("1 swap/3 needed -> then waits", a2 === "no-swaps");
  check("1 swap/3 needed -> not yet optimal", !isTarget(P));
}

// 6) Disabled -> never touches anything.
{
  const P = makePantheon({}, 3);
  const a = tickPantheon(P, { autoPantheon: false });
  check("disabled -> no action", a === "disabled" && P.swaps === 3);
}

console.log(`\npantheon-logic-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
