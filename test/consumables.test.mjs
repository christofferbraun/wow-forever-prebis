import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { assignConsumablePrice, consumablePriceRows } from "../scripts/refresh-enchant-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const data = JSON.parse(readFileSync(resolve(ROOT, "data/consumables.json"), "utf8"));

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context.PrebisSlots;
}

const page = loadPage();
const raids = Object.fromEntries(data.raids.map((raid) => [raid.id, raid]));
const items = Object.fromEntries(data.items.map((item) => [item.id, item]));

function need(id, raid, hours) {
  return page.consumableNeed(items[id], raids[raid], hours);
}

function totals(plan, have) {
  return page.consumableTotals(data, plan, have || {});
}

const barrow = { raid: "barrow-deeps", hours: 3, economy: {} };

test("consumables are a nav section and the have-count key is its own", () => {
  assert.ok(page.navIds.includes("consumables"));
  assert.equal(page.consumableHaveKey, "wow-forever-prebis:consumables-have");
});

test("a 3-hour Barrow Deeps night counts the clock, the bosses, and the oil charges", () => {
  assert.equal(need("flask-of-distilled-wisdom", "barrow-deeps", 2), 1);
  assert.equal(need("flask-of-distilled-wisdom", "barrow-deeps", 3), 2);
  assert.equal(need("flask-of-distilled-wisdom", "barrow-deeps", 4), 2);
  assert.equal(need("greater-mageblood-elixir", "barrow-deeps", 3), 3);
  assert.equal(need("greater-clerics-elixir", "barrow-deeps", 3), 3);
  assert.equal(need("sages-tea", "barrow-deeps", 3), 30);
  assert.equal(need("sages-tea", "barrow-deeps", 2), 20);
  assert.equal(need("brilliant-mana-oil", "barrow-deeps", 2), 1);
  assert.equal(need("brilliant-mana-oil", "barrow-deeps", 3), 2);
  assert.equal(need("brilliant-mana-oil", "barrow-deeps", 4), 2);
  assert.equal(need("major-mana-potion", "barrow-deeps", 3), 8);
  assert.equal(need("dark-rune", "barrow-deeps", 3), 16);
  assert.equal(need("greater-frost-protection-potion", "barrow-deeps", 3), 8);
  assert.equal(need("elixir-of-sages", "barrow-deeps", 3), 3);
});

test("other raids change the boss counts and drop the frost potion", () => {
  assert.equal(need("major-mana-potion", "hyjal-summit", 3), 26);
  assert.equal(need("dark-rune", "hyjal-summit", 3), 26);
  assert.equal(need("greater-frost-protection-potion", "hyjal-summit", 3), 0);
  assert.equal(need("major-mana-potion", "onyxias-lair", 4), 2);
  assert.equal(need("dark-rune", "onyxias-lair", 2), 2);
  assert.equal(need("greater-frost-protection-potion", "onyxias-lair", 3), 0);
  assert.equal(need("sages-tea", "hyjal-summit", 4), 40);
});

test("night totals are the priced lines, and still to buy subtracts what is on hand", () => {
  const night = totals(barrow);
  let core = 0;
  let prog = 0;
  let partial = false;
  for (const line of night.lines) {
    if (!line.need) continue;
    if (line.lineCopper == null) partial = true;
    else if (line.tier === "prog") prog += line.lineCopper;
    else core += line.lineCopper;
    if (line.unit != null) assert.equal(line.lineCopper, line.need * line.unit);
  }
  assert.equal(night.core.copper, core);
  assert.equal(night.prog.copper, prog);
  assert.equal(night.core.partial, partial);
  assert.equal(night.buy.copper, core + prog);
  assert.equal(night.buy.partial, partial);

  const stocked = totals(barrow, { "sages-tea": 30, "major-mana-potion": 3 });
  const tea = night.lines.find((line) => line.id === "sages-tea");
  const pot = night.lines.find((line) => line.id === "major-mana-potion");
  assert.equal(stocked.buy.copper, night.buy.copper - tea.lineCopper - 3 * pot.unit);
  assert.equal(stocked.core.copper, night.core.copper);
});

test("an economy choice replaces that line instead of adding a second one", () => {
  const base = totals(barrow);
  const swapped = totals({ raid: "barrow-deeps", hours: 3, economy: { "sages-tea": true, "brilliant-mana-oil": true } });
  const tea = items["sages-tea"];
  const oil = items["brilliant-mana-oil"];
  const teaLine = swapped.lines.find((line) => line.id === "sages-tea");
  const oilLine = swapped.lines.find((line) => line.id === "brilliant-mana-oil");
  assert.equal(teaLine.selectedId, tea.economy.id);
  assert.equal(teaLine.lineCopper, teaLine.need * tea.economy.unit_copper);
  assert.equal(oilLine.selectedId, oil.economy.id);
  assert.equal(oilLine.unit, oil.economy.unit_copper);
  assert.equal(
    swapped.core.copper - base.core.copper,
    teaLine.need * (tea.economy.unit_copper - tea.unit_copper) + oilLine.need * oil.economy.unit_copper
  );
  assert.equal(swapped.core.partial, oil.unit_copper == null && oilLine.selectedId === oil.id);
});

test("the list only includes verified healer consumables", () => {
  const names = data.items.map((item) => item.name).join("\n");
  assert.match(items["flask-of-distilled-wisdom"].effect, /2000/);
  assert.equal(items["greater-clerics-elixir"].item_id, 250333);
  assert.equal(items["greater-mageblood-elixir"].duration_min, 60);
  assert.match(items["greater-mageblood-elixir"].duration_note, /December 11/);
  assert.match(items["greater-mageblood-elixir"].duration_note, /30 minutes/);
  assert.equal(items["dark-rune"].economy.kind, "bop");
  assert.equal(items["dark-rune"].economy.unit_copper, null);
  assert.equal(items["sages-tea"].vendor_drink.kind, "vendor");
  assert.doesNotMatch(names, /Nightfin|Natural /);
  assert.match(data.intro.join(" "), /Nightfin Soup/);
  assert.match(data.intro.join(" "), /Natural flasks/);
  assert.equal(data.default_raid, "barrow-deeps");
  assert.equal(data.default_hours, 3);
});

test("the price refresh walks auction rows and leaves a bad read unchanged", () => {
  const rows = consumablePriceRows(data);
  const slugs = rows.map((row) => row.slug);
  assert.ok(slugs.includes("flask-of-distilled-wisdom"));
  assert.ok(slugs.includes("wicked-smoothie"));
  assert.ok(slugs.includes("lesser-mana-oil"));
  assert.equal(slugs.includes("demonic-rune"), false);
  assert.equal(rows.some((row) => row.kind === "vendor"), false);

  const row = { name: "Brilliant Mana Oil", unit_copper: null };
  assert.equal(assignConsumablePrice(row, { error: "no price" }), false);
  assert.equal(row.unit_copper, null);
  assert.equal(assignConsumablePrice(row, { noSale: true, priceCopper: null }), false);
  assert.equal(assignConsumablePrice({ unit_copper: 100 }, { priceCopper: 250 }), true);
  const cleared = { unit_copper: 100 };
  assert.equal(assignConsumablePrice(cleared, { noSale: true, priceCopper: null }), true);
  assert.equal(cleared.unit_copper, null);
});
