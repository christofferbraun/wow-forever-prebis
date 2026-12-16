import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));
const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));
// Frozen at data/character.json from 38fa721^ so hourly gear syncs do not change these expectations.
const character = JSON.parse(readFileSync(resolve(ROOT, "test/fixtures/character.json"), "utf8"));

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context.PrebisSlots;
}

const page = loadPage();

function byId(rows, id) {
  return rows.find((row) => row.id === id);
}

function viewOf(equipped, owned) {
  const characterView = structuredClone(character);
  if (equipped) characterView.equipped = equipped;
  return page.summarize(guide, characterView, items, owned || {});
}

test("synced gear keeps Open, Filled, and Pre-BiS, and adds the list number and percent", () => {
  const view = page.summarize(guide, character, items, {});
  const slots = Object.fromEntries(view.slots.map((row) => [row.id, row]));

  assert.equal(slots.head.status, "Filled");
  assert.equal(slots.head.hold.pick, 3);
  assert.equal(slots.head.hold.item, "Bad Hat");
  assert.equal(slots.head.hold.pct, 75);
  assert.equal(slots.head.hold.offList, false);
  assert.equal(slots.head.hold.text, "#3 · 75% of pre-BiS");
  assert.equal(slots.head.pct, slots.head.hold.pct);

  assert.equal(slots.shoulders.status, "Filled");
  assert.equal(slots.shoulders.hold.pick, 7);
  assert.equal(slots.shoulders.hold.item, "Ironfeather Shoulders");
  assert.equal(slots.shoulders.hold.pct, 42);
  assert.equal(slots.shoulders.hold.estimate, true);
  assert.equal(slots.shoulders.hold.text, "#7 · ≈42% of pre-BiS");

  assert.equal(slots.wrists.status, "Pre-BiS");
  assert.equal(slots.wrists.hold, null);

  assert.equal(slots["ring-1"].status, "Filled");
  assert.equal(slots["ring-1"].hold.pick, 5);
  assert.equal(slots["ring-1"].hold.item, "Emerald Flame Ring");
  assert.equal(slots["ring-1"].hold.pct, 87);
  assert.equal(slots["ring-1"].hold.text, "#5 · 87% of pre-BiS");
  assert.equal(slots["ring-1"].pct, slots["ring-1"].hold.pct);

  assert.equal(slots["ring-2"].status, "Pre-BiS");
  assert.equal(slots["ring-2"].hold, null);

  assert.equal(slots.neck.status, "Open");
  assert.equal(slots.neck.hold.offList, true);
  assert.equal(slots.neck.hold.pick, null);
  assert.equal(slots.neck.hold.pct, 58);
  assert.equal(slots.neck.hold.text, "not on list · 58% of pre-BiS");

  assert.equal(slots["main-hand"].status, "Filled");
  assert.equal(slots["main-hand"].hold.offList, false);
  assert.equal(slots["main-hand"].hold.pick, 2);
  assert.equal(slots["main-hand"].hold.item, "Lorespinner");
  assert.equal(slots["main-hand"].hold.pct, 93);
  assert.equal(slots["main-hand"].hold.text, "#2 · 93% of pre-BiS");

  assert.equal(slots["off-hand"].status, "Pre-BiS");
  assert.equal(slots["off-hand"].hold, null);
  assert.equal(slots.waist.status, "Filled");
  assert.equal(slots.waist.hold.pick, 4);
  assert.equal(slots.waist.hold.item, "Feralheart Cord");
  assert.equal(slots.waist.hold.pct, 82);
  assert.equal(slots.waist.hold.text, "#4 · 82% of pre-BiS");
  assert.equal(slots.relic.status, "Open");
  assert.equal(slots.relic.hold, null);
});

test("the equipped Blue Dragon is the Trinket 2 pick and Serenity Field is numbered", () => {
  const view = page.summarize(guide, character, items, {});
  const first = byId(view.slots, "trinket-1");
  const second = byId(view.slots, "trinket-2");
  assert.equal(first.status, "Filled");
  assert.equal(first.hold.pick, 5);
  assert.equal(first.hold.item, "Serenity Field");
  assert.equal(first.hold.text, "#5 · ≈42% of pre-BiS");
  assert.equal(second.status, "Pre-BiS");
  assert.equal(second.hold, null);
});

test("an unpriced list piece still shows its number", () => {
  const view = viewOf([], { "ankh of life": true });
  const trinket = byId(view.slots, "trinket-1");
  assert.equal(trinket.status, "Filled");
  assert.equal(trinket.hold.pick, 9);
  assert.equal(trinket.hold.priced, false);
  assert.equal(trinket.hold.text, "#9 · ??% of pre-BiS");
  assert.equal(byId(view.slots, "trinket-2").status, "Open");
  assert.equal(byId(view.slots, "trinket-2").hold, null);
});

test("paired slots number the item on the slot the assignment gave it", () => {
  const only = viewOf([{ slot: "FINGER_2", item_id: 18395, name: "Emerald Flame Ring" }]);
  const ring1 = byId(only.slots, "ring-1");
  const ring2 = byId(only.slots, "ring-2");
  assert.equal(ring1.status, "Filled");
  assert.equal(ring1.hold.pick, 5);
  assert.equal(ring1.hold.item, "Emerald Flame Ring");
  assert.equal(ring1.hold.pct, 87);
  assert.equal(ring1.hold.text, "#5 · 87% of pre-BiS");
  assert.equal(ring2.status, "Open");
  assert.equal(ring2.hold, null);

  const both = viewOf([
    { slot: "FINGER_1", item_id: 22334, name: "Band of Mending" },
    { slot: "FINGER_2", item_id: 275740, name: "Ring of Nature's Cycles" }
  ]);
  assert.equal(byId(both.slots, "ring-1").status, "Pre-BiS");
  assert.equal(byId(both.slots, "ring-1").hold, null);
  assert.equal(byId(both.slots, "ring-2").status, "Pre-BiS");
  assert.equal(byId(both.slots, "ring-2").hold, null);
});

test("a checked pick is Pre-BiS and drops the number", () => {
  const view = page.summarize(guide, character, items, { "living crown": true });
  const head = byId(view.slots, "head");
  assert.equal(head.status, "Pre-BiS");
  assert.equal(head.hold, null);
  assert.equal(head.bis, "75% of BiS");
});

test("an empty character has no glance marks", () => {
  const view = viewOf([]);
  for (const slot of view.slots) {
    assert.equal(slot.status, "Open", slot.id);
    assert.equal(slot.hold, null, slot.id);
  }
});
