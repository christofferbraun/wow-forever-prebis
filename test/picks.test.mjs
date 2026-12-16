import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { pickViolations, scoreGuide, validate } from "../scripts/refresh.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const guide = JSON.parse(readFileSync(resolve(ROOT, "data/prebis.json"), "utf8"));
const items = JSON.parse(readFileSync(resolve(ROOT, "data/items.json"), "utf8"));

function loadScore() {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(resolve(ROOT, "assets/score.js"), "utf8"), context);
  return context.PrebisScore;
}

const score = loadScore();

function slot(guideData, id) {
  return guideData.slots.find((entry) => entry.id === id);
}

test("every pick is the top score after set bonuses, including rings and trinkets", () => {
  assert.deepEqual(pickViolations(guide, items, score), []);
  const errors = validate(guide, items);
  assert.deepEqual(errors.filter((error) => /outscores|next score that can be worn/.test(error)), []);
});

test("ring and trinket picks are the top two scores", () => {
  assert.equal(slot(guide, "ring-1").pick.item, "Band of Mending");
  assert.equal(slot(guide, "ring-2").pick.item, "Ring of Nature's Cycles");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "ring-1").pick, "Band of Mending");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "ring-2").pick, "Ring of Nature's Cycles");

  const trinket1 = slot(guide, "trinket-1");
  const trinket2 = slot(guide, "trinket-2");
  assert.equal(trinket1.pick.item, "Mindtap Talisman");
  assert.equal(trinket2.pick.item, "Darkmoon Card: Blue Dragon");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "trinket-1").pick, "Mindtap Talisman");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "trinket-2").pick, "Darkmoon Card: Blue Dragon");

  const cfg = score.config(guide);
  const byId = new Map(Object.entries(items));
  function value(id) {
    return score.score(byId.get(String(id)), cfg).value;
  }
  const mind = value(18371);
  const blue = value(19288);
  const second = value(11819);
  assert.ok(blue < mind);
  assert.ok(second < blue);
  assert.equal(Math.round(mind * 10) / 10, 69.7);
  assert.equal(Math.round(blue * 10) / 10, 66.5);
  assert.equal(Math.round(second * 10) / 10, 43.4);
  assert.ok(Math.round((blue / mind) * 100) <= 100);
  assert.ok(Math.round((second / mind) * 100) <= 100);
  assert.ok(Math.round((second / blue) * 100) <= 100);
});

test("validation fails when trinket 2 is a lower score than an unpicked alternative", () => {
  const broken = structuredClone(guide);
  const trinket1 = slot(broken, "trinket-1");
  const trinket2 = slot(broken, "trinket-2");
  const second = trinket1.alternatives.find((item) => item.item === "Second Wind");
  const blue = trinket2.pick;
  trinket2.pick = structuredClone(second);
  trinket2.alternatives = trinket2.alternatives.map((item) => (item.item === "Second Wind" ? blue : item));
  const found = pickViolations(broken, items, score);
  assert.equal(found.length, 1);
  assert.equal(found[0].slot_id, "trinket-2");
  assert.equal(found[0].item, "Darkmoon Card: Blue Dragon");
  assert.equal(found[0].pick, "Second Wind");
  assert.match(found[0].message, /Darkmoon Card: Blue Dragon outscores Second Wind/);
  const errors = validate(broken, items);
  assert.ok(errors.some((error) => /Darkmoon Card: Blue Dragon outscores Second Wind/.test(error)));
});

test("Leggings of Arcana makes four Feralheart pieces the armor pick", () => {
  assert.equal(guide.scoring.set_tie_margin, 2);
  assert.equal(guide.scoring.weights.healing, 1);
  assert.equal(guide.scoring.weights.spirit, 2.2);
  assert.equal(guide.scoring.weights.intellect, 1);
  assert.equal(guide.scoring.weights.mp5, 2.7);
  assert.equal(guide.scoring.weights.crit_pct, 7);
  assert.equal(slot(guide, "legs").pick.item, "Leggings of Arcana");
  assert.equal(slot(guide, "legs").pick.item_id, 12756);
  assert.equal(slot(guide, "waist").pick.item, "Sash of Mercy");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "legs").pick, "Leggings of Arcana");
  assert.equal(guide.at_a_glance.find((row) => row.slot_id === "waist").pick, "Sash of Mercy");
  const feral = guide.sets.find((set) => set.name === "Feralheart Raiment");
  assert.deepEqual(feral.picks, [
    "Feralheart Mantle",
    "Feralheart Bindings",
    "Feralheart Gauntlets",
    "Feralheart Sandals",
  ]);
  const arcana = score.score(items["12756"], score.config(guide));
  assert.equal(Math.round(arcana.value * 10) / 10, 104.2);
  assert.equal(arcana.estimate, false);

  const report = scoreGuide(guide, items, score);
  assert.equal(report.armor.current_total, 732.6);
  assert.equal(report.armor.best_total, 732.6);
  assert.deepEqual(report.armor.current, [
    "Living Crown",
    "Feralheart Mantle",
    "Embrace of the Wind Serpent",
    "Feralheart Bindings",
    "Feralheart Gauntlets",
    "Sash of Mercy",
    "Leggings of Arcana",
    "Feralheart Sandals",
  ]);
  assert.deepEqual(report.flips.filter((flip) => flip.kind === "armor_set"), []);
});

test("the set tie margin keeps six Feralheart pieces over a 1.2-point near-tie without Leggings of Arcana", () => {
  const without = structuredClone(guide);
  const legs = slot(without, "legs");
  const pants = legs.alternatives.find((item) => item.item === "Feralheart Pants");
  legs.pick = structuredClone(pants);
  legs.alternatives = legs.alternatives.filter((item) => item.item !== "Feralheart Pants");
  const waist = slot(without, "waist");
  const cord = waist.alternatives.find((item) => item.item === "Feralheart Cord");
  const sash = structuredClone(waist.pick);
  waist.pick = structuredClone(cord);
  waist.alternatives = [sash, ...waist.alternatives.filter((item) => item.item !== "Feralheart Cord")];

  const report = scoreGuide(without, items, score);
  assert.equal(report.armor.current_total, 723.4);
  assert.equal(report.armor.best_total, 723.4);
  assert.equal(report.armor.current[1], "Feralheart Mantle");
  assert.equal(report.armor.current[5], "Feralheart Cord");
  assert.deepEqual(report.flips.filter((flip) => flip.kind === "armor_set"), []);

  without.scoring.set_tie_margin = 0;
  const raw = scoreGuide(without, items, score);
  assert.equal(raw.armor.current_total, 723.4);
  assert.equal(raw.armor.best_total, 724.6);
  assert.equal(raw.armor.best[1], "Grovekeeper Pauldrons");
  assert.equal(raw.armor.best[5], "Sash of Mercy");
  assert.equal(raw.flips.filter((flip) => flip.kind === "armor_set").length, 1);
});

test("a single-slot pick fails validation when an alternative scores higher", () => {
  const broken = structuredClone(guide);
  const head = slot(broken, "head");
  const alt = head.alternatives.find((item) => item.item === "Bad Hat");
  const pick = head.pick;
  head.pick = structuredClone(alt);
  head.alternatives = [pick, ...head.alternatives.filter((item) => item.item !== "Bad Hat")];
  const found = pickViolations(broken, items, score);
  assert.ok(found.some((row) => row.slot_id === "head" && row.item === "Living Crown" && row.pick === "Bad Hat"));
});

test("a higher raw item does not outscore a set pick after the lost bonus", () => {
  const wrists = structuredClone(guide);
  wrists.slots = wrists.slots.filter((entry) => entry.id === "wrists");
  assert.deepEqual(pickViolations(wrists, items, score), []);
});

test("an unscored slot keeps the guide order", () => {
  const relic = structuredClone(guide);
  relic.slots = relic.slots.filter((entry) => entry.id === "relic");
  assert.deepEqual(pickViolations(relic, items, score), []);
});

test("a group takes the top scores that can be worn together", () => {
  function row(name, unique) {
    return {
      item: name,
      where: "",
      notes: unique ? "Unique-Equipped: Pair (1)" : null,
      item_id: null,
    };
  }
  function group(secondName) {
    const alpha = row("Alpha", true);
    const beta = row("Beta", true);
    const gamma = row("Gamma", false);
    const pool = [alpha, beta, gamma];
    const second = pool.find((item) => item.item === secondName);
    return {
      scoring: guide.scoring,
      sets: [],
      slots: [
        { id: "trinket-1", name: "Trinket 1", group: "trinkets", table: true, pick: alpha, alternatives: pool.filter((item) => item !== alpha) },
        { id: "trinket-2", name: "Trinket 2", group: "trinkets", table: false, pick: second, alternatives: pool.filter((item) => item !== second) },
      ],
    };
  }
  const db = {
    alpha: { name: "Alpha", stats: [{ type: "SPELL_HEALING_DONE", value: 100 }], effects: [] },
    beta: { name: "Beta", stats: [{ type: "SPELL_HEALING_DONE", value: 80 }], effects: [] },
    gamma: { name: "Gamma", stats: [{ type: "SPELL_HEALING_DONE", value: 50 }], effects: [] },
  };
  const illegal = pickViolations(group("Beta"), db, score);
  assert.equal(illegal.length, 1);
  assert.equal(illegal[0].item, "Gamma");
  assert.equal(illegal[0].pick, "Beta");
  assert.match(illegal[0].message, /conflicts with a higher pick/);
  assert.deepEqual(pickViolations(group("Gamma"), db, score), []);
});
