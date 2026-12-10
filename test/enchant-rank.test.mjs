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

test("chest BiS is Major Intellect, ahead of Greater Stats and Superior Intellect", () => {
  const chest = views.chest;
  assert.deepEqual(names(chest), [
    "Enchant Chest - Major Intellect",
    "Enchant Chest - Greater Stats",
    "Enchant Chest - Superior Intellect",
  ]);
  assert.equal(chest.top[1].pct, 91);
  assert.equal(chest.top[2].pct, 80);
  assert.ok(Math.abs(chest.top[0].score - 22.9) < 0.001);
  assert.ok(Math.abs(chest.top[1].score - 20.92) < 0.001);
  assert.equal(chest.top[0].copper, 3 * 43100 + 10000);
  assert.equal(chest.top[0].missing.length, 0);
  assert.equal(chest.all.find((entry) => entry.enchant === "Enchant Chest - Stats").pct < 80, true);
});

test("head and legs rank Spirit, then Intellect, then Focus, and leave the tuber unpriced", () => {
  for (const id of ["head", "legs"]) {
    const view = views[id];
    assert.deepEqual(names(view), [
      "Lesser Arcanum of Voracity (Spirit)",
      "Lesser Arcanum of Voracity (Intellect)",
      "Arcanum of Focus",
    ]);
    assert.equal(view.top[1].pct, 78);
    assert.equal(view.top[2].pct, 34);
    assert.ok(Math.abs(view.top[0].score - 23.52) < 0.001);
    assert.ok(view.top[0].missing.some((name) => name.includes("Whipper Root Tuber")));
    assert.equal(view.top[0].costText.endsWith("+"), true);
    assert.equal(view.top[2].missing.some((name) => name.includes("Skin of Shadow")), true);
  }
});

test("wrists keep Superior Spirit first and leave Greater Spirit just outside the top three", () => {
  const wrists = views.wrists;
  assert.deepEqual(names(wrists), [
    "Enchant Bracer - Superior Spirit",
    "Enchant Bracer - Healing Power",
    "Enchant Bracer - Superior Intellect",
  ]);
  assert.equal(wrists.top[1].pct, 91);
  assert.equal(wrists.top[2].pct, 78);
  assert.equal(wrists.all[3].enchant, "Enchant Bracer - Greater Spirit");
  assert.ok(wrists.all[2].score > wrists.all[3].score);
  assert.equal(wrists.all[3].pct, 78);
});

test("the weapon slot ranks staff-applicable two-hand enchants by score", () => {
  const weapon = views["main-hand"];
  assert.deepEqual(names(weapon), [
    "Enchant 2H Weapon - Mighty Healing Power",
    "Enchant Weapon - Mighty Spirit",
    "Enchant 2H Weapon - Mighty Spell Power",
  ]);
  assert.equal(weapon.top[0].pct, 100);
  assert.equal(weapon.top[1].pct, 65);
  assert.equal(weapon.top[2].pct, 55);
  assert.ok(Math.abs(weapon.top[0].score - 100) < 0.001);
  assert.ok(Math.abs(weapon.top[1].score - 64.68) < 0.02);
  assert.equal(weapon.all[3].enchant, "Enchant Weapon - Mighty Intellect");
  assert.equal(weapon.all[4].enchant, "Enchant 2H Weapon - Major Spirit");
  assert.ok(weapon.all[4].pct < weapon.top[2].pct);
  assert.equal(weapon.top[0].copper, 4 * 199900 + 6 * 43100 + 4 * 4990 + 4 * 565 + 4 * 555000 + 4 * 24500);
  assert.equal(weapon.top[0].missing.length, 0);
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
  assert.equal(views.feet.top[2].pct, 41);
  assert.equal(views["off-hand"].top.length, 1);
  assert.equal(views["off-hand"].top[0].enchant, "Enchant Off Hand - Wisdom");
  assert.ok(Math.abs(views["off-hand"].top[0].score - 28.44) < 0.001);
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
