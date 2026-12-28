import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { bestEnchant, rowCopper } from "../scripts/refresh-enchant-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context.PrebisSlots;
}

const page = loadPage();
const views = Object.fromEntries(page.enchantViews(guide).map((view) => [view.slot_id, view]));
const byName = new Map(guide.enchants.materials.map((mat) => [mat.name, mat]));

function names(view) {
  return view.top.map((entry) => entry.enchant);
}

test("every scored slot ranks at most three enchants, none above 100% of its best", () => {
  for (const view of Object.values(views)) {
    assert.ok(view.top.length <= 3, view.slot_id);
    assert.ok(view.top.length <= view.all.length, view.slot_id);
    for (const entry of view.all) {
      assert.ok(entry.pct <= 100, view.slot_id + " " + entry.enchant);
      assert.ok(entry.score > 0, entry.enchant);
    }
    if (view.top.length) {
      assert.equal(view.top[0].pct, 100, view.slot_id);
      for (let i = 1; i < view.top.length; i += 1) {
        assert.ok(view.top[i - 1].score >= view.top[i].score, view.slot_id);
        assert.ok(view.top[i].pct <= view.top[i - 1].pct, view.slot_id);
      }
    }
  }
});

test("chest BiS is Greater Stats, ahead of Major Intellect and Stats", () => {
  const chest = views.chest;
  assert.deepEqual(names(chest), [
    "Enchant Chest - Greater Stats",
    "Enchant Chest - Major Intellect",
    "Enchant Chest - Stats",
  ]);
  assert.equal(chest.top[1].pct, 78);
  assert.equal(chest.top[2].pct, 75);
  assert.ok(Math.abs(chest.top[0].score - 12.8) < 0.001);
  assert.ok(Math.abs(chest.top[1].score - 10) < 0.001);
  assert.equal(chest.top[0].copper, 4 * 21800 + 15 * 1888 + 10 * 31700);
  assert.equal(chest.top[0].missing.length, 0);
  assert.equal(chest.all.find((entry) => entry.enchant === "Enchant Chest - Superior Intellect").pct < 80, true);
});

test("head and legs rank Spirit, then Intellect, then Focus, and leave the tuber unpriced", () => {
  for (const id of ["head", "legs"]) {
    const view = views[id];
    assert.deepEqual(names(view), [
      "Lesser Arcanum of Voracity (Spirit)",
      "Lesser Arcanum of Voracity (Intellect)",
      "Arcanum of Focus",
    ]);
    assert.equal(view.top[1].pct, 45);
    assert.equal(view.top[2].pct, 45);
    assert.ok(Math.abs(view.top[0].score - 17.6) < 0.001);
    assert.ok(view.top[0].missing.some((name) => name.includes("Whipper Root Tuber")));
    assert.equal(view.top[0].costText.endsWith("+"), true);
    assert.equal(view.top[2].missing.some((name) => name.includes("Skin of Shadow")), true);
  }
});

test("wrists rank Healing Power first and leave Superior Intellect just outside the top three", () => {
  const wrists = views.wrists;
  assert.deepEqual(names(wrists), [
    "Enchant Bracer - Healing Power",
    "Enchant Bracer - Superior Spirit",
    "Enchant Bracer - Greater Spirit",
  ]);
  assert.equal(wrists.top[1].pct, 83);
  assert.equal(wrists.top[2].pct, 64);
  assert.equal(wrists.all[3].enchant, "Enchant Bracer - Superior Intellect");
  assert.ok(wrists.all[2].score > wrists.all[3].score);
  assert.equal(wrists.all[3].pct, 38);
});

test("the weapon slot ranks one-hand and two-hand enchants in separate groups", () => {
  const weapon = views["main-hand"];
  assert.ok(weapon.groups);
  assert.deepEqual(Array.from(weapon.groups, (group) => group.id), ["one", "two"]);
  assert.equal(weapon.groups[0].primary, true);
  assert.equal(weapon.groups[1].primary, false);
  assert.match(weapon.groups[1].note, /staff or other two-hander/i);

  const one = weapon.groups[0];
  const two = weapon.groups[1];
  assert.deepEqual(one.all.map((entry) => entry.enchant), [
    "Enchant Weapon - Mighty Spirit",
    "Enchant Weapon - Mighty Intellect",
  ]);
  assert.deepEqual(two.all.map((entry) => entry.enchant), [
    "Enchant 2H Weapon - Mighty Healing Power",
    "Enchant 2H Weapon - Mighty Spell Power",
    "Enchant 2H Weapon - Major Spirit",
    "Enchant 2H Weapon - Major Intellect",
  ]);

  assert.equal(one.top[0].pct, 100);
  assert.equal(one.top[1].pct, 45);
  assert.ok(Math.abs(one.top[0].score - 48.4) < 0.001);
  assert.ok(Math.abs(one.top[1].score - 22) < 0.001);
  assert.equal(one.top[0].missing.length, 0);
  assert.ok(one.top[0].copper > 0);
  assert.ok(one.top[1].copper > one.top[0].copper);

  assert.equal(two.top[0].pct, 100);
  assert.equal(two.top[1].pct, 55);
  assert.equal(two.top[2].pct, 20);
  assert.equal(two.top[3].pct, 9);
  assert.ok(Math.abs(two.top[0].score - 100) < 0.001);
  assert.ok(Math.abs(two.top[1].score - 55) < 0.02);
  assert.ok(Math.abs(two.top[2].score - 19.8) < 0.001);
  assert.equal(two.top[0].copper, 4 * 225000 + 6 * 31700 + 4 * 3500 + 4 * 1153 + 4 * 486900 + 4 * 28800);
  assert.equal(two.top[0].missing.length, 0);

  // The card's primary list is the one-hand group, not the two-hand score.
  assert.deepEqual(names(weapon), [
    "Enchant Weapon - Mighty Spirit",
    "Enchant Weapon - Mighty Intellect",
  ]);
  assert.equal(weapon.top[0].pct, 100);
  assert.notEqual(weapon.top[0].enchant, two.top[0].enchant);
});

test("the equipped weapon picks which enchant group counts as BiS", () => {
  const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));
  const character = JSON.parse(readFileSync(resolve(ROOT, "test/fixtures/character.json"), "utf8"));
  const oneHand = page.enchantProgress(guide, character, items);
  assert.equal(oneHand.hand, "one");
  assert.equal(oneHand.enchant, "Enchant Weapon - Mighty Spirit");

  const withSpirit = structuredClone(character);
  const main = withSpirit.equipped.find((row) => row.slot === "MAIN_HAND");
  main.enchant = { id: 1, name: "Enchant Weapon - Mighty Spirit", display: "Enchanted: +22 Spirit" };
  const spirit = page.enchantProgress(guide, withSpirit, items);
  const healingOnOneHand = structuredClone(withSpirit);
  healingOnOneHand.equipped.find((row) => row.slot === "MAIN_HAND").enchant = {
    id: 2,
    name: "Enchant 2H Weapon - Mighty Healing Power",
    display: "Enchanted: +100 Healing",
  };
  const wrong = page.enchantProgress(guide, healingOnOneHand, items);
  assert.equal(spirit.denom, wrong.denom);
  assert.equal(spirit.enchanted, wrong.enchanted + 1);

  const staff = structuredClone(character);
  staff.equipped = staff.equipped.filter((row) => row.slot !== "OFF_HAND");
  const held = staff.equipped.find((row) => row.slot === "MAIN_HAND");
  held.item_id = 18311;
  held.name = "Quel'dorai Channeling Rod";
  held.enchant = { id: 3, name: "Enchant 2H Weapon - Mighty Healing Power", display: "Enchanted: +100 Healing" };
  const twoHand = page.enchantProgress(guide, staff, items);
  assert.equal(twoHand.hand, "two");
  assert.equal(twoHand.enchant, "Enchant 2H Weapon - Mighty Healing Power");
  assert.equal(twoHand.enchanted, spirit.enchanted - 1);
  assert.equal(twoHand.denom, spirit.denom - 1);
});

test("short slots show fewer than three, and shoulders and back stay unscored", () => {
  assert.deepEqual(names(views.neck), ["Enchant Necklace - Healing Power", "Enchant Necklace - Spell Power"]);
  assert.equal(views.neck.top[1].pct, 55);
  assert.equal(views.hands.top.length, 1);
  assert.equal(views.hands.top[0].enchant, "Mystic Rugged Armor Kit (Leatherworking craft)");
  assert.equal(views.hands.top[0].pct, 100);
  assert.deepEqual(names(views.feet), [
    "Enchant Boots - Spirit",
    "Enchant Boots - Lesser Spirit",
    "Mystic Rugged Armor Kit (Leatherworking craft)",
  ]);
  assert.equal(views.feet.top[1].pct, 80);
  assert.equal(views.feet.top[2].pct, 55);
  assert.equal(views["off-hand"].top.length, 1);
  assert.equal(views["off-hand"].top[0].enchant, "Enchant Off Hand - Wisdom");
  assert.ok(Math.abs(views["off-hand"].top[0].score - 17) < 0.001);
  assert.equal(views.shoulders.top.length, 0);
  assert.equal(views.back.top.length, 0);
  assert.match(views.shoulders.note, /phase 2/);
  assert.match(views.back.note, /Greater Resistance/);
});

test("the price script's best enchant matches the page ranking", () => {
  for (const row of guide.enchants.rows) {
    const best = bestEnchant(row, guide);
    const view = views[row.slot_id];
    if (!view.top.length) {
      assert.equal(best, null, row.slot_id);
      continue;
    }
    assert.equal(best.enchant, view.top[0].enchant, row.slot_id);
    assert.equal(rowCopper({ mats: best.mats }, byName), view.top[0].copper, row.slot_id);
  }
});
