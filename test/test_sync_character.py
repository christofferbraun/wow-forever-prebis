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


def row(slot, item_id, name, enchant=None):
    return {
        "slot": slot,
        "item_id": item_id,
        "name": name,
        "quality": "RARE",
        "enchant": enchant,
    }


def document(rows):
    return {"level": 60, "specs": [], "equipped": rows, "synced_at": "old", "last_login": 1}


def scores_for(table):
    def score_entries(_rows):
        return table

    return score_entries


class TrinketRuleTests(unittest.TestCase):
    def test_a_lower_pair_keeps_recorded_trinkets_and_still_updates_other_slots(self):
        enchant = {"id": 1893, "name": "Enchant Chest - Major Intellect", "display": "Enchanted: Intellect +10"}
        old = document(
            [
                row("CHEST", 13346, "Robes of the Exalted", enchant),
                row("TRINKET_1", 1, "Healing One"),
                row("TRINKET_2", 2, "Healing Two"),
                row("MAIN_HAND", 18311, "Quel'dorai Channeling Rod"),
            ]
        )
        new = document(
            [
                row("MAIN_HAND", 18491, "Lorespinner"),
                row("OFF_HAND", 15805, "Penelope's Rose"),
                row("TRINKET_1", 3, "The Desert Rose"),
                row("TRINKET_2", 4, "Carrot on a Stick"),
                row("CHEST", 13346, "Robes of the Exalted", enchant),
                row("SHIRT", 9, "Shirt"),
            ]
        )
        new["synced_at"] = "new"
        table = {
            ("id", 1): (30.0, False),
            ("id", 2): (30.0, False),
            ("id", 3): (1.0, False),
            ("id", 4): (1.0, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Healing One")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Healing Two")
        self.assertEqual(by_slot["CHEST"]["enchant"], enchant)
        self.assertEqual(by_slot["SHIRT"]["name"], "Shirt")
        self.assertEqual([entry["slot"] for entry in resolved["equipped"]], ["CHEST", "TRINKET_1", "TRINKET_2", "MAIN_HAND", "OFF_HAND", "SHIRT"])
        self.assertIn("scores lower", note)
        self.assertEqual(sync.snapshot(resolved)["equipped"][1]["name"], "Healing One")

    def test_a_higher_pair_sum_replaces_both_slots_even_when_one_slot_is_lower(self):
        old = document([row("TRINKET_1", 1, "Thirty"), row("TRINKET_2", 2, "Thirty Two")])
        new = document(
            [
                row("TRINKET_1", 3, "Fifty", {"id": 1, "name": "Oil", "display": "Enchanted: Minor Mana Oil"}),
                row("TRINKET_2", 4, "Fifteen"),
            ]
        )
        table = {
            ("id", 1): (30.0, False),
            ("id", 2): (30.0, False),
            ("id", 3): (50.0, False),
            ("id", 4): (15.0, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Fifty")
        self.assertEqual(by_slot["TRINKET_1"]["enchant"]["name"], "Oil")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Fifteen")
        self.assertIn("Recording equipped", note)

    def test_an_equal_pair_sum_records_the_equipped_copy(self):
        old = document([row("TRINKET_1", 1, "Ten"), row("TRINKET_2", 2, "Ten Two")])
        new = document([row("TRINKET_1", 3, "Fifteen"), row("TRINKET_2", 4, "Five")])
        table = {
            ("id", 1): (10.0, False),
            ("id", 2): (10.0, False),
            ("id", 3): (15.0, False),
            ("id", 4): (5.0, False),
        }
        resolved, _note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Fifteen")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Five")

    def test_the_same_items_record_a_slot_swap_and_a_new_enchant_without_scoring(self):
        enchant = {"id": 2624, "name": "Minor Mana Oil", "display": "Enchanted: Minor Mana Oil"}
        old = document([row("TRINKET_1", 1, "Alpha"), row("TRINKET_2", 2, "Beta")])
        new = document([row("TRINKET_1", 2, "Beta"), row("TRINKET_2", 1, "Alpha", enchant)])

        def explode(_rows):
            raise AssertionError("identical trinkets do not need a score")

        resolved, note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Beta")
        self.assertEqual(by_slot["TRINKET_2"]["enchant"], enchant)
        self.assertIn("match the recorded pair", note)

    def test_an_unscored_new_trinket_keeps_the_recorded_pair_even_if_the_other_is_better(self):
        old = document([row("TRINKET_1", 1, "Ten"), row("TRINKET_2", 2, "Ten Two")])
        new = document([row("TRINKET_1", 3, "Hundred"), row("TRINKET_2", 4, "Unknown")])
        table = {
            ("id", 1): (10.0, False),
            ("id", 2): (10.0, False),
            ("id", 3): (100.0, False),
            ("id", 4): (None, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Ten")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Ten Two")
        self.assertIn("??%", note)
        self.assertIn("Unknown (??%)", note)

    def test_a_shared_unscored_trinket_does_not_block_a_better_second_slot(self):
        old = document([row("TRINKET_1", 1, "Unknown"), row("TRINKET_2", 2, "Mindtap")])
        new = document([row("TRINKET_2", 1, "Unknown"), row("TRINKET_1", 3, "Second Wind")])
        table = {
            ("id", 1): (None, False),
            ("id", 2): (24.1, True),
            ("id", 3): (26.4, True),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Second Wind")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Unknown")
        self.assertIn("Recording equipped", note)

    def test_replacing_an_unscored_recorded_trinket_is_not_clearly_as_good(self):
        old = document([row("TRINKET_1", 1, "Unknown Old"), row("TRINKET_2", 2, "Mindtap")])
        new = document([row("TRINKET_1", 3, "Unknown New"), row("TRINKET_2", 4, "Big")])
        table = {
            ("id", 1): (None, False),
            ("id", 2): (24.1, True),
            ("id", 3): (None, False),
            ("id", 4): (80.0, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Unknown Old")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Mindtap")
        self.assertIn("not clearly as good", note)

    def test_dropping_a_scored_trinket_for_an_empty_slot_keeps_it(self):
        old = document([row("TRINKET_1", 1, "Mindtap"), row("TRINKET_2", 2, "Second")])
        new = document([row("TRINKET_1", 1, "Mindtap")])
        table = {("id", 1): (24.1, True), ("id", 2): (26.4, True)}
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        slots = [entry["slot"] for entry in resolved["equipped"]]
        self.assertEqual(slots, ["TRINKET_1", "TRINKET_2"])
        self.assertIn("scores lower", note)

    def test_no_recorded_trinkets_accepts_an_unscored_pair_without_scoring(self):
        old = document([row("MAIN_HAND", 1, "Staff")])
        new = document([row("MAIN_HAND", 1, "Staff"), row("TRINKET_1", 9, "Carrot on a Stick")])

        def explode(_rows):
            raise AssertionError("an empty trinket pair is not protected")

        resolved, note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Carrot on a Stick")
        self.assertIn("No trinkets were recorded", note)

    def test_a_scoring_failure_keeps_recorded_gear_and_accepts_an_empty_slot(self):
        old = document([row("TRINKET_1", 1, "Keep"), row("MAIN_HAND", 1, "Old")])
        new = document([
            row("TRINKET_1", 2, "New"),
            row("MAIN_HAND", 3, "New Weapon"),
            row("FEET", 9, "New Boots"),
        ])

        def explode(_rows):
            raise RuntimeError("node missing")

        resolved, note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Keep")
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Old")
        self.assertEqual(by_slot["FEET"]["name"], "New Boots")
        self.assertIn("node missing", note)

    def test_names_match_when_the_profile_has_no_item_id(self):
        old = document([row("TRINKET_1", None, "Mindtap Talisman"), row("TRINKET_2", None, "Second Wind")])
        new = document([row("TRINKET_1", None, "second   wind"), row("TRINKET_2", None, "Mindtap Talisman")])
        resolved, note = sync.resolve_document(old, new, lambda _rows: (_ for _ in ()).throw(AssertionError("same names")))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["name"], "second   wind")
        self.assertIn("match the recorded pair", note)


class SiteTrinketScoreTests(unittest.TestCase):
    def test_mindtap_and_the_travel_trinkets(self):
        scored = sync.score_with_node(
            [
                {"item_id": 18371, "name": "Mindtap Talisman"},
                {"item_id": 276744, "name": "Zarla's Snack Pouch"},
                {"item_id": 274648, "name": "The Desert Rose"},
                {"item_id": 11122, "name": "Carrot on a Stick"},
            ]
        )
        value, estimate = scored[("id", 18371)]
        self.assertTrue(estimate)
        self.assertAlmostEqual(value, 69.65, places=6)
        self.assertEqual(scored[("id", 276744)], (None, False))
        self.assertEqual(scored[("id", 274648)], (None, False))
        self.assertEqual(scored[("id", 11122)], (None, False))

    def test_travel_tooltips_stay_unscored_and_todays_pair_is_kept(self):
        records = {
            "274648": {
                "name": "The Desert Rose",
                "stats": [],
                "effects": ["Equip: Increases mount speed by 7% in Desert areas."],
            },
            "11122": {
                "name": "Carrot on a Stick",
                "stats": [],
                "effects": ["Equip: Increases mount speed by 3%."],
            },
            "276744": {
                "name": "Zarla's Snack Pouch",
                "stats": [{"type": "NATURE_RESISTANCE", "value": 13}],
                "effects": [
                    "Equip: Increases damage and healing done by magical spells and effects by up to 11.",
                    "Use: Calls forth a Black Dragon Whelp to protect you in battle for a short period of time. (15 Min Cooldown)",
                ],
            },
            "900001": {
                "name": "Zarla healing only",
                "stats": [],
                "effects": ["Equip: Increases damage and healing done by magical spells and effects by up to 11."],
            },
        }
        scored = sync.score_with_node(
            [
                {"item_id": 274648, "name": "The Desert Rose"},
                {"item_id": 11122, "name": "Carrot on a Stick"},
                {"item_id": 276744, "name": "Zarla's Snack Pouch"},
                {"item_id": 900001, "name": "Zarla healing only"},
            ],
            records,
        )
        self.assertEqual(scored[("id", 274648)][0], None)
        self.assertEqual(scored[("id", 11122)][0], None)
        self.assertEqual(scored[("id", 276744)][0], None)
        self.assertAlmostEqual(scored[("id", 900001)][0], 11.0, places=6)

        old = document(
            [
                row("TRINKET_1", 276744, "Zarla's Snack Pouch"),
                row("TRINKET_2", 18371, "Mindtap Talisman"),
                row("MAIN_HAND", 18311, "Quel'dorai Channeling Rod"),
            ]
        )
        new = document(
            [
                row("TRINKET_1", 274648, "The Desert Rose"),
                row("TRINKET_2", 11122, "Carrot on a Stick"),
                row("MAIN_HAND", 18491, "Lorespinner"),
                row("OFF_HAND", 15805, "Penelope's Rose"),
            ]
        )
        resolved, note = sync.resolve_document(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["item_id"], 276744)
        self.assertEqual(by_slot["TRINKET_2"]["item_id"], 18371)
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertIn("Mindtap Talisman (≈69.7)", note)
        self.assertIn("Zarla's Snack Pouch (??%)", note)
        self.assertIn("The Desert Rose (??%)", note)
        self.assertIn("Carrot on a Stick (??%)", note)
        self.assertIn("Keeping recorded", note)


class ListedTrinketUpgradeTests(unittest.TestCase):
    def test_serenity_field_is_listed_and_zarla_is_not(self):
        listed = sync.listed_trinket_keys()
        self.assertIn(("id", 272439), listed)
        self.assertIn(("id", 18371), listed)
        self.assertNotIn(("id", 276744), listed)
        self.assertNotIn(("id", 11122), listed)
        self.assertNotIn(("id", 274648), listed)

    def test_an_unlisted_unscored_trinket_is_replaced_by_a_listed_scored_one(self):
        old = document(
            [
                row("TRINKET_1", 276744, "Zarla's Snack Pouch"),
                row("TRINKET_2", 18371, "Mindtap Talisman"),
                row("MAIN_HAND", 18491, "Lorespinner"),
            ]
        )
        new = document(
            [
                row("TRINKET_1", 272439, "Serenity Field"),
                row("TRINKET_2", 18371, "Mindtap Talisman"),
                row("MAIN_HAND", 18491, "Lorespinner"),
                row("OFF_HAND", 15805, "Penelope's Rose"),
            ]
        )
        resolved, note = sync.resolve_document(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["TRINKET_1"]["item_id"], 272439)
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Serenity Field")
        self.assertEqual(by_slot["TRINKET_2"]["item_id"], 18371)
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertIn("unlisted", note)
        self.assertIn("Serenity Field", note)
        self.assertIn("Recording equipped", note)

    def test_a_listed_unscored_trinket_is_not_replaced(self):
        listed = {("id", 1713), ("id", 272439), ("id", 2)}
        old = document([row("TRINKET_1", 1713, "Ankh of Life"), row("TRINKET_2", 2, "Kept")])
        new = document([row("TRINKET_1", 272439, "Serenity Field"), row("TRINKET_2", 2, "Kept")])
        table = {("id", 1713): (None, False), ("id", 2): (20.0, False), ("id", 272439): (31.6, True)}
        verdict = sync._pair_verdict(
            sync.trinket_entries(old),
            sync.trinket_entries(new),
            table,
            listed,
        )
        self.assertEqual(verdict, "unscored")

    def test_movement_trinkets_do_not_replace_a_scored_or_listed_pair(self):
        listed = {("id", 18371), ("id", 272439)}
        old = document(
            [row("TRINKET_1", 276744, "Zarla's Snack Pouch"), row("TRINKET_2", 18371, "Mindtap Talisman")]
        )
        new = document(
            [row("TRINKET_1", 274648, "The Desert Rose"), row("TRINKET_2", 11122, "Carrot on a Stick")]
        )
        table = {
            ("id", 276744): (None, False),
            ("id", 18371): (24.1, True),
            ("id", 274648): (None, False),
            ("id", 11122): (None, False),
        }
        verdict = sync._pair_verdict(
            sync.trinket_entries(old),
            sync.trinket_entries(new),
            table,
            listed,
        )
        self.assertEqual(verdict, "unscored")

    def test_an_off_list_score_does_not_replace_an_unlisted_unscored_trinket(self):
        listed = {("id", 272439)}
        old = document([row("TRINKET_1", 276744, "Zarla's Snack Pouch")])
        new = document([row("TRINKET_1", 50, "Odd Stat Stick")])
        table = {("id", 276744): (None, False), ("id", 50): (40.0, False)}
        verdict = sync._pair_verdict(
            sync.trinket_entries(old),
            sync.trinket_entries(new),
            table,
            listed,
        )
        self.assertEqual(verdict, "unscored")

    def test_a_scored_recorded_trinket_is_not_traded_for_a_worse_one(self):
        listed = {("id", 272439), ("id", 11819), ("id", 18371)}
        old = document(
            [row("TRINKET_1", 276744, "Zarla's Snack Pouch"), row("TRINKET_2", 18371, "Mindtap Talisman")]
        )
        new = document([row("TRINKET_1", 272439, "Serenity Field"), row("TRINKET_2", 11819, "Second Wind")])
        table = {
            ("id", 276744): (None, False),
            ("id", 18371): (30.0, True),
            ("id", 272439): (12.0, True),
            ("id", 11819): (10.0, True),
        }
        verdict = sync._pair_verdict(
            sync.trinket_entries(old),
            sync.trinket_entries(new),
            table,
            listed,
        )
        self.assertEqual(verdict, "unscored")

    def test_two_unlisted_unscored_trinkets_can_both_become_listed_scored_ones(self):
        listed = {("id", 272439), ("id", 11819)}
        old = document(
            [row("TRINKET_1", 276744, "Zarla's Snack Pouch"), row("TRINKET_2", 11122, "Carrot on a Stick")]
        )
        new = document([row("TRINKET_1", 272439, "Serenity Field"), row("TRINKET_2", 11819, "Second Wind")])
        table = {
            ("id", 276744): (None, False),
            ("id", 11122): (None, False),
            ("id", 272439): (31.6, True),
            ("id", 11819): (26.4, True),
        }
        verdict = sync._pair_verdict(
            sync.trinket_entries(old),
            sync.trinket_entries(new),
            table,
            listed,
        )
        self.assertEqual(verdict, "listed-replace")


def trees(*pairs):
    return [{"name": name, "points": points} for name, points in pairs]


def spec_groups(active_trees, inactive_trees=None):
    groups = [{"active": True, "trees": active_trees}]
    if inactive_trees is not None:
        groups.append({"active": False, "trees": inactive_trees})
    return groups


class BalanceSkipTests(unittest.TestCase):
    def test_the_active_tree_with_the_most_points_names_the_spec(self):
        balance = spec_groups(trees(("Balance", 38), ("Restoration", 13)), trees(("Balance", 11), ("Restoration", 40)))
        resto = spec_groups(trees(("Balance", 11), ("Restoration", 40)), trees(("Balance", 38), ("Restoration", 13)))
        self.assertEqual(sync.primary_tree_name(balance), "Balance")
        self.assertTrue(sync.balance_active(balance))
        self.assertEqual(sync.primary_tree_name(resto), "Restoration")
        self.assertFalse(sync.balance_active(resto))
        self.assertFalse(sync.balance_active(spec_groups(trees(("Feral Combat", 40), ("Restoration", 11)))))
        self.assertIsNone(sync.primary_tree_name(spec_groups(trees(("Balance", 20), ("Restoration", 20)))))
        self.assertFalse(sync.balance_active([{"active": False, "trees": trees(("Balance", 51))}]))
        self.assertFalse(sync.balance_active(None))

    def test_balance_keeps_recorded_gear_enchants_and_does_not_score_trinkets(self):
        enchant = {"id": 1893, "name": "Enchant Chest - Major Intellect", "display": "Enchanted: Intellect +10"}
        oil = {"id": 2624, "name": "Minor Mana Oil", "display": "Enchanted: Minor Mana Oil"}
        old = document(
            [
                row("CHEST", 13346, "Robes of the Exalted", enchant),
                row("LEGS", 13206, "Wolfshear Leggings"),
                row("TRINKET_1", 276744, "Zarla's Snack Pouch"),
                row("TRINKET_2", 18371, "Mindtap Talisman"),
                row("MAIN_HAND", 18491, "Lorespinner"),
                row("OFF_HAND", 15805, "Penelope's Rose"),
            ]
        )
        old["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        new = document(
            [
                row("LEGS", 17751, "Brusslehide Leggings"),
                row("CHEST", 13346, "Robes of the Exalted", oil),
                row("TRINKET_1", 1, "Better Healing"),
                row("TRINKET_2", 2, "Also Better"),
                row("MAIN_HAND", 22458, "Moonshadow Stave"),
            ]
        )
        new["level"] = 60
        new["specs"] = spec_groups(
            trees(("Balance", 38), ("Restoration", 13)),
            trees(("Balance", 11), ("Restoration", 40)),
        )
        new["synced_at"] = "2026-12-11T06:23:48Z"

        def refuse(_rows):
            raise AssertionError("trinkets are not scored while Balance is active")

        resolved, note = sync.resolve_sync(old, new, refuse)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["LEGS"]["item_id"], 13206)
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Zarla's Snack Pouch")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Mindtap Talisman")
        self.assertEqual(by_slot["CHEST"]["enchant"], enchant)
        self.assertNotIn("OFF_HAND", {entry["slot"] for entry in new["equipped"]})
        self.assertIn("OFF_HAND", by_slot)
        self.assertIn("Balance is the active spec", note)
        self.assertEqual(resolved["level"], 60)
        self.assertTrue(resolved["specs"][0]["active"])
        self.assertEqual(resolved["specs"][0]["trees"][0]["points"], 38)
        self.assertEqual(sync.snapshot(old), sync.snapshot(resolved))

    def test_a_balance_level_change_can_commit_without_replacing_gear(self):
        old = document([row("MAIN_HAND", 18491, "Lorespinner"), row("OFF_HAND", 15805, "Penelope's Rose")])
        old["specs"] = spec_groups(trees(("Restoration", 40), ("Balance", 11)))
        new = document([row("MAIN_HAND", 22458, "Moonshadow Stave")])
        new["level"] = 61
        new["specs"] = spec_groups(trees(("balance", 38), ("Restoration", 13)))
        resolved, note = sync.resolve_sync(old, new, lambda _rows: (_ for _ in ()).throw(AssertionError("no score")))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertEqual(resolved["level"], 61)
        self.assertNotEqual(sync.snapshot(old), sync.snapshot(resolved))
        self.assertIn("enchants stay", note)

    def test_an_active_flag_flip_with_the_same_gear_is_not_a_commit(self):
        gear = [row("LEGS", 13206, "Wolfshear Leggings")]
        recorded = document(gear)
        recorded["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        flipped = document(gear)
        flipped["specs"] = spec_groups(trees(("Balance", 38), ("Restoration", 13)))
        flipped["synced_at"] = "later"
        flipped["last_login"] = 99
        self.assertNotEqual(recorded["specs"], flipped["specs"])
        self.assertEqual(sync.snapshot(recorded), sync.snapshot(flipped))

    def test_restoration_still_updates_other_slots_and_keeps_a_lower_trinket_pair(self):
        old = document(
            [
                row("LEGS", 13206, "Wolfshear Leggings"),
                row("TRINKET_1", 1, "Healing One"),
                row("TRINKET_2", 2, "Healing Two"),
                row("MAIN_HAND", 18311, "Quel'dorai Channeling Rod"),
            ]
        )
        old["specs"] = spec_groups(trees(("Balance", 38), ("Restoration", 13)))
        new = document(
            [
                row("LEGS", 999, "New Legs"),
                row("TRINKET_1", 3, "Travel One"),
                row("TRINKET_2", 4, "Travel Two"),
                row("MAIN_HAND", 18491, "Lorespinner"),
                row("OFF_HAND", 15805, "Penelope's Rose"),
            ]
        )
        new["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        table = {
            ("id", 1): (30.0, False),
            ("id", 2): (30.0, False),
            ("id", 3): (1.0, False),
            ("id", 4): (1.0, False),
        }
        resolved, note = sync.resolve_sync(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["LEGS"]["name"], "New Legs")
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Lorespinner")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Healing One")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Healing Two")
        self.assertIn("scores lower", note)

    def test_balance_with_no_recorded_gear_records_the_profile(self):
        new = document([row("MAIN_HAND", 22458, "Moonshadow Stave")])
        new["specs"] = spec_groups(trees(("Balance", 38), ("Restoration", 13)))
        resolved, note = sync.resolve_sync(None, new, lambda _rows: (_ for _ in ()).throw(AssertionError("no score")))
        self.assertEqual(resolved["equipped"][0]["name"], "Moonshadow Stave")
        self.assertIn("no gear was recorded yet", note)


class NoDowngradeTests(unittest.TestCase):
    def test_a_fishing_pole_does_not_replace_main_hand_or_clear_off_hand(self):
        weapon = {"id": 8216, "name": "Enchant Weapon - Insight", "display": "Enchanted: Insight"}
        off = {"id": 7661, "name": "Enchant Off-Hand - Wisdom", "display": "Enchanted: +6 Intellect and +5 Spirit"}
        chest = {"id": 1893, "name": "Enchant Chest - Major Intellect", "display": "Enchanted: Intellect +10"}
        old = document([
            row("CHEST", 13346, "Robes of the Exalted", chest),
            row("MAIN_HAND", 13360, "Gift of the Elven Magi", weapon),
            row("OFF_HAND", 15805, "Penelope's Rose", off),
        ])
        pole = row("MAIN_HAND", 6256, "Fishing Pole")
        pole["_subclass"] = "Fishing Pole"
        pole["_inventory"] = "TWOHWEAPON"
        pole["enchant"] = {"id": 265, "name": "Flesh Eating Worm", "display": "Enchanted: Flesh Eating Worm"}
        new = document([
            row("CHEST", 999, "Better Robe", chest),
            pole,
        ])

        def explode(_rows):
            table = {
                ("id", 13346): (40.0, False),
                ("id", 999): (80.0, False),
            }
            return table

        resolved, note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["MAIN_HAND"]["item_id"], 13360)
        self.assertEqual(by_slot["MAIN_HAND"]["enchant"], weapon)
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertEqual(by_slot["OFF_HAND"]["enchant"], off)
        self.assertEqual(by_slot["CHEST"]["name"], "Better Robe")
        self.assertNotIn("Fishing Pole", {entry["name"] for entry in resolved["equipped"]})
        self.assertNotIn("_subclass", by_slot["CHEST"])
        self.assertIn("fishing pole", note.lower())

    def test_a_lower_score_in_armor_jewelry_rings_trinkets_and_weapons_keeps_the_recorded_gear(self):
        old = document([
            row("HEAD", 1, "Good Hat"),
            row("NECK", 2, "Good Neck"),
            row("FINGER_1", 3, "Good Ring"),
            row("FINGER_2", 4, "Second Ring"),
            row("TRINKET_1", 5, "Good Trinket"),
            row("TRINKET_2", 6, "Second Trinket"),
            row("MAIN_HAND", 7, "Good Mace"),
            row("OFF_HAND", 8, "Good Tome"),
        ])
        new = document([
            row("HEAD", 11, "Weak Hat"),
            row("NECK", 12, "Travel Necklace"),
            row("FINGER_1", 3, "Good Ring"),
            row("FINGER_2", 14, "Carrot Ring"),
            row("TRINKET_1", 15, "Desert Rose"),
            row("TRINKET_2", 16, "Carrot on a Stick"),
            row("MAIN_HAND", 17, "Weak Staff"),
        ])
        new["equipped"][6]["two_hand"] = True
        table = {
            ("id", 1): (40.0, False),
            ("id", 11): (10.0, False),
            ("id", 2): (30.0, False),
            ("id", 12): (None, False),
            ("id", 3): (20.0, False),
            ("id", 4): (20.0, False),
            ("id", 14): (None, False),
            ("id", 5): (30.0, False),
            ("id", 6): (30.0, False),
            ("id", 15): (1.0, False),
            ("id", 16): (1.0, False),
            ("id", 7): (50.0, False),
            ("id", 8): (40.0, False),
            ("id", 17): (60.0, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["HEAD"]["name"], "Good Hat")
        self.assertEqual(by_slot["NECK"]["name"], "Good Neck")
        self.assertEqual(by_slot["FINGER_1"]["name"], "Good Ring")
        self.assertEqual(by_slot["FINGER_2"]["name"], "Second Ring")
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Good Trinket")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Second Trinket")
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Good Mace")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Good Tome")
        self.assertIn("scores lower", note)

    def test_a_real_upgrade_in_any_slot_is_recorded(self):
        old = document([
            row("CHEST", 1, "Old Robe"),
            row("FINGER_1", 2, "Old Ring"),
            row("FINGER_2", 3, "Old Band"),
            row("MAIN_HAND", 4, "Old Mace"),
            row("OFF_HAND", 5, "Old Tome"),
        ])
        staff = row("MAIN_HAND", 8, "Strong Staff", {"id": 1, "name": "Enchant Weapon - Healing Power", "display": "Enchanted: Healing +40"})
        staff["two_hand"] = True
        new = document([
            row("CHEST", 6, "New Robe"),
            row("FINGER_1", 9, "Better Ring"),
            row("FINGER_2", 10, "Better Band"),
            staff,
        ])
        table = {
            ("id", 1): (20.0, False),
            ("id", 6): (50.0, False),
            ("id", 2): (10.0, False),
            ("id", 3): (10.0, False),
            ("id", 9): (30.0, False),
            ("id", 10): (30.0, False),
            ("id", 4): (40.0, False),
            ("id", 5): (20.0, False),
            ("id", 8): (90.0, False),
        }
        resolved, note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["CHEST"]["name"], "New Robe")
        self.assertEqual(by_slot["FINGER_1"]["name"], "Better Ring")
        self.assertEqual(by_slot["FINGER_2"]["name"], "Better Band")
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Strong Staff")
        self.assertEqual(by_slot["MAIN_HAND"]["enchant"]["name"], "Enchant Weapon - Healing Power")
        self.assertNotIn("OFF_HAND", by_slot)
        self.assertIn("Recording equipped", note)

    def test_the_same_item_takes_a_new_enchant_and_does_not_drop_a_recorded_one(self):
        old_enchant = {"id": 1893, "name": "Enchant Chest - Major Intellect", "display": "Enchanted: Intellect +10"}
        new_enchant = {"id": 1891, "name": "Enchant Chest - Major Health", "display": "Enchanted: Health +100"}
        weapon = {"id": 8216, "name": "Enchant Weapon - Insight", "display": "Enchanted: Insight"}
        old = document([
            row("CHEST", 13346, "Robes of the Exalted", old_enchant),
            row("MAIN_HAND", 13360, "Gift of the Elven Magi", weapon),
        ])
        new = document([
            row("CHEST", 13346, "Robes of the Exalted", new_enchant),
            row("MAIN_HAND", 13360, "Gift of the Elven Magi"),
        ])

        def explode(_rows):
            raise AssertionError("the same items do not need a score")

        resolved, _note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["CHEST"]["enchant"], new_enchant)
        self.assertEqual(by_slot["MAIN_HAND"]["enchant"], weapon)

    def test_a_downgrade_pair_still_takes_a_new_enchant_on_the_unchanged_item(self):
        old_enchant = {"id": 1, "name": "Enchant Ring - Healing Power", "display": "Enchanted: Healing +20"}
        new_enchant = {"id": 2, "name": "Enchant Ring - Spell Power", "display": "Enchanted: Spell Power +12"}
        old = document([
            row("FINGER_1", 3, "Good Ring", old_enchant),
            row("FINGER_2", 4, "Second Ring"),
            row("TRINKET_1", 5, "Mindtap", old_enchant),
            row("TRINKET_2", 6, "Blue Dragon"),
        ])
        new = document([
            row("FINGER_1", 3, "Good Ring", new_enchant),
            row("FINGER_2", 14, "Carrot Ring"),
            row("TRINKET_2", 5, "Mindtap"),
            row("TRINKET_1", 6, "Blue Dragon"),
        ])
        table = {
            ("id", 3): (20.0, False),
            ("id", 4): (20.0, False),
            ("id", 14): (None, False),
            ("id", 5): (30.0, False),
            ("id", 6): (30.0, False),
        }
        resolved, _note = sync.resolve_document(old, new, scores_for(table))
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["FINGER_1"]["name"], "Good Ring")
        self.assertEqual(by_slot["FINGER_1"]["enchant"], new_enchant)
        self.assertEqual(by_slot["FINGER_2"]["name"], "Second Ring")
        self.assertEqual(by_slot["TRINKET_1"]["name"], "Blue Dragon")
        self.assertEqual(by_slot["TRINKET_2"]["name"], "Mindtap")
        self.assertEqual(by_slot["TRINKET_2"]["enchant"], old_enchant)

    def test_a_named_fishing_pole_without_the_classic_id_is_still_ignored(self):
        old = document([row("MAIN_HAND", 13360, "Gift of the Elven Magi"), row("OFF_HAND", 15805, "Penelope's Rose")])
        pole = row("MAIN_HAND", 999001, "Arcanite Fishing Pole")
        pole["item_subclass"] = "Fishing Poles"
        new = document([pole])

        def explode(_rows):
            raise AssertionError("a fishing pole is not scored")

        resolved, note = sync.resolve_document(old, new, explode)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["MAIN_HAND"]["name"], "Gift of the Elven Magi")
        self.assertEqual(by_slot["OFF_HAND"]["name"], "Penelope's Rose")
        self.assertIn("fishing pole", note.lower())


def feralheart_restoration_rows(chest_id, chest_name, legs_id, legs_name):
    return [
        row("HEAD", 260212, "Bad Hat"),
        row("SHOULDER", 226785, "Feralheart Mantle"),
        row("CHEST", chest_id, chest_name),
        row("WRIST", 226782, "Feralheart Bindings"),
        row("HANDS", 226784, "Feralheart Gauntlets"),
        row("WAIST", 226780, "Feralheart Cord"),
        row("LEGS", legs_id, legs_name),
        row("FEET", 226781, "Feralheart Sandals"),
    ]


class RaidAndSetSyncTests(unittest.TestCase):
    def test_raid_chest_is_priced_from_raid_items(self):
        scored = sync.score_with_node(
            [
                {"item_id": 278420, "name": "Robe of Unseen Whispers"},
                {"item_id": 13346, "name": "Robes of the Exalted"},
                {"item_id": 226787, "name": "Feralheart Pants"},
                {"item_id": 16694, "name": "Devout Skirt"},
            ]
        )
        self.assertAlmostEqual(scored[("id", 278420)][0], 110.8, places=6)
        self.assertAlmostEqual(scored[("id", 13346)][0], 103.0, places=6)
        self.assertAlmostEqual(scored[("id", 226787)][0], 86.6, places=6)
        self.assertAlmostEqual(scored[("id", 16694)][0], 89.6, places=6)

    def test_restoration_records_the_raid_chest_and_the_sixth_feralheart_piece(self):
        old = document(
            feralheart_restoration_rows(13346, "Robes of the Exalted", 16694, "Devout Skirt")
        )
        old["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        new = document(
            feralheart_restoration_rows(278420, "Robe of Unseen Whispers", 226787, "Feralheart Pants")
        )
        new["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        resolved, note = sync.resolve_sync(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["CHEST"]["item_id"], 278420)
        self.assertEqual(by_slot["CHEST"]["name"], "Robe of Unseen Whispers")
        self.assertEqual(by_slot["LEGS"]["item_id"], 226787)
        self.assertEqual(by_slot["LEGS"]["name"], "Feralheart Pants")
        self.assertNotIn("Keeping recorded gear", note)

    def test_feralheart_pants_alone_do_not_replace_a_higher_scoring_skirt(self):
        old = document(
            [
                row("HEAD", 260212, "Bad Hat"),
                row("CHEST", 13346, "Robes of the Exalted"),
                row("LEGS", 16694, "Devout Skirt"),
            ]
        )
        new = document(
            [
                row("HEAD", 260212, "Bad Hat"),
                row("CHEST", 13346, "Robes of the Exalted"),
                row("LEGS", 226787, "Feralheart Pants"),
            ]
        )
        resolved, note = sync.resolve_document(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["LEGS"]["name"], "Devout Skirt")
        self.assertIn("Devout Skirt", note)
        self.assertIn("scores lower or is not priced", note)

    def test_dropping_the_sixth_feralheart_piece_keeps_the_pants(self):
        old = document(
            feralheart_restoration_rows(278420, "Robe of Unseen Whispers", 226787, "Feralheart Pants")
        )
        new = document(
            feralheart_restoration_rows(278420, "Robe of Unseen Whispers", 16694, "Devout Skirt")
        )
        resolved, note = sync.resolve_document(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["LEGS"]["name"], "Feralheart Pants")
        self.assertIn("Feralheart Pants", note)

    def test_a_lower_raid_chest_does_not_replace_the_raid_bis_robe(self):
        old = document([row("CHEST", 278420, "Robe of Unseen Whispers")])
        new = document([row("CHEST", 278255, "Echoesworn Brigandine")])
        resolved, note = sync.resolve_document(old, new, sync.score_with_node)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["CHEST"]["name"], "Robe of Unseen Whispers")
        self.assertIn("Robe of Unseen Whispers", note)

    def test_balance_keeps_recorded_restoration_gear_even_when_raid_upgrades_are_worn(self):
        old = document(
            feralheart_restoration_rows(13346, "Robes of the Exalted", 16694, "Devout Skirt")
        )
        old["specs"] = spec_groups(trees(("Balance", 11), ("Restoration", 40)))
        new = document(
            feralheart_restoration_rows(278420, "Robe of Unseen Whispers", 226787, "Feralheart Pants")
        )
        new["specs"] = spec_groups(trees(("Balance", 38), ("Restoration", 13)))

        def refuse(_rows):
            raise AssertionError("Balance does not score equipped gear")

        resolved, note = sync.resolve_sync(old, new, refuse)
        by_slot = {entry["slot"]: entry for entry in resolved["equipped"]}
        self.assertEqual(by_slot["CHEST"]["name"], "Robes of the Exalted")
        self.assertEqual(by_slot["LEGS"]["name"], "Devout Skirt")
        self.assertIn("Balance is the active spec", note)


if __name__ == "__main__":
    unittest.main()
