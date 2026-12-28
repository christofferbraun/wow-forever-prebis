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
  const shared = [];
  raidGuide.slots.forEach((entry) => {
    [entry.pick, ...(entry.alternatives || [])].filter(Boolean).forEach((item) => {
      if (!preByName.has(item.item)) return;
      shared.push(item.item);
      if (preByName.get(item.item) === item.item_id) {
        assert.ok(["273892", "273893", "273894", "273895", "279250", "279252", "279254"].includes(String(item.item_id)), item.item);
      } else {
        assert.notEqual(preByName.get(item.item), item.item_id, item.item);
      }
    });
  });
  assert.deepEqual(shared.sort(), [
    "Elderwild Pants",
    "Elderwild Waistcord",
    "Grovekeeper Boots",
    "Grovekeeper Boots",
    "Grovekeeper Legguards",
    "Grovekeeper Legguards",
    "Grovekeeper Pauldrons",
    "Grovekeeper Pauldrons",
    "Idol of Swiftness"
  ]);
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
  assert.equal(Math.round(hood.result.ratio * 100), 84);
  assert.equal(hood.result.notes.length, 0);
  const staff = alt("main-hand", "Gallowsbough");
  assert.equal(staff.result, null);
  const matron = raidItems["278551"];
  const matronScore = score.score(matron, cfg);
  const matronFloor = score.statsScore(matron, cfg);
  assert.equal(matronScore, null);
  assert.equal(matronFloor.floor, true);
  assert.equal(Math.round(matronFloor.value * 10) / 10, 213.2);
  assert.equal(slot("main-hand").pick.item, "Taldramir, the Whispering Wood");
  assert.equal(Math.round(slot("main-hand").pickFloor.value * 10) / 10, 263.2);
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
    head: "77% of raid pick",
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
    "off-hand": ""
  };
  for (const [id, text] of Object.entries(expectPct)) {
    assert.equal(slot(id).standing.text, text, id);
  }
  function notes(id) {
    return slot(id).summaryNotes.join("|");
  }
  assert.equal(notes("head"), "Pre-raid pick scores higher");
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
  assert.equal(slot("main-hand").pick.item, "Taldramir, the Whispering Wood");
  assert.equal(slot("main-hand").standing.title, "Not priced against the bonus effect. Priced stats are at least 263.2.");
  assert.equal(slot("off-hand").pick, null);
  assert.equal(slot("shoulders").pick.item, "Shoulders of the First Priestess");
  assert.equal(slot("chest").pick.item, "Robe of Unseen Whispers");
  assert.equal(slot("ring-1").pick.item, "Astraea's Promise");
  assert.equal(slot("ring-2").pick.item, "Warden's Signet of Resolve");
  assert.equal(slot("feet").pick.item, "Footpads of the Sisterhood");
  assert.equal(slot("wrists").pick.item, "Shackles of Lost Sisters");
});

test("trinket picks stay empty, the relic pick is Idol of Swiftness, and the off hand is covered by the staff", () => {
  for (const id of ["trinket-1", "trinket-2"]) {
    assert.equal(slot(id).pick, null, id);
    assert.equal(slot(id).empty, false, id);
    assert.equal(slot(id).alternatives.length, 3, id);
    assert.equal(slot(id).alternatives[0].item.item, "Wild God's Blessing", id);
    assert.equal(slot(id).alternatives[0].result, null, id);
    assert.equal(slot(id).alternatives[1].item.item, "Inverted Stopwatch", id);
    assert.equal(slot(id).alternatives[1].result, null, id);
    assert.equal(slot(id).alternatives[2].item.item, "Shard of the Scale", id);
    assert.equal(slot(id).alternatives[2].result, null, id);
    assert.equal(slot(id).summaryNotes.length, 0, id);
    assert.equal(slot(id).standing.text, "", id);
  }
  const relic = slot("relic");
  assert.equal(relic.pick.item, "Idol of Swiftness");
  assert.equal(relic.empty, false);
  assert.equal(relic.alternatives[0].item.item, "Idol of the Wild Court");
  assert.equal(relic.alternatives[0].result, null);
  assert.equal(relic.summaryNotes.length, 0);
  assert.equal(relic.standing.text, "??% of raid pick");
  assert.equal(slot("off-hand").pick, null);
  assert.equal(slot("off-hand").empty, false);
  assert.equal(slot("off-hand").covered, false);
  assert.equal(slot("off-hand").alternatives.length, 2);
  assert.equal(slot("off-hand").alternatives[0].item.item, "Despair's End");
  assert.equal(slot("off-hand").alternatives[1].item.item, "Ancient Cornerstone Grimoire");
  assert.equal(slot("off-hand").alternatives[1].result, null);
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
    equipped: [{ slot: "HEAD", item_id: 278318, name: "Headdress of Enduring Faith" }]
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
