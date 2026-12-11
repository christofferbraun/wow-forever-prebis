import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const prebis = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));
const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));
const balance = JSON.parse(readFileSync(resolve(ROOT, "data/balance.json"), "utf8"));
const balanceItems = JSON.parse(readFileSync(resolve(ROOT, "data/balance-items.json"), "utf8"));
const appSource = readFileSync(resolve(ROOT, "assets/app.js"), "utf8");
const scoreSource = readFileSync(resolve(ROOT, "assets/score.js"), "utf8");

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context;
}

const context = loadPage();
const model = context.PrebisBalance.model(balance, balanceItems, items);
const restoCfg = context.PrebisScore.config(prebis);
const casterCfg = context.PrebisScore.casterConfig(balance);

function record(id) {
  return balanceItems[String(id)] || items[String(id)];
}

function slot(id) {
  return model.slots.find((entry) => entry.id === id);
}

test("the Balance list is lazy-loaded and does not share checkmarks or item rows", () => {
  assert.equal(context.PrebisBalance.storageKey, "wow-forever-prebis:balance-have");
  const boot = appSource.slice(appSource.lastIndexOf("Promise.all"));
  assert.match(boot, /data\/prebis\.json/);
  assert.doesNotMatch(boot, /balance\.json|balance-items/);
  assert.match(appSource, /data\/balance\.json/);
  assert.match(appSource, /data\/balance-items\.json/);
  assert.equal(Object.keys(balanceItems).some((id) => Object.prototype.hasOwnProperty.call(items, id)), false);
  assert.match(appSource, /tab\("balance", "#balance", "Balance"\)/);
});

test("caster weights are documented and the Restoration scorer is unchanged", () => {
  assert.equal(casterCfg.spellDamage, 1);
  assert.equal(casterCfg.natureDamage, 0.38);
  assert.equal(casterCfg.arcaneDamage, 0.62);
  assert.equal(casterCfg.spellHit, 0);
  assert.equal(casterCfg.spellCrit, 9.5);
  assert.equal(casterCfg.intellect, 0.22);
  assert.equal(balance.scoring.raid_reference.spell_hit_pct, 10.6);
  assert.equal(context.PrebisScore.casterConfig(prebis), null);
  assert.match(scoreSource, /function score\(record, cfg\)/);
  const lorespinner = context.PrebisScore.score(items["18491"], restoCfg);
  const caster = context.PrebisScore.scoreCaster(items["18491"], casterCfg);
  assert.ok(lorespinner.value > 140);
  assert.ok(Math.abs(caster.value - 42.32) < 0.05);
  const lich = context.PrebisScore.score(record(23125), restoCfg);
  assert.equal(lich, null);
  assert.equal(context.PrebisScore.scoreCaster(record(23125), casterCfg).value, 22);
});

test("every slot has one pick and one or two alternatives, with no raid loot", () => {
  assert.equal(model.slots.length, 17);
  const banned = /molten core|onyxia|blackwing|barrow deeps|hyjal summit|zul'gurub|naxxramas/i;
  let gold = 0;
  model.slots.forEach((entry) => {
    assert.ok(entry.pick.item.item);
    assert.ok(entry.alternatives.length >= 1 && entry.alternatives.length <= 2, entry.id);
    [entry.pick.item, ...entry.alternatives.map((alt) => alt.item)].forEach((item) => {
      assert.equal(banned.test(item.where + " " + (item.note || "")), false, item.item);
      assert.ok(record(item.item_id), item.item);
    });
    if (entry.pick.item.cost_gold) gold += entry.pick.item.cost_gold;
  });
  assert.ok(Math.abs(gold - balance.meta.total_gold) < 0.001);
  assert.match(balance.meta.total_note, /About 105g/);
});

test("caster scores price spell damage and leave a single-spell idol blank", () => {
  assert.ok(Math.abs(slot("shoulders").pick.score - 19.4) < 0.05);
  assert.ok(Math.abs(slot("legs").pick.score - 51.46) < 0.05);
  assert.equal(slot("trinket-1").pick.score, 5);
  assert.equal(slot("trinket-2").pick.score, 9.5);
  assert.equal(slot("relic").pick.score, null);
  assert.equal(context.PrebisScore.scoreCaster(record(17721), casterCfg).value, 24 + 10 * 0.38);
  assert.equal(balance.tier05.status, "unconfirmed");
  assert.match(balance.tier05.confirmed, /choose one/i);
  assert.match(balance.tier05.summary, /not confirmed/i);
  assert.match(balance.tier05.unconfirmed, /was found to confirm/i);
});
