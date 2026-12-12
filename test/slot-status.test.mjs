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

test("status sort order is Open, then Filled, then Pre-BiS", () => {
  assert.equal(page.statusRank("open"), 0);
  assert.equal(page.statusRank("filled"), 1);
  assert.equal(page.statusRank("prebis"), 2);
  assert.ok(page.statusRank("open") < page.statusRank("filled"));
  assert.ok(page.statusRank("filled") < page.statusRank("prebis"));
});

test("synced gear shows equipped % of BiS beside Open, Filled, or Pre-BiS", () => {
  const view = page.summarize(guide, character, items, {});
  const sections = Object.fromEntries(view.sections.map((row) => [row.id, row]));
  const slots = Object.fromEntries(view.slots.map((row) => [row.id, row]));

  const actual = view.sections.map((row) => [row.id, row.label, row.bis]);
  const expected = [
      ["head", "Filled", "81% of BiS"],
      ["neck", "Open", "58% of BiS"],
      ["shoulders", "Filled", "70% of BiS"],
      ["back", "Filled", "80% of BiS"],
      ["chest", "Filled", "91% of BiS"],
      ["wrists", "Pre-BiS", "100% of BiS"],
      ["hands", "Pre-BiS", "100% of BiS"],
      ["waist", "Pre-BiS", "100% of BiS"],
      ["legs", "Filled", "63% of BiS"],
      ["feet", "Filled", "58% of BiS"],
      ["rings", "Filled", "R1 100% · R2 93% of BiS"],
      ["trinkets", "Pre-BiS", "T1 ≈36% · T2 ≈100% of BiS"],
      ["main-hand", "Filled", "87% of BiS"],
      ["off-hand", "Pre-BiS", "100% of BiS"],
      ["relic", "Open", "??% of BiS"]
    ];
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(actual[i][0], expected[i][0]);
    assert.equal(actual[i][1], expected[i][1], actual[i][0] + " label");
    assert.equal(actual[i][2], expected[i][2], actual[i][0] + " bis");
  }

  assert.equal(slots["ring-1"].status, "Pre-BiS");
  assert.equal(slots["ring-1"].bis, "100% of BiS");
  assert.equal(slots["ring-2"].status, "Filled");
  assert.equal(slots["ring-2"].bis, "93% of BiS");
  assert.equal(sections.rings.label, "Filled");
  assert.equal(slots["trinket-1"].status, "Pre-BiS");
  assert.equal(slots["trinket-1"].bis, "≈36% of BiS");
  assert.equal(slots["trinket-2"].status, "Pre-BiS");
  assert.equal(slots["trinket-2"].bis, "≈100% of BiS");
  assert.equal(slots["main-hand"].pct, 87);
  assert.equal(slots["main-hand"].bis, "87% of BiS");
  assert.ok(slots["main-hand"].pct >= guide.enchants.worth_cutoff);
  assert.equal(slots["off-hand"].status, "Pre-BiS");
  assert.equal(slots["off-hand"].standing, "score");
  assert.equal(slots["off-hand"].bis, "100% of BiS");
  assert.equal(slots["trinket-2"].estimate, true);
  assert.equal(byId(view.slots, "waist").standing, "score");
});

test("a checked pick is Pre-BiS while the percent stays on the equipped item", () => {
  const view = page.summarize(guide, character, items, { "living crown": true });
  const head = byId(view.slots, "head");
  assert.equal(head.status, "Pre-BiS");
  assert.equal(head.bis, "81% of BiS");
});

test("paired summaries use Pre-BiS only when both picks are obtained", () => {
  const onePick = structuredClone(character);
  onePick.equipped = [{ slot: "FINGER_1", item_id: 18395, name: "Emerald Flame Ring" }];
  const one = page.summarize(guide, onePick, items, {});
  assert.equal(byId(one.sections, "rings").label, "Pre-BiS 1/2");
  assert.equal(byId(one.sections, "rings").bis, "R1 100% · R2 — of BiS");
  assert.equal(byId(one.slots, "ring-1").status, "Pre-BiS");
  assert.equal(byId(one.slots, "ring-2").status, "Open");

  const both = page.summarize(guide, character, items, {
    "emerald flame ring": true,
    "band of mending": true
  });
  assert.equal(byId(both.sections, "rings").label, "Pre-BiS");
  assert.equal(byId(both.slots, "ring-1").status, "Pre-BiS");
  assert.equal(byId(both.slots, "ring-2").status, "Pre-BiS");
});

test("an empty slot has no percent, and a staff covers the off hand", () => {
  const bare = structuredClone(character);
  bare.equipped = [];
  const empty = page.summarize(guide, bare, items, {});
  assert.equal(byId(empty.slots, "head").status, "Open");
  assert.equal(byId(empty.slots, "head").bis, "");
  assert.equal(byId(empty.slots, "off-hand").bis, "");
  assert.equal(byId(empty.sections, "rings").bis, "");

  const staff = structuredClone(character);
  staff.equipped = [{ slot: "MAIN_HAND", item_id: 18311, name: "Quel'dorai Channeling Rod" }];
  const held = page.summarize(guide, staff, items, {});
  assert.equal(byId(held.slots, "main-hand").bis, "77% of BiS");
  assert.equal(byId(held.slots, "off-hand").status, "Open");
  assert.equal(byId(held.slots, "off-hand").bis, "Covered");
});
