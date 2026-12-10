#!/usr/bin/env python3
"""Enchant parsing for scripts/sync_character.py."""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("sync_character", ROOT / "scripts" / "sync_character.py")
sync = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(sync)


def item(slot: str, item_id: int, name: str, enchantments=None) -> dict:
    entry = {
        "slot": {"type": slot, "name": slot},
        "item": {"id": item_id},
        "name": name,
        "quality": {"type": "RARE"},
    }
    if enchantments is not None:
        entry["enchantments"] = enchantments
    return entry


CHEST = {
    "display_string": "Enchanted: Intellect +10",
    "enchantment_id": 1893,
    "enchantment_slot": {"id": 0, "type": "PERMANENT"},
    "source_item": {
        "name": "Enchant Chest - Major Intellect",
        "id": 273560,
        "key": {"href": "https://example.invalid/item/273560"},
    },
}

OIL = {
    "display_string": "Enchanted: Minor Mana Oil",
    "enchantment_id": 2624,
    "enchantment_slot": {"id": 1, "type": "TEMPORARY"},
    "source_item": {"name": "Minor Mana Oil", "id": 20745},
}


class EnchantFromTests(unittest.TestCase):
    def test_permanent_enchant_keeps_id_name_and_display(self):
        record = sync.enchant_from(item("CHEST", 13346, "Robes of the Exalted", [CHEST]))
        self.assertEqual(
            record,
            {
                "id": 1893,
                "name": "Enchant Chest - Major Intellect",
                "display": "Enchanted: Intellect +10",
            },
        )
        self.assertNotIn("href", str(record))
        self.assertNotIn("example.invalid", str(record))

    def test_permanent_wins_over_an_earlier_temporary(self):
        record = sync.enchant_from(item("MAIN_HAND", 1, "Rod", [OIL, CHEST]))
        self.assertEqual(record["id"], 1893)
        self.assertEqual(record["name"], "Enchant Chest - Major Intellect")

    def test_temporary_is_kept_when_it_is_the_only_enchant(self):
        record = sync.enchant_from(item("MAIN_HAND", 1, "Rod", [OIL]))
        self.assertEqual(record["name"], "Minor Mana Oil")
        self.assertEqual(record["id"], 2624)

    def test_missing_source_name_stays_null(self):
        raw = {
            "display_string": "Enchanted: Intellect +10",
            "enchantment_id": 1893,
            "enchantment_slot": {"id": 0, "type": "PERMANENT"},
        }
        record = sync.enchant_from(item("CHEST", 1, "Robes", [raw]))
        self.assertEqual(record["name"], None)
        self.assertEqual(record["display"], "Enchanted: Intellect +10")

    def test_absent_empty_and_junk_enchantments_are_not_enchanted(self):
        self.assertIsNone(sync.enchant_from(item("HEAD", 1, "Hat")))
        self.assertIsNone(sync.enchant_from(item("HEAD", 1, "Hat", [])))
        self.assertIsNone(sync.enchant_from(item("HEAD", 1, "Hat", ["nope", {"display_string": "  "}])))

    def test_equipped_rows_always_include_enchant(self):
        rows = sync.equipped_from(
            {
                "equipped_items": [
                    item("FEET", 22247, "Faith Healer's Boots", []),
                    item("CHEST", 13346, "Robes of the Exalted", [CHEST]),
                    item("HEAD", 260212, "Bad Hat"),
                ]
            }
        )
        self.assertEqual([row["slot"] for row in rows], ["HEAD", "CHEST", "FEET"])
        by_slot = {row["slot"]: row["enchant"] for row in rows}
        self.assertIsNone(by_slot["HEAD"])
        self.assertIsNone(by_slot["FEET"])
        self.assertEqual(by_slot["CHEST"]["id"], 1893)

    def test_snapshot_commits_an_enchant_change_and_ignores_the_clock(self):
        gear = sync.equipped_from({"equipped_items": [item("CHEST", 13346, "Robes of the Exalted", [CHEST])]})
        bare = sync.equipped_from({"equipped_items": [item("CHEST", 13346, "Robes of the Exalted")]})
        with_enchant = {"level": 60, "specs": [], "equipped": gear, "synced_at": "a", "last_login": 1}
        without = {"level": 60, "specs": [], "equipped": bare, "synced_at": "b", "last_login": 2}
        self.assertNotEqual(sync.snapshot(with_enchant), sync.snapshot(without))
        later = dict(with_enchant, synced_at="c", last_login=9)
        self.assertEqual(sync.snapshot(with_enchant), sync.snapshot(later))


if __name__ == "__main__":
    unittest.main()
