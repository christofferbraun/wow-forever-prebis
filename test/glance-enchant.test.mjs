import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));

const ENCHANTABLE = ["head", "neck", "back", "chest", "wrists", "hands", "legs", "feet", "main-hand", "off-hand"];
const PLAIN = ["shoulders", "waist", "ring-1", "ring-2", "trinket-1", "trinket-2", "relic"];

function loadPage() {
  const store = new Map();
  const localStorage = {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    }
  };
  const context = vm.createContext({ console, localStorage });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return { page: context.PrebisSlots, store };
}

const { page, store } = loadPage();

function enchantNames() {
  const names = [];
  for (const row of guide.enchants.rows) {
    if (row.note) names.push(row.note);
    for (const option of row.options || []) {
      if (option.enchant) names.push(option.enchant);
      if (option.stats) names.push(option.stats);
    }
  }
  return names;
}

test("only slots that can take an enchant get a glance control", () => {
  assert.deepEqual(Array.from(page.enchantableSlotIds(guide)), ENCHANTABLE);
  for (const id of PLAIN) {
    assert.equal(page.glanceEnchantHtml(guide, id, id, { [id]: true }), "", id);
  }
});

test("the control is yes or no and does not name the enchant", () => {
  const names = enchantNames();
  assert.ok(names.length > 10);
  for (const id of ENCHANTABLE) {
    const html = page.glanceEnchantHtml(guide, id, id, {});
    assert.match(html, /aria-pressed="true">No</, id);
    assert.match(html, /aria-pressed="false">Yes</, id);
    assert.equal(html.includes("%"), false, id);
    assert.equal(html.toLowerCase().includes("of bis"), false, id);
    for (const name of names) assert.equal(html.includes(name), false, id + " shows " + name);
  }
  const yes = page.glanceEnchantHtml(guide, "chest", "Chest", { chest: true });
  assert.match(yes, /aria-pressed="false">No</);
  assert.match(yes, /aria-pressed="true">Yes</);
  assert.equal(yes.includes("Major Intellect"), false);
});

test("enchant marks use their own key, default to no, and leave checkmarks alone", () => {
  assert.equal(page.enchantStorageKey, "wow-forever-prebis:enchanted");
  assert.notEqual(page.enchantStorageKey, "wow-forever-prebis:have");
  store.set("wow-forever-prebis:have", JSON.stringify({ "living crown": true }));
  assert.equal(JSON.stringify(page.loadEnchanted()), "{}");

  page.saveEnchanted({ head: true, back: true, chest: false });
  assert.equal(store.get("wow-forever-prebis:have"), JSON.stringify({ "living crown": true }));
  assert.deepEqual(JSON.parse(store.get(page.enchantStorageKey)), { head: true, back: true });

  const again = page.loadEnchanted();
  assert.equal(again.head, true);
  assert.equal(again.back, true);
  assert.equal(again.chest, undefined);
  assert.equal(again.shoulders, undefined);

  store.set(page.enchantStorageKey, "{");
  assert.equal(JSON.stringify(page.loadEnchanted()), "{}");
  assert.equal(store.get("wow-forever-prebis:have"), JSON.stringify({ "living crown": true }));
});
