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

const ENCHANTABLE = ["head", "neck", "back", "chest", "wrists", "hands", "legs", "feet", "main-hand", "off-hand"];
const PLAIN = ["shoulders", "waist", "ring-1", "ring-2", "trinket-1", "trinket-2", "relic"];

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context.PrebisSlots;
}

const page = loadPage();

const major = {
  id: 1893,
  name: "Enchant Chest - Major Intellect",
  display: "Enchanted: Intellect +10"
};

test("only slots that can take an enchant get a glance line", () => {
  assert.deepEqual(Array.from(page.enchantableSlotIds(guide)), ENCHANTABLE);
  for (const id of PLAIN) {
    assert.equal(page.glanceEnchantHtml(guide, id, id, { enchant: major }, true), "", id);
  }
});

test("a synced enchant shows its name and not a manual switch", () => {
  const html = page.glanceEnchantHtml(guide, "chest", "Chest", { enchant: major }, true);
  assert.match(html, /Enchant Chest - Major Intellect/);
  assert.match(html, /title="Enchanted: Intellect \+10"/);
  assert.equal(html.includes("<button"), false);
  assert.equal(html.includes("%"), false);
  assert.equal(html.toLowerCase().includes("of bis"), false);
  assert.equal(html.includes("Greater Stats"), false);
});

test("a worn item with no enchant says No", () => {
  const html = page.glanceEnchantHtml(guide, "head", "Head", { enchant: null }, true);
  assert.match(html, /Enchanted/);
  assert.match(html, />No</);
  assert.equal(html.includes("<button"), false);
  assert.equal(html.includes("Major Intellect"), false);
});

test("an empty enchantable slot says No once the sync records enchants", () => {
  const html = page.glanceEnchantHtml(guide, "off-hand", "Off hand", undefined, true);
  assert.match(html, />No</);
});

test("older character files without an enchant field leave the line blank", () => {
  assert.equal(page.glanceEnchantHtml(guide, "chest", "Chest", { name: "Robes of the Exalted" }, false), "");
  assert.equal(page.glanceEnchantHtml(guide, "chest", "Chest", null, false), "");
});

test("a display string is shown when the enchant has no name", () => {
  const html = page.glanceEnchantHtml(
    guide,
    "wrists",
    "Wrists",
    { enchant: { id: null, name: null, display: "Enchanted: Spirit +9" } },
    true
  );
  assert.match(html, />Spirit \+9</);
  assert.match(html, /title="Enchanted: Spirit \+9"/);
});

test("an enchant does not change Filled, Open, or the percent", () => {
  const plain = structuredClone(character);
  for (const row of plain.equipped) row.enchant = null;
  const enchanted = structuredClone(plain);
  const chest = enchanted.equipped.find((row) => row.slot === "CHEST");
  chest.enchant = major;
  const before = page.summarize(guide, plain, items, {});
  const after = page.summarize(guide, enchanted, items, {});
  const stamp = (view) => view.slots.map((row) => [row.id, row.status, row.pct, row.hold && row.hold.text]);
  assert.deepEqual(stamp(before), stamp(after));
});
