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
const raidGuide = JSON.parse(readFileSync(resolve(ROOT, "data/raidbis.json"), "utf8"));
const raidItems = JSON.parse(readFileSync(resolve(ROOT, "data/raid-items.json"), "utf8"));
const appSource = readFileSync(resolve(ROOT, "assets/app.js"), "utf8");

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context;
}

const context = loadPage();
const page = context.PrebisSlots;
const raid = context.PrebisRaid;

function slot(id) {
  return model.slots.find((entry) => entry.id === id);
}

function alt(id, name) {
  return slot(id).alternatives.find((entry) => entry.item.item === name);
}

const model = raid.model(raidGuide, guide, raidItems, items, character, {});

test("raid data is a separate file and the boot load does not fetch it", () => {
  assert.equal(raid.storageKey, "wow-forever-prebis:raid-have");
  assert.equal(raid.prebisStorageKey, "wow-forever-prebis:have");
  assert.notEqual(raid.storageKey, raid.prebisStorageKey);
  const boot = appSource.slice(appSource.lastIndexOf("Promise.all"));
  assert.match(boot, /data\/prebis\.json/);
  assert.match(boot, /data\/items\.json/);
  assert.doesNotMatch(boot, /raidbis|raid-items/);
  assert.match(appSource, /data\/raidbis\.json/);
  assert.match(appSource, /data\/raid-items\.json/);
  const sharedIds = Object.keys(raidItems).filter((id) => Object.prototype.hasOwnProperty.call(items, id));
  assert.deepEqual(sharedIds.sort(), ["273892", "273894", "273895", "279250", "279252", "279254"]);
  sharedIds.forEach((id) => assert.equal(raidItems[id].name, items[id].name, id));
  const preByName = new Map();
  guide.slots.forEach((entry) => {
    [entry.pick, ...(entry.alternatives || [])].forEach((item) => {
      if (!preByName.has(item.item)) preByName.set(item.item, item.item_id);
    });
  });
  const craftedSameName = new Set([
    "Elderwild Pants",
    "Elderwild Waistcord",
    "Grovekeeper Boots",
    "Grovekeeper Legguards",
    "Grovekeeper Pauldrons",
    "Idol of Swiftness"
  ]);
  raidGuide.slots.forEach((entry) => {
    [entry.pick, ...(entry.alternatives || [])].filter(Boolean).forEach((item) => {
      if (!preByName.has(item.item)) return;
      if (craftedSameName.has(item.item) && preByName.get(item.item) !== item.item_id) {
        assert.notEqual(preByName.get(item.item), item.item_id, item.item);
        return;
      }
      assert.equal(preByName.get(item.item), item.item_id, item.item);
    });
  });
  const names = new Set();
  raidGuide.slots.forEach((entry) => {
    [entry.pick, ...(entry.alternatives || [])].filter(Boolean).forEach((item) => names.add(item.item));
  });
  ["Living Crown", "Lei of the Lifegiver", "Mindtap Talisman", "Darkmoon Card: Blue Dragon", "Frostwolf Advisor's Cloak", "Whiteout Staff"].forEach((name) => {
    assert.ok(names.has(name), name);
  });
});

test("raid set bonuses do not change the pre-raid equipped percents", () => {
  const before = page.summarize(guide, character, items, {});
  assert.equal(page.scoringSetNames().join("|"), "Feralheart Raiment");
  raid.model(raidGuide, guide, raidItems, items, character, {});
  assert.equal(page.scoringSetNames().join("|"), "Feralheart Raiment");
  const after = page.summarize(guide, character, items, {});
  assert.equal(
    JSON.stringify(after.sections.map((row) => [row.id, row.label, row.bis])),
    JSON.stringify(before.sections.map((row) => [row.id, row.label, row.bis]))
  );
  assert.equal(before.sections.find((row) => row.id === "head").bis, "75% of BiS");
  assert.equal(before.sections.find((row) => row.id === "feet").bis, "≈43% of BiS");
});

test("Grovekeeper Raiment 2-piece is priced and unpriced effects stay unpriced", () => {
  const score = context.PrebisScore;
  const cfg = score.config(guide);
  const set = raidGuide.sets.find((entry) => entry.name === "Grovekeeper Raiment");
  assert.deepEqual(set.picks, []);
  const priced = Object.fromEntries(set.bonuses.map((bonus) => [bonus.count, score.bonusValue(bonus.text, cfg)]));
  assert.equal(Math.round(priced[2].value * 10) / 10, 22);
  assert.equal(priced[3], null);
  assert.equal(priced[4].value, 26);
  assert.equal(priced[5], null);

  const moonmist = raidItems["278929"];
  assert.equal(score.score(moonmist, cfg), null);
  assert.equal(alt("head", "Moonmist Mask").result, null);

  const brigandine = alt("chest", "Echoesworn Brigandine");
  assert.equal(Math.round(brigandine.result.ratio * 100), 97);
  assert.equal(brigandine.result.notes.length, 0);
  const chestguard = alt("chest", "Grovekeeper Chestguard");
  assert.equal(Math.round(chestguard.result.ratio * 100), 91);
  assert.equal(chestguard.result.notes.length, 0);
  const boots = alt("feet", "Grovekeeper Boots");
  assert.equal(Math.round(boots.result.ratio * 100), 56);
  assert.equal(boots.result.notes.length, 0);
  const wraps = alt("feet", "Footwraps of Serenity");
  assert.equal(Math.round(wraps.result.ratio * 100), 91);
  assert.equal(wraps.result.notes.length, 0);
  const hood = alt("head", "Hood of Twisted Renewal");
  assert.equal(Math.round(hood.result.ratio * 100), 82);
  assert.equal(hood.result.notes.length, 0);
  const gallowsbough = alt("main-hand", "Gallowsbough");
  assert.ok(gallowsbough.result);
  assert.equal(Math.round(gallowsbough.result.ratio * 100), 84);
  const matron = raidItems["278551"];
  const matronScore = score.score(matron, cfg);
  const matronFloor = score.statsScore(matron, cfg);
  assert.equal(matronScore, null);
  assert.equal(matronFloor.floor, true);
  assert.equal(Math.round(matronFloor.value * 10) / 10, 213.2);
  assert.equal(slot("main-hand").pick.item, "Matron's Call");
  assert.equal(Math.round(slot("main-hand").pickFloor.value * 10) / 10, 213.2);
  const taldramir = alt("main-hand", "Taldramir, the Whispering Wood");
  assert.ok(taldramir.result);
  assert.equal(Math.round(taldramir.result.ratio * 1000) / 10, 97.6);
});

test("priced raid alternatives stay at or under the raid pick", () => {
  for (const entry of model.slots) {
    if (!entry.pick) continue;
    const priced = entry.alternatives.map((row) => (row.result ? Math.round(row.result.ratio * 100) : null));
    const numbers = priced.filter((value) => value != null);
    const sorted = numbers.slice().sort((a, b) => b - a);
    assert.deepEqual(numbers, sorted, entry.id);
    for (const value of numbers) assert.ok(value <= 100, entry.id + " " + value);
  }
});

test("equipped percent of the raid pick and downgrade notes", () => {
  const expectPct = {
    head: "75% of raid pick",
    neck: "45% of raid pick",
    shoulders: "54% of raid pick",
    back: "44% of raid pick",
    chest: "93% of raid pick",
    wrists: "73% of raid pick",
    hands: "72% of raid pick",
    waist: "61% of raid pick",
    legs: "65% of raid pick",
    feet: "66% of raid pick",
    "ring-1": "55% of raid pick",
    "ring-2": "71% of raid pick",
    "main-hand": "??% of raid pick",
    "off-hand": "98% of raid pick",
    "trinket-1": "≈42% of raid pick",
    "trinket-2": "≈100% of raid pick"
  };
  for (const [id, text] of Object.entries(expectPct)) {
    assert.equal(slot(id).standing.text, text, id);
  }
  function notes(id) {
    return slot(id).summaryNotes.join("|");
  }
  assert.equal(notes("head"), "");
  assert.equal(notes("neck"), "");
  assert.equal(notes("chest"), "");
  assert.equal(notes("wrists"), "");
  assert.equal(notes("feet"), "");
  assert.equal(notes("ring-2"), "");
  assert.equal(notes("shoulders"), "");
  assert.equal(notes("back"), "");
  assert.equal(notes("hands"), "");
  assert.equal(notes("waist"), "");
  assert.equal(notes("main-hand"), "");
  assert.equal(notes("off-hand"), "");
  assert.equal(slot("main-hand").pick.item, "Matron's Call");
  assert.equal(slot("main-hand").standing.title, "Not priced against the bonus effect. Priced stats are at least 213.2.");
  assert.equal(slot("off-hand").pick.item, "Premier High Warlord's Tome of Mending");
  assert.equal(slot("head").pick.item, "Living Crown");
  assert.equal(slot("shoulders").pick.item, "Shoulders of the First Priestess");
  assert.equal(slot("chest").pick.item, "Robe of Unseen Whispers");
  assert.equal(slot("ring-1").pick.item, "Astraea's Promise");
  assert.equal(slot("ring-2").pick.item, "Warden's Signet of Resolve");
  assert.equal(slot("feet").pick.item, "Footpads of the Sisterhood");
  assert.equal(slot("wrists").pick.item, "Shackles of Lost Sisters");
});

test("raid list keeps an off-hand slot with ranked held-in-off-hand items", () => {
  const ids = raidGuide.slots.map((entry) => entry.id);
  assert.deepEqual(ids, [
    "head", "neck", "shoulders", "back", "chest", "wrists", "hands", "waist",
    "legs", "feet", "ring-1", "ring-2", "trinket-1", "trinket-2", "main-hand",
    "off-hand", "relic"
  ]);
  assert.equal(raidGuide.slots.filter((entry) => entry.id === "off-hand").length, 1);
  assert.equal(slot("off-hand").pick.item, "Premier High Warlord's Tome of Mending");
  assert.equal(slot("off-hand").pick.item_id, 272686);
  assert.equal(Math.round(context.PrebisScore.score(raidItems["272686"], context.PrebisScore.config(guide)).value * 10) / 10, 56.4);
  assert.equal(slot("off-hand").alternatives[0].item.item, "Penelope's Rose");
  assert.equal(Math.round(slot("off-hand").alternatives[0].result.ratio * 100), 98);
  const lei = alt("off-hand", "Lei of the Lifegiver");
  assert.equal(lei.item.item_id, 19312);
  assert.equal(Math.round(context.PrebisScore.score(raidItems["19312"], context.PrebisScore.config(guide)).value * 10) / 10, 50.5);
  assert.equal(Math.round(lei.result.ratio * 100), 90);
  assert.match(raidGuide.slots.find((entry) => entry.id === "off-hand").alternatives.find((item) => item.item === "Lei of the Lifegiver").where, /Frostwolf Clan Exalted/);
  const cfg = context.PrebisScore.config(guide);
  assert.equal(Math.round(context.PrebisScore.score(raidItems["278405"], cfg).value * 10) / 10, 46);
  assert.equal(raidItems["17067"].slot, "Off Hand");
  assert.equal(raidItems["278405"].slot, "Off Hand");
  assert.equal(raidItems["19312"].slot, "Off Hand");
});

test("trinket picks are Mindtap Talisman and Darkmoon Card: Blue Dragon, and the relic pick is Idol of Swiftness", () => {
  assert.equal(slot("trinket-1").pick.item, "Mindtap Talisman");
  assert.equal(slot("trinket-2").pick.item, "Darkmoon Card: Blue Dragon");
  assert.equal(Math.round(slot("trinket-1").alternatives[0].result.ratio * 100), 95);
  assert.equal(slot("trinket-1").alternatives[0].item.item, "Darkmoon Card: Blue Dragon");
  assert.equal(slot("trinket-2").alternatives.some((entry) => entry.item.item === "Mindtap Talisman"), false);
  const relic = slot("relic");
  assert.equal(relic.pick.item, "Idol of Swiftness");
  assert.equal(relic.empty, false);
  assert.equal(relic.alternatives[0].item.item, "Idol of the Wild Court");
  assert.equal(relic.alternatives[0].result, null);
  assert.equal(relic.summaryNotes.length, 0);
  assert.equal(relic.standing.text, "??% of raid pick");
  assert.equal(slot("off-hand").pick.item, "Premier High Warlord's Tome of Mending");
  assert.equal(slot("off-hand").empty, false);
  assert.equal(slot("off-hand").covered, false);
  assert.equal(slot("head").pick.item, "Living Crown");
});

test("decimal spell-crit lines score at 7 per 1 percent", () => {
  const score = context.PrebisScore;
  const cfg = score.config(guide);
  const one = score.score({
    stats: [],
    effects: ["Equip: Improves your chance to get a critical strike with spells by 1.0%."]
  }, cfg);
  const oneHalf = score.score({
    stats: [],
    effects: ["Equip: Improves your chance to get a critical strike by 1.5%."]
  }, cfg);
  const whole = score.score({
    stats: [],
    effects: ["Equip: Improves your chance to get a critical strike by 1%."]
  }, cfg);
  assert.equal(one.value, 7);
  assert.equal(oneHalf.value, 10.5);
  assert.equal(whole.value, 7);
  const blackthorne = raidItems["278501"];
  assert.equal(score.score(blackthorne, cfg), null);
  assert.equal(Math.round(score.statsScore(blackthorne, cfg).value * 10) / 10, 73.2);
});

test("a checked or equipped raid pick counts only toward the raid list", () => {
  const worn = raid.model(raidGuide, guide, raidItems, items, {
    equipped: [{ slot: "HEAD", item_id: 252561, name: "Living Crown" }]
  }, {});
  const head = worn.slots.find((entry) => entry.id === "head");
  assert.equal(head.status.word, "Raid BiS");
  assert.equal(worn.obtained, 1);
  const checked = raid.model(raidGuide, guide, raidItems, items, { equipped: [] }, { "warden's signet of resolve": true });
  const ring = checked.slots.find((entry) => entry.id === "ring-2");
  assert.equal(ring.status.word, "Raid BiS");
  const pre = page.summarize(guide, character, items, { "warden's signet of resolve": true });
  assert.equal(pre.slots.find((entry) => entry.id === "head").bis, "75% of BiS");
});
