import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  descriptionFromHtml,
  parseAuctionMeta,
  parsePriceText,
  recipeCopper,
  rowCopper,
} from "../scripts/refresh-enchant-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));

test("auction prices parse from a thott.bot meta description", () => {
  assert.equal(parsePriceText("32g 64s"), 326400);
  assert.equal(parsePriceText("20c"), 20);
  assert.equal(parsePriceText("5s 90c"), 590);
  assert.equal(parsePriceText("2g"), 20000);
  assert.equal(parsePriceText("72s"), 7200);
  assert.equal(parsePriceText("91s 99c"), 9199);

  const listed = parseAuctionMeta(
    "Libram of Voracity costs 32g 64s on US Normal Horde (13g to 72g 99s across 29 auction houses) in WoW Forever as of 5:53 PM PT on December 9, 2026. That's 17% above the 28g it usually sells for this week."
  );
  assert.equal(listed.priceCopper, 326400);
  assert.equal(listed.noSale, false);
  assert.equal(listed.asOf, "2026-12-09T17:53:00-08:00");

  const copperOnly = parseAuctionMeta(
    "Black Diamond costs 20c on US Normal Horde (1c to 30g 1s across 35 auction houses) in WoW Forever as of 5:53 PM PT on December 9, 2026."
  );
  assert.equal(copperOnly.priceCopper, 20);

  const none = parseAuctionMeta(
    "No Crystal Force is for sale on the US Normal Horde auction house in WoW Forever as of 5:53 PM PT on December 9, 2026."
  );
  assert.equal(none.noSale, true);
  assert.equal(none.priceCopper, null);

  const html = '<meta name="description" content="Dream Dust costs 32s 97c on US Normal Horde as of 5:53 PM PT on December 9, 2026."/>';
  assert.equal(parseAuctionMeta(descriptionFromHtml(html)).priceCopper, 3297);

  const apostrophe = '<meta name="description" content="Greater Cleric\'s Elixir costs 1g 45s on US Normal Horde as of 12:29 PM PT on December 14, 2026."/>';
  assert.equal(parseAuctionMeta(descriptionFromHtml(apostrophe)).priceCopper, 14500);
});

test("enchant materials resolve and the craft price matches its recipe", () => {
  const enchants = guide.enchants;
  assert.equal(enchants.worth_cutoff, 85);
  const byName = new Map(enchants.materials.map((mat) => [mat.name, mat]));
  const slots = new Set(guide.slots.map((slot) => slot.id));
  for (const row of enchants.rows) {
    assert.ok(slots.has(row.slot_id), row.slot);
    for (const mat of row.mats || []) assert.ok(byName.has(mat.name), mat.name);
    for (const option of row.options || []) {
      for (const mat of option.mats || []) assert.ok(byName.has(mat.name), option.enchant + " " + mat.name);
    }
  }
  const tuber = byName.get("Whipper Root Tuber");
  assert.equal(tuber.kind, "quest");
  assert.equal(tuber.unit_copper, null);
  assert.equal(byName.get("Gold fee (Mathredis Firestar)").unit_copper, 300000);
  const force = byName.get("Crystal Force");
  assert.equal(force.unit_copper, recipeCopper(force, byName));
  assert.equal(enchants.rows.find((row) => row.slot_id === "back").in_total, false);
  assert.equal(enchants.rows.find((row) => row.slot_id === "shoulders").in_total, false);
  assert.equal(byName.get("Skin of Shadow").kind, "bop");
  assert.equal(byName.get("Skin of Shadow").unit_copper, null);
  for (const row of enchants.rows) {
    const lists = (row.options || []).map((option) => option.mats).concat([row.mats || []]);
    for (const mats of lists) {
      const copper = rowCopper({ mats }, byName);
      if (!mats.length) assert.equal(copper, 0);
      if (mats.some((mat) => byName.get(mat.name).unit_copper != null)) assert.equal(typeof copper, "number");
    }
  }
});

test("a two-hand staff is scored against the main-hand and off-hand picks together", () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(resolve(ROOT, "assets/score.js"), "utf8"), context);
  const score = context.PrebisScore;
  const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));
  const cfg = score.config(guide);
  const rod = score.score(items["18311"], cfg).value;
  const gift = score.score(items["13360"], cfg).value;
  const rose = score.score(items["15805"], cfg).value;
  const pair = gift + rose;
  assert.equal(Math.round(pair * 10) / 10, 215.4);
  assert.equal(Math.round((rod / pair) * 100), 84);
  assert.ok(Math.round((rod / pair) * 100) < guide.enchants.worth_cutoff);
  assert.ok(Math.round((rod / gift) * 100) > guide.enchants.worth_cutoff);
});
