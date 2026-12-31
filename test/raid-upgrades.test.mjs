import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));
const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));
const character = JSON.parse(readFileSync(resolve(ROOT, "test/fixtures/character.json"), "utf8"));
const raidGuide = JSON.parse(readFileSync(resolve(ROOT, "data/raidbis.json"), "utf8"));
const raidItems = JSON.parse(readFileSync(resolve(ROOT, "data/raid-items.json"), "utf8"));

function loadPage() {
  const context = vm.createContext({ console });
  for (const file of ["assets/stats.js", "assets/score.js", "assets/app.js"]) {
    vm.runInContext(readFileSync(resolve(ROOT, file), "utf8"), context);
  }
  return context;
}

const context = loadPage();
const raid = context.PrebisRaid;
const score = context.PrebisScore;

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function byName(board, name) {
  return board.items.find((entry) => entry.item.item === name);
}

function raidByName(board, name) {
  return board.raids.find((entry) => entry.name === name);
}

test("every raid source parses to a raid and a boss, trash, or quest group", () => {
  const wheres = new Set();
  raidGuide.slots.forEach((slot) => {
    [slot.pick, ...(slot.alternatives || [])].filter(Boolean).forEach((item) => wheres.add(item.where));
  });
  const kinds = new Set();
  const raids = new Set();
  wheres.forEach((where) => {
    const source = raid.dropSource(where, raidGuide);
    assert.ok(source.raidId, where);
    assert.ok(source.raidName, where);
    assert.ok(source.boss, where);
    kinds.add(source.kind + ":" + source.boss);
    raids.add(source.raidName);
  });
  assert.equal(raid.dropSource("Elder Minderel, Hyjal Summit", raidGuide).boss, "Elder Minderel");
  assert.equal(raid.dropSource("Elder Minderel, Hyjal Summit", raidGuide).raidName, "Hyjal Summit");
  assert.equal(raid.dropSource("Council of Thorns (Lady Starsong), Hyjal Summit", raidGuide).boss, "Council of Thorns (Lady Starsong)");
  assert.equal(raid.dropSource("Tier token: Onyxia, Onyxia's Lair (Corrupted Helm of the Warden)", raidGuide).boss, "Onyxia");
  assert.equal(raid.dropSource("Tier token: Onyxia, Onyxia's Lair (Corrupted Helm of the Warden)", raidGuide).raidName, "Onyxia's Lair");
  assert.deepEqual(plain(raid.dropSource("Barrow Deeps trash", raidGuide)), {
    raidId: "barrow-deeps",
    raidName: "Barrow Deeps",
    boss: "Trash",
    bossId: "trash",
    kind: "trash"
  });
  assert.equal(raid.dropSource("Onyxia's Lair: Head of Onyxia quest reward (choice)", raidGuide).boss, "Head of Onyxia quest");
  assert.equal(raid.dropSource("Onyxia's Lair: Head of Onyxia quest reward (choice)", raidGuide).kind, "quest");
  assert.equal(raid.dropSource("Onyxia's Lair: Head of Onyxia quest reward (choice)", raidGuide).raidName, "Onyxia's Lair");
  assert.equal(raid.dropSource("Tier token (boss not yet known)", raidGuide).boss, "Boss not yet known");
  assert.equal(raid.dropSource("Tier token (boss not yet known)", raidGuide).raidName, "Source not pinned");
  assert.equal(raid.dropSource("Hyjal Summit / Barrow Deeps / Onyxia, boss not yet confirmed", raidGuide).raidName, "Several raids");
  assert.equal(raid.dropSource("Hyjal Summit / Barrow Deeps / Onyxia, boss not yet confirmed", raidGuide).boss, "Boss not yet confirmed");
  assert.equal(raid.dropSource("Valdrus Blackthorne", raidGuide).raidName, "Source not pinned");
  assert.equal(raid.dropSource("Valdrus Blackthorne", raidGuide).boss, "Valdrus Blackthorne");
  assert.equal(raid.dropSource("Elder Sendariel, Hyjal Summit; Council of Thorns on the Wowhead Hyjal loot guide", raidGuide).boss, "Elder Sendariel");
  assert.equal(raid.dropSource("Nythus the Dreambound, Hyjal Summit", raidGuide).boss, "Nythus the Dreambound");
  assert.equal(raid.dropSource("Council of Thorns, Hyjal Summit", raidGuide).boss, "Council of Thorns");
  assert.equal(raid.dropSource("Hyjal Summit trash", raidGuide).boss, "Trash");
  assert.equal(raid.dropSource("Hyjal Summit trash", raidGuide).raidName, "Hyjal Summit");
  assert.equal(raid.dropSource("Tier token: Ravus and Darlissa, Barrow Deeps (Corrupted Gloves of the Warden)", raidGuide).boss, "Ravus and Darlissa");
  assert.equal(raid.dropSource("Tier token: Sonya Darkhallow, Barrow Deeps (Corrupted Leggings of the Warden)", raidGuide).boss, "Sonya Darkhallow");
  assert.equal(raid.dropSource("The Wild King, Hyjal Summit", raidGuide).boss, "The Wild King");
  assert.equal(raid.dropSource("Umbrinoth, Barrow Deeps", raidGuide).raidName, "Barrow Deeps");
  assert.equal(raid.dropSource("Del'lynar Songwood, Barrow Deeps", raidGuide).boss, "Del'lynar Songwood");
  assert.ok(kinds.has("trash:Trash"));
  assert.ok(kinds.has("quest:Head of Onyxia quest"));
  assert.ok(raids.has("Several raids"));
  assert.ok(raids.has("Source not pinned"));
});

test("priced raid drops that beat the pre-raid slot are grouped by raid and boss", () => {
  const board = raid.upgrades(raidGuide, guide, raidItems, items, character, {});
  assert.deepEqual(plain(raid.navIds), ["raid-slots", "raid-upgrades", "raid-weights", "raid-sets", "raid-changes"]);
  assert.equal(board.total, 24);
  assert.equal(board.needed, 24);
  assert.equal(board.obtained, 0);

  const hyjal = raidByName(board, "Hyjal Summit");
  const barrow = raidByName(board, "Barrow Deeps");
  const onyxia = raidByName(board, "Onyxia's Lair");
  assert.equal(raidByName(board, "Several raids"), undefined);
  assert.equal(hyjal.total, 14);
  assert.equal(barrow.total, 6);
  assert.equal(onyxia.total, 1);
  assert.equal(raidByName(board, "Dungeon").total, 1);
  assert.equal(raidByName(board, "PvP rank").total, 2);
  assert.equal(byName(board, "Premier High Warlord's Tome of Mending").role, "pick");
  assert.equal(byName(board, "Premier High Warlord's Battle Mace").role, "alt");
  assert.equal(byName(board, "Band of Mending").source.raidName, "Dungeon");
  assert.equal(byName(board, "Lei of the Lifegiver"), undefined);
  assert.equal(onyxia.empty, false);
  assert.deepEqual(plain(hyjal.bosses.map((boss) => boss.name)), [
    "Bandalar",
    "Old Gloomlurker",
    "Gharalis the Abyssal",
    "Anara Chillwind",
    "Elder Minderel",
    "Time-Lost Battalion",
    "Sylvestris Dusksong",
    "Council of Thorns",
    "Nythus the Dreambound",
    "The Wild King",
    "Quest"
  ]);
  assert.deepEqual(
    plain(hyjal.bosses.find((boss) => boss.name === "Quest").items.map((item) => item.item.item)),
    ["Taldramir, the Whispering Wood", "Bough of the World Tree"]
  );
  assert.deepEqual(
    plain(hyjal.bosses.find((boss) => boss.name === "Elder Minderel").items.map((item) => item.item.item)),
    ["Shroud of Vitality", "Fang of the Forlorn"]
  );
  assert.deepEqual(plain(barrow.bosses.map((boss) => boss.name)), [
    "Elder Tangleclaw",
    "Khalith the Dreadspinner",
    "Umbrinoth",
    "Reputation: The Watchers Exalted",
    "Reputation: The Watchers Revered"
  ]);
  assert.deepEqual(
    plain(hyjal.bosses.find((boss) => boss.name === "Nythus the Dreambound").items.map((item) => item.item.item)),
    ["Lucid Slumber Leggings", "Twisted Bough of the World Tree"]
  );
  assert.deepEqual(
    plain(hyjal.bosses.find((boss) => boss.name === "Council of Thorns").items.map((item) => item.item.item)),
    ["Chaps of Faded Reverie"]
  );
  const cloak = byName(board, "Cloak of Wild Majesty");
  assert.equal(cloak.floor, true);
  assert.equal(cloak.role, "alt");
  assert.equal(cloak.score, 57.2);
  assert.equal(cloak.delta, 5.2);
  assert.equal(cloak.baselineName, "Hide of the Wild");
  assert.equal(cloak.source.boss, "The Wild King");
  assert.equal(cloak.source.raidName, "Hyjal Summit");
  const bough = byName(board, "Twisted Bough of the World Tree");
  assert.equal(bough.floor, true);
  assert.equal(bough.twoHand, true);
  assert.equal(bough.score, 247);
  assert.equal(bough.delta, 31.6);
  assert.equal(bough.baselineName, "Gift of the Elven Magi + Penelope's Rose");
  assert.equal(bough.source.boss, "Nythus the Dreambound");
  const heart = byName(board, "Umbrinoth's Heart");
  assert.equal(heart.role, "pick");
  assert.equal(heart.roleLabel, "#1 Raid BiS");
  assert.equal(heart.floor, false);
  assert.equal(heart.score, 74.2);
  assert.equal(heart.delta, 16.2);
  assert.equal(heart.baselineName, "Jeweled Amulet of Cainwyn");
  assert.equal(heart.source.boss, "Umbrinoth");
  assert.equal(heart.source.raidName, "Barrow Deeps");
  const matron = byName(board, "Matron's Call");
  assert.equal(matron.role, "pick");
  assert.equal(matron.roleLabel, "#1 Raid BiS");
  assert.equal(matron.floor, true);
  assert.equal(matron.score, 213.2);
  assert.equal(matron.delta, 52.8);
  assert.equal(matron.pct, 133);
  assert.equal(matron.baselineName, "Gift of the Elven Magi");
  assert.equal(matron.source.raidName, "Onyxia's Lair");
  assert.equal(matron.source.boss, "Onyxia");

  const shoulders = byName(board, "Shoulders of the First Priestess");
  assert.equal(shoulders.role, "pick");
  assert.equal(shoulders.roleLabel, "#1 Raid BiS");
  assert.equal(shoulders.delta, 9.4);
  assert.equal(shoulders.score, 70.8);
  assert.equal(shoulders.baseline, 61.4);
  assert.equal(shoulders.baselineName, "Feralheart Mantle");
  assert.equal(shoulders.pct, 115);
  assert.equal(shoulders.estimate, true);
  assert.equal(shoulders.notes[0].text, "−4-pc");
  assert.equal(shoulders.source.boss, "Anara Chillwind");

  const hands = byName(board, "Hands of the Ancestors");
  assert.equal(hands.delta, 2.6);
  assert.equal(hands.notes[0].text, "−4-pc");
  assert.equal(hands.estimate, true);
  assert.equal(hands.source.raidName, "Barrow Deeps");

  const fang = byName(board, "Fang of the Forlorn");
  assert.equal(fang.role, "alt");
  assert.equal(fang.roleLabel, "Raid upgrade");
  assert.equal(fang.floor, false);
  assert.equal(fang.twoHand, false);
  assert.equal(fang.delta, 52.2);
  assert.equal(fang.baselineName, "Gift of the Elven Magi");
  assert.equal(fang.estimate, true);
  assert.equal(fang.pct, 133);

  const staff = byName(board, "Gallowsbough");
  assert.equal(staff.role, "alt");
  assert.equal(staff.roleLabel, "Raid upgrade");
  assert.equal(staff.twoHand, true);
  assert.equal(staff.slotName, "Two-hand");
  assert.equal(staff.delta, 11.1);
  assert.equal(staff.baselineName, "Gift of the Elven Magi + Penelope's Rose");
  assert.equal(staff.pct, 105);
  assert.equal(staff.source.boss, "Khalith the Dreadspinner");

  const votive = board.items.filter((entry) => entry.item.item === "Votive Ring");
  assert.equal(votive.length, 1);
  assert.equal(votive[0].slotId, "ring-1");
  assert.equal(votive[0].role, "alt");
  const warden = byName(board, "Warden's Signet of Resolve");
  assert.equal(warden.slotId, "ring-2");
  assert.equal(warden.role, "pick");
  assert.equal(warden.score, 72);
  assert.equal(warden.source.boss, "Reputation: The Watchers Exalted");
  const taldramir = byName(board, "Taldramir, the Whispering Wood");
  assert.equal(taldramir.role, "alt");
  assert.equal(taldramir.twoHand, true);
  assert.equal(taldramir.score, 263.2);
  assert.equal(taldramir.source.boss, "Quest");
  assert.equal(votive[0].baselineName, "Band of Mending");
  assert.equal(votive[0].delta, 16);
  assert.equal(votive[0].pct, 131);
  assert.equal(warden.baselineName, "Ring of Nature's Cycles");
  assert.equal(warden.delta, 21.2);
  assert.equal(warden.pct, 142);

  const astraea = byName(board, "Astraea's Promise");
  assert.equal(astraea.slotId, "ring-1");
  assert.equal(astraea.baselineName, "Band of Mending");
  assert.equal(astraea.delta, 30.6);

  ["Headdress of Enduring Faith", "Despair's End", "Wild God's Blessing", "Moonmist Mask", "Echoesworn Brigandine", "Dragonslayer's Signet", "Ring of Feral Hunger", "Sayaadstep Sandals", "Inverted Stopwatch", "Key to the Kingdom"].forEach((name) => {
    assert.equal(byName(board, name), undefined, name);
  });

  board.items.forEach((entry) => {
    assert.ok(entry.delta > 0, entry.item.item);
    assert.ok(entry.score > entry.baseline, entry.item.item);
    assert.ok(entry.source.raidName, entry.item.item);
    assert.ok(entry.source.boss, entry.item.item);
  });
});

test("upgrade markup shows the score, the gain, the slot, and owned state", () => {
  const worn = {
    equipped: [{ slot: "MAIN_HAND", item_id: 278223, name: "Fang of the Forlorn" }]
  };
  const owned = { "shroud of vitality": true };
  const board = raid.upgrades(raidGuide, guide, raidItems, items, worn, owned);
  assert.equal(byName(board, "Fang of the Forlorn").status, "Equipped");
  assert.equal(byName(board, "Fang of the Forlorn").needed, false);
  assert.equal(byName(board, "Shroud of Vitality").status, "Owned");
  assert.equal(byName(board, "Shroud of Vitality").needed, false);
  assert.equal(board.needed, 22);
  assert.equal(raidByName(board, "Hyjal Summit").needed, 12);

  const db = { byId: new Map(), byName: new Map() };
  Object.keys(raidItems).forEach((id) => {
    db.byId.set(String(id), raidItems[id]);
    if (raidItems[id].name) db.byName.set(raidItems[id].name.toLowerCase(), raidItems[id]);
  });
  const markup = raid.upgradeMarkup(board, db, owned, {});
  assert.match(markup, /href="https:\/\/www\.wowhead\.com\/forever\/item=279487"/);
  assert.match(markup, /Shoulders of the First Priestess/);
  assert.match(markup, /ilvl 65/);
  assert.match(markup, /\+35 heal/);
  assert.match(markup, /24 Spi/);
  assert.match(markup, /\+9\.4/);
  assert.match(markup, /≈115%/);
  assert.match(markup, /#1 Raid BiS/);
  assert.match(markup, /Raid upgrade/);
  assert.match(markup, /Two-hand/);
  assert.match(markup, /Gallowsbough/);
  assert.match(markup, /Onyxia's Lair/);
  assert.match(markup, /213\.2\+/);
  assert.match(markup, /57\.2\+/);
  assert.match(markup, /247\.0\+/);
  assert.match(markup, /Bonus not priced/);
  assert.match(markup, /Matron's Call/);
  assert.match(markup, /Umbrinoth's Heart/);
  assert.match(markup, /Equipped/);
  assert.match(markup, /Owned/);
  assert.match(markup, /14 upgrades · 12 still needed/);
  assert.doesNotMatch(markup, /Headdress of Enduring Faith/);
  assert.doesNotMatch(markup, /Wild God's Blessing/);
  assert.doesNotMatch(markup, /Goballistic/);
  assert.doesNotMatch(markup, /\b(I|my|you|your)\b/i);

  const hidden = raid.upgradeMarkup(board, db, owned, { hideOwned: true });
  assert.doesNotMatch(hidden, /Fang of the Forlorn/);
  assert.doesNotMatch(hidden, /Shroud of Vitality/);
  assert.match(hidden, /Shoulders of the First Priestess/);
  assert.match(hidden, /Showing 22 of 24/);
  assert.doesNotMatch(hidden, /Sayaadstep Sandals/);
  assert.doesNotMatch(hidden, /Inverted Stopwatch/);
  assert.doesNotMatch(hidden, /Moonmist Mask/);

  const barrowOnly = raid.upgradeMarkup(board, db, owned, { raid: "barrow-deeps" });
  assert.match(barrowOnly, /Hands of the Ancestors/);
  assert.match(barrowOnly, /Gallowsbough/);
  assert.doesNotMatch(barrowOnly, /Shroud of Vitality/);
  assert.doesNotMatch(barrowOnly, /id="raid-up-onyxias-lair"/);
});

function record(name, slot, stats, effects) {
  return {
    name: name,
    quality: "Rare",
    item_level: 60,
    slot: slot,
    stats: stats,
    effects: effects || [],
    set_name: null
  };
}

test("synthetic drops cover trash, quest, several raids, two-hand, rings, and unpriced effects", () => {
  const preItems = {
    1: record("Plain Cloak", "Back", [{ type: "SPELL_HEALING_DONE", value: 10 }]),
    2: record("Plain Robe", "Chest", [{ type: "SPELL_HEALING_DONE", value: 10 }]),
    3: record("Set Mantle", "Shoulder", [{ type: "SPIRIT", value: 10 }]),
    4: record("Plain Mace", "Main Hand", [{ type: "SPELL_HEALING_DONE", value: 100 }]),
    5: record("Plain Tome", "Off Hand", [{ type: "SPELL_HEALING_DONE", value: 40 }]),
    6: record("Plain Band", "Finger", [{ type: "INTELLECT", value: 10 }]),
    7: record("Plain Loop", "Finger", [{ type: "INTELLECT", value: 8 }]),
    8: record("Plain Chain", "Neck", [{ type: "INTELLECT", value: 5 }]),
    9: record("Plain Legs", "Legs", [{ type: "SPELL_HEALING_DONE", value: 10 }])
  };
  const raidDb = {
    11: record("Trash Cloak", "Back", [{ type: "SPELL_HEALING_DONE", value: 50 }]),
    12: record("Lone Tier", "Chest", [{ type: "SPELL_HEALING_DONE", value: 40 }]),
    13: record("Mystery Robe", "Chest", [], ["Equip: You feel mysterious."]),
    14: record("Raid Mantle", "Shoulder", [{ type: "SPIRIT", value: 30 }]),
    15: record("Weak Staff", "Two-Hand", [{ type: "SPELL_HEALING_DONE", value: 100 }]),
    16: record("Strong Staff", "Two-Hand", [{ type: "SPELL_HEALING_DONE", value: 200 }]),
    17: record("Top Ring", "Finger", [{ type: "INTELLECT", value: 30 }]),
    18: record("Quest Ring", "Finger", [{ type: "INTELLECT", value: 20 }]),
    19: record("Unpinned Neck", "Neck", [{ type: "INTELLECT", value: 30 }]),
    20: record("Split Legs", "Legs", [{ type: "SPELL_HEALING_DONE", value: 40 }]),
    21: record("Sharp Dagger", "Main Hand", [{ type: "SPELL_HEALING_DONE", value: 150 }]),
    22: record("Floor Cloak", "Back", [{ type: "SPELL_HEALING_DONE", value: 80 }], ["Equip: Summons a flavor whelp."]),
    23: record("Weak Floor", "Back", [{ type: "SPELL_HEALING_DONE", value: 5 }], ["Equip: Increases your attack speed and casting speed by 1.0%."])
  };
  const pre = {
    scoring: guide.scoring,
    slots: [
      { id: "back", name: "Back", pick: { item: "Plain Cloak", item_id: 1 } },
      { id: "chest", name: "Chest", pick: { item: "Plain Robe", item_id: 2 } },
      { id: "shoulders", name: "Shoulders", pick: { item: "Set Mantle", item_id: 3 } },
      { id: "main-hand", name: "Main hand", pick: { item: "Plain Mace", item_id: 4 } },
      { id: "off-hand", name: "Off hand", pick: { item: "Plain Tome", item_id: 5 } },
      { id: "ring-1", name: "Ring 1", pick: { item: "Plain Band", item_id: 6 } },
      { id: "ring-2", name: "Ring 2", pick: { item: "Plain Loop", item_id: 7 } },
      { id: "neck", name: "Neck", pick: { item: "Plain Chain", item_id: 8 } },
      { id: "legs", name: "Legs", pick: { item: "Plain Legs", item_id: 9 } }
    ],
    sets: [{
      name: "Test Set",
      pieces: ["Set Mantle"],
      picks: ["Set Mantle"],
      bonuses: [{ count: 1, text: "+10 Spirit." }]
    }]
  };
  const raids = {
    meta: { raids: ["Hyjal Summit", "Barrow Deeps", "Onyxia's Lair"] },
    slots: [
      {
        id: "back",
        name: "Back",
        pick: { item: "Trash Cloak", item_id: 11, where: "Barrow Deeps trash", confirmed: true },
        alternatives: [
          { item: "Floor Cloak", item_id: 22, where: "Onyxia, Onyxia's Lair", confirmed: true },
          { item: "Weak Floor", item_id: 23, where: "Onyxia, Onyxia's Lair", confirmed: true }
        ]
      },
      {
        id: "chest",
        name: "Chest",
        pick: { item: "Lone Tier", item_id: 12, where: "Onyxia, Onyxia's Lair", confirmed: true },
        alternatives: [{ item: "Mystery Robe", item_id: 13, where: "Onyxia, Onyxia's Lair", confirmed: true }]
      },
      {
        id: "shoulders",
        name: "Shoulders",
        pick: { item: "Raid Mantle", item_id: 14, where: "Anara Chillwind, Hyjal Summit", confirmed: true },
        alternatives: []
      },
      {
        id: "main-hand",
        name: "Main hand",
        pick: { item: "Weak Staff", item_id: 15, where: "Khalith the Dreadspinner, Barrow Deeps", confirmed: true },
        alternatives: [
          { item: "Strong Staff", item_id: 16, where: "Elder Tangleclaw, Barrow Deeps", confirmed: true },
          { item: "Sharp Dagger", item_id: 21, where: "Sylvestris Dusksong, Hyjal Summit", confirmed: true }
        ]
      },
      {
        id: "ring-1",
        name: "Ring 1",
        pick: { item: "Top Ring", item_id: 17, where: "Bandalar, Hyjal Summit", confirmed: true },
        alternatives: [{ item: "Quest Ring", item_id: 18, where: "Onyxia's Lair: Head of Onyxia quest reward (choice)", confirmed: true }]
      },
      {
        id: "ring-2",
        name: "Ring 2",
        pick: { item: "Quest Ring", item_id: 18, where: "Onyxia's Lair: Head of Onyxia quest reward (choice)", confirmed: true },
        alternatives: []
      },
      {
        id: "neck",
        name: "Neck",
        pick: { item: "Unpinned Neck", item_id: 19, where: "Valdrus Blackthorne", confirmed: true },
        alternatives: []
      },
      {
        id: "legs",
        name: "Legs",
        pick: { item: "Split Legs", item_id: 20, where: "Hyjal Summit / Barrow Deeps / Onyxia, boss not yet confirmed", confirmed: false },
        alternatives: []
      }
    ],
    sets: [{
      name: "Raid Set",
      pieces: ["Lone Tier"],
      picks: [],
      bonuses: [{ count: 2, text: "+10 Spirit." }]
    }]
  };
  const cfg = score.config(guide);
  assert.equal(score.score(preItems[3], cfg).value, 22);
  assert.equal(score.bonusValue("+10 Spirit.", cfg).value, 22);
  assert.equal(score.score(raidDb[22], cfg), null);
  assert.equal(score.statsScore(raidDb[22], cfg).floor, true);
  assert.equal(score.statsScore(raidDb[22], cfg).value, 80);
  assert.equal(score.score(raidDb[23], cfg), null);
  assert.equal(score.statsScore(raidDb[23], cfg).value, 5);

  const board = raid.upgrades(raids, pre, raidDb, preItems, { equipped: [] }, {});
  assert.equal(byName(board, "Weak Staff"), undefined);
  assert.equal(byName(board, "Mystery Robe"), undefined);
  assert.equal(byName(board, "Weak Floor"), undefined);
  const floorCloak = byName(board, "Floor Cloak");
  assert.equal(floorCloak.floor, true);
  assert.equal(floorCloak.score, 80);
  assert.equal(floorCloak.delta, 70);
  assert.equal(floorCloak.role, "alt");
  assert.equal(floorCloak.source.boss, "Onyxia");

  const trash = byName(board, "Trash Cloak");
  assert.equal(trash.delta, 40);
  assert.equal(trash.source.raidName, "Barrow Deeps");
  assert.equal(trash.source.boss, "Trash");
  assert.equal(trash.source.kind, "trash");
  assert.equal(raidByName(board, "Barrow Deeps").bosses.map((boss) => boss.name).join("|"), "Elder Tangleclaw|Trash");
  assert.equal(
    raidByName(board, "Hyjal Summit").bosses.map((boss) => boss.name).join("|"),
    "Bandalar|Anara Chillwind|Sylvestris Dusksong"
  );
  assert.equal(
    raidByName(board, "Onyxia's Lair").bosses.map((boss) => boss.name).join("|"),
    "Onyxia|Head of Onyxia quest"
  );

  const tier = byName(board, "Lone Tier");
  assert.equal(tier.delta, 30);
  assert.equal(tier.notes.length, 0);
  assert.equal(tier.source.boss, "Onyxia");

  const mantle = byName(board, "Raid Mantle");
  assert.equal(mantle.delta, 22);
  assert.equal(mantle.score, 44);
  assert.equal(mantle.baseline, 22);
  assert.equal(mantle.notes[0].text, "−1-pc");

  const strong = byName(board, "Strong Staff");
  assert.equal(strong.twoHand, true);
  assert.equal(strong.delta, 60);
  assert.equal(strong.baselineName, "Plain Mace + Plain Tome");
  assert.equal(strong.role, "alt");

  const dagger = byName(board, "Sharp Dagger");
  assert.equal(dagger.twoHand, false);
  assert.equal(dagger.delta, 50);
  assert.equal(dagger.baselineName, "Plain Mace");

  const quest = board.items.filter((entry) => entry.item.item === "Quest Ring");
  assert.equal(quest.length, 1);
  assert.equal(quest[0].slotId, "ring-2");
  assert.equal(quest[0].role, "pick");
  assert.equal(quest[0].baselineName, "Plain Loop");
  assert.equal(quest[0].delta, 12);
  assert.equal(quest[0].source.boss, "Head of Onyxia quest");
  assert.equal(quest[0].source.kind, "quest");

  assert.equal(byName(board, "Unpinned Neck").source.raidName, "Source not pinned");
  assert.equal(byName(board, "Split Legs").source.raidName, "Several raids");
  assert.equal(byName(board, "Split Legs").source.boss, "Boss not yet confirmed");

  const db = { byId: new Map(), byName: new Map() };
  Object.keys(raidDb).forEach((id) => {
    db.byId.set(String(id), raidDb[id]);
    db.byName.set(raidDb[id].name.toLowerCase(), raidDb[id]);
  });
  const markup = raid.upgradeMarkup(board, db, {}, {});
  assert.match(markup, /Barrow Deeps/);
  assert.match(markup, />Trash</);
  assert.match(markup, /Head of Onyxia quest/);
  assert.match(markup, /Several raids/);
  assert.match(markup, /Source not pinned/);
  assert.match(markup, /Valdrus Blackthorne/);
  assert.match(markup, /Unconfirmed/);
  assert.match(markup, /href="https:\/\/www\.wowhead\.com\/forever\/item=16"/);
  assert.match(markup, /80\.0\+/);
  assert.match(markup, /Bonus not priced/);
  assert.doesNotMatch(markup, /Mystery Robe/);
  assert.doesNotMatch(markup, /Weak Floor/);
  assert.doesNotMatch(markup, /Weak Staff/);
});

test("raid bosses follow encounter order, with trash and quests after them", () => {
  function bosses(names, kind) {
    return names.map((name) => ({ name, kind: kind || "boss" }));
  }
  const barrow = raid.orderBosses("barrow-deeps", [
    ...bosses(["Umbrinoth", "Sonya Darkhallow", "Ravus & Darlissa", "Del’lynar Songwood", "Well of Sorrow"]),
    ...bosses(["Amethrax", "Broodweaver Arrax", "Khalith the Dreadspinner (and Broodweaver Arrax)", "Elder Tangleclaw", "Chillhowl"]),
    { name: "A Hidden Warden", kind: "boss" },
    { name: "Trash", kind: "trash" },
    { name: "Moss Quest", kind: "quest" },
    { name: "Boss not yet known", kind: "unknown" }
  ]);
  assert.deepEqual(barrow.map((boss) => boss.name), [
    "Chillhowl",
    "Elder Tangleclaw",
    "Broodweaver Arrax",
    "Khalith the Dreadspinner (and Broodweaver Arrax)",
    "Amethrax",
    "Well of Sorrow",
    "Del’lynar Songwood",
    "Ravus & Darlissa",
    "Sonya Darkhallow",
    "Umbrinoth",
    "A Hidden Warden",
    "Trash",
    "Moss Quest",
    "Boss not yet known"
  ]);

  const hyjal = raid.orderBosses("hyjal-summit", bosses([
    "The Wild King",
    "Nythus the Dreambound",
    "Council of Thorns (Lady Starsong)",
    "Sylvestris Dusksong",
    "Time-Lost Battalion",
    "Ancient of Decay",
    "Tracker Stillwind",
    "Elder Minderel",
    "Anara Chillwind",
    "Kathris the Haunted",
    "Gharalis the Abyssal",
    "Old Gloomlurker",
    "Bandalar"
  ]).concat([{ name: "Trash", kind: "trash" }, { name: "Unlisted Guardian", kind: "boss" }]));
  assert.deepEqual(hyjal.map((boss) => boss.name), [
    "Bandalar",
    "Old Gloomlurker",
    "Gharalis the Abyssal",
    "Kathris the Haunted",
    "Anara Chillwind",
    "Elder Minderel",
    "Tracker Stillwind",
    "Ancient of Decay",
    "Time-Lost Battalion",
    "Sylvestris Dusksong",
    "Council of Thorns (Lady Starsong)",
    "Nythus the Dreambound",
    "The Wild King",
    "Unlisted Guardian",
    "Trash"
  ]);

  const onyxia = raid.orderBosses("onyxias-lair", [
    { name: "Head of Onyxia quest", kind: "quest" },
    { name: "Onyxia.", kind: "boss" },
    { name: "Someone Else", kind: "boss" }
  ]);
  assert.deepEqual(onyxia.map((boss) => boss.name), ["Onyxia.", "Someone Else", "Head of Onyxia quest"]);
});
