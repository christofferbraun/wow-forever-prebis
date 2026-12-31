#!/usr/bin/env python3
"""Verified Dec 18, 2026 raid drops, boss sources, and base-stat floor upgrades."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAID_ITEMS = json.loads((ROOT / "data" / "raid-items.json").read_text())
RAIDBIS = json.loads((ROOT / "data" / "raidbis.json").read_text())

# Same Restoration weights as data/prebis.json. Healing is 1.
SPIRIT = 2.2
INTELLECT = 1.0
FERALHEART_4PC = 27.0


def listed(slot_id):
    slot = next(row for row in RAIDBIS["slots"] if row["id"] == slot_id)
    rows = []
    if slot.get("pick"):
        rows.append(("pick", slot["pick"]))
    for alt in slot.get("alternatives") or []:
        rows.append(("alt", alt))
    return slot, rows


def find(slot_id, name):
    _slot, rows = listed(slot_id)
    return next(row for role, row in rows if row["item"] == name), next(
        role for role, row in rows if row["item"] == name
    )


def stat(record, kind):
    return sum(row["value"] for row in record.get("stats") or [] if row["type"] == kind)


def priced_score(record):
    healing = stat(record, "SPELL_HEALING_DONE") + stat(record, "SPELL_POWER")
    return healing + stat(record, "SPIRIT") * SPIRIT + stat(record, "INTELLECT") * INTELLECT


def rounds(value):
    return round(value * 10) / 10


class RaidLootAuditTests(unittest.TestCase):
    def test_new_drops_match_the_forever_tooltips(self):
        heart = RAID_ITEMS["278913"]
        self.assertEqual(heart["name"], "Umbrinoth's Heart")
        self.assertEqual(heart["slot"], "Neck")
        self.assertEqual(heart["item_level"], 72)
        self.assertEqual(stat(heart, "SPELL_HEALING_DONE"), 40)
        self.assertEqual(stat(heart, "SPIRIT"), 11)
        self.assertEqual(stat(heart, "INTELLECT"), 10)
        self.assertEqual(heart["effects"], [])
        self.assertEqual(rounds(priced_score(heart)), 74.2)
        self.assertIn("278913", heart["source"])

        sandals = RAID_ITEMS["278556"]
        self.assertEqual(sandals["name"], "Sayaadstep Sandals")
        self.assertEqual(sandals["slot"], "Feet")
        self.assertEqual(sandals["armor_type"], "Cloth")
        self.assertEqual(sandals["armor"], 74)
        self.assertEqual(stat(sandals, "SPELL_HEALING_DONE"), 37)
        self.assertEqual(stat(sandals, "SPIRIT"), 11)
        self.assertEqual(stat(sandals, "INTELLECT"), 25)
        self.assertEqual(sandals["effects"], [])
        self.assertEqual(rounds(priced_score(sandals)), 86.2)

        bough = RAID_ITEMS["266151"]
        self.assertEqual(bough["name"], "Twisted Bough of the World Tree")
        self.assertEqual(bough["slot"], "Two-Hand")
        self.assertEqual(bough["armor_type"], "Staff")
        self.assertEqual(stat(bough, "SPELL_HEALING_DONE"), 176)
        self.assertEqual(stat(bough, "SPIRIT"), 15)
        self.assertEqual(stat(bough, "INTELLECT"), 38)
        self.assertTrue(any(line.startswith("Use:") for line in bough["effects"]))
        self.assertEqual(rounds(priced_score(bough)), 247.0)

        watch = RAID_ITEMS["278975"]
        self.assertEqual(watch["name"], "Inverted Stopwatch")
        self.assertEqual(watch["slot"], "Trinket")
        self.assertEqual(watch["stats"], [])
        self.assertEqual(priced_score(watch), 0)
        self.assertTrue(any("1.5%" in line for line in watch["effects"]))
        self.assertTrue(any(line.startswith("Use:") for line in watch["effects"]))

    def test_boss_sources(self):
        expectations = [
            ("neck", "Umbrinoth's Heart", "pick", "Umbrinoth, Barrow Deeps"),
            ("feet", "Sayaadstep Sandals", "alt", "Ravus and Darlissa, Barrow Deeps"),
            ("main-hand", "Twisted Bough of the World Tree", "alt", "Nythus the Dreambound, Hyjal Summit"),
            ("trinket-1", "Inverted Stopwatch", "alt", "Del'lynar Songwood, Barrow Deeps"),
            ("trinket-2", "Inverted Stopwatch", "alt", "Del'lynar Songwood, Barrow Deeps"),
            ("legs", "Lucid Slumber Leggings", "pick", "Nythus the Dreambound, Hyjal Summit"),
            ("legs", "Chaps of Faded Reverie", "alt", "Council of Thorns, Hyjal Summit"),
            ("hands", "Grovekeeper Handguards", "alt", "Tier token: Ravus and Darlissa, Barrow Deeps (Corrupted Gloves of the Warden)"),
            ("legs", "Grovekeeper Legguards", "alt", "Tier token: Sonya Darkhallow, Barrow Deeps (Corrupted Leggings of the Warden)"),
            ("ring-1", "Band of the Bound Wyrm", "alt", "Nythus the Dreambound, Hyjal Summit"),
            ("ring-2", "Band of the Bound Wyrm", "alt", "Nythus the Dreambound, Hyjal Summit"),
            ("main-hand", "Dream's Divide", "alt", "Hyjal Summit trash"),
            ("waist", "Springtide Sash", "alt", "Hyjal Summit trash"),
            ("feet", "Rootbinder's Boots", "alt", "Council of Thorns, Hyjal Summit"),
            ("back", "Cloak of Wild Majesty", "alt", "The Wild King, Hyjal Summit"),
            ("main-hand", "Taldramir, the Whispering Wood", "alt", "Legendary quest: chain starting from Twisted Bough of the World Tree (Nythus the Dreambound, Hyjal Summit)"),
            ("main-hand", "Matron's Call", "pick", "Onyxia, Onyxia's Lair"),
            ("head", "Living Crown", "pick", "Crafted: Leatherworking 300; pattern from Warpwood Treant, Dire Maul. Bind on equip."),
            ("off-hand", "Premier High Warlord's Tome of Mending", "pick", "PvP rank 14 (High Warlord): Sergeant Thunderhorn, Orgrimmar. Requires High Warlord."),
            ("off-hand", "Lei of the Lifegiver", "alt", "Alterac Valley reputation: Frostwolf Clan Exalted (Horde) or Stormpike Guard Exalted (Alliance). Jekyll Flandring or Thanthaldis Snowgleam."),
            ("off-hand", "Ancient Cornerstone Grimoire", "alt", "Onyxia, Onyxia's Lair"),
            ("off-hand", "Despair's End", "alt", "Nythus the Dreambound, Hyjal Summit"),
            ("trinket-1", "Mindtap Talisman", "pick", "Magister Kalendris, Dire Maul West"),
            ("trinket-2", "Darkmoon Card: Blue Dragon", "pick", "Darkmoon Faire, Beasts Deck turn-in"),
        ]
        for slot_id, name, role, where in expectations:
            row, found_role = find(slot_id, name)
            self.assertEqual(found_role, role, name)
            self.assertEqual(row["where"], where, name)
            self.assertTrue(row["confirmed"], name)
            self.assertNotIn("Several raids", row["where"])
            self.assertNotIn("boss not yet", row["where"])
            self.assertNotIn("Elder Sendariel", row["where"])

    def test_base_stat_floor_beats_prebis_only_when_the_floor_does(self):
        heart = rounds(priced_score(RAID_ITEMS["278913"]))
        sandals = rounds(priced_score(RAID_ITEMS["278556"]))
        bough = rounds(priced_score(RAID_ITEMS["266151"]))
        matron = rounds(priced_score(RAID_ITEMS["278551"]))
        cloak = rounds(priced_score(RAID_ITEMS["280205"]))
        moonmist = rounds(priced_score(RAID_ITEMS["278929"]))
        fang = rounds(priced_score(RAID_ITEMS["278223"]))

        self.assertGreater(heart, 58.0)
        self.assertEqual(find("neck", "Umbrinoth's Heart")[1], "pick")

        # Raw feet score beats Feralheart Sandals. Losing the 4-piece does not.
        self.assertGreater(sandals, 82.4)
        self.assertLess(rounds(sandals - FERALHEART_4PC), 82.4)
        self.assertEqual(find("feet", "Sayaadstep Sandals")[1], "alt")

        self.assertGreater(bough, 215.4)
        self.assertTrue(any(line.startswith("Use:") for line in RAID_ITEMS["266151"]["effects"]))

        self.assertGreater(matron, 160.4)
        self.assertGreater(matron, fang)
        self.assertEqual(find("main-hand", "Taldramir, the Whispering Wood")[1], "alt")
        self.assertEqual(find("main-hand", "Matron's Call")[1], "pick")
        self.assertEqual(find("off-hand", "Premier High Warlord's Tome of Mending")[1], "pick")
        self.assertEqual(find("off-hand", "Lei of the Lifegiver")[1], "alt")
        self.assertEqual(find("off-hand", "Ancient Cornerstone Grimoire")[1], "alt")
        self.assertEqual(find("off-hand", "Despair's End")[1], "alt")
        self.assertEqual(find("head", "Living Crown")[1], "pick")
        self.assertEqual(find("main-hand", "Fang of the Forlorn")[1], "alt")
        self.assertTrue(any("Whelpling" in line for line in RAID_ITEMS["278551"]["effects"]))

        self.assertGreater(cloak, 52.0)
        self.assertEqual(find("back", "Cloak of Wild Majesty")[1], "alt")
        self.assertEqual(find("back", "Shroud of Vitality")[1], "pick")
        self.assertTrue(any("casting speed" in line for line in RAID_ITEMS["280205"]["effects"]))

        # Priced stats do not beat the pre-raid helm, so the threat line must not count as a guaranteed upgrade.
        self.assertLess(moonmist, 121.8)
        self.assertTrue(any("threat" in line.lower() for line in RAID_ITEMS["278929"]["effects"]))

        # Haste with no priced stats is not a guaranteed stat upgrade.
        self.assertEqual(priced_score(RAID_ITEMS["278975"]), 0)
        self.assertEqual(find("trinket-1", "Inverted Stopwatch")[1], "alt")
        self.assertEqual(next(row for row in RAIDBIS["slots"] if row["id"] == "trinket-1")["pick"]["item"], "Mindtap Talisman")
        lei = RAID_ITEMS["19312"]
        self.assertEqual(lei["name"], "Lei of the Lifegiver")
        self.assertEqual(lei["item_level"], 60)
        self.assertEqual(stat(lei, "SPELL_HEALING_DONE"), 37)
        self.assertEqual(stat(lei, "MANA_REGEN"), 5)
        self.assertEqual(stat(lei, "STAMINA"), 11)


if __name__ == "__main__":
    unittest.main()
