#!/usr/bin/env python3
"""Fetch Goballistic's WoW Forever profile and update data/character.json.

Uses BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. The secrets are never
printed. When they are missing, the script logs that and exits 0.

The file is rewritten only when level, equipped gear, or enchants differ from
the copy already on disk. synced_at, last_login, and spec info alone do not
count, including which spec is marked active. A write still stores the latest
level and spec info.

While the active spec's talent tree with the most points is Balance, the
recorded gear and enchants stay as they are. On a Restoration sync every slot
is scored with assets/score.js, data/prebis.json, data/items.json, and
data/raid-items.json. Armor slots also count priced set bonuses from the
pre-raid and raid set lists, so a piece that completes a bonus can replace a
higher raw item score. A lower score does not overwrite the recorded item, and
an unpriced or utility item does not replace a scored one. The same item keeps
a recorded enchant unless a different enchant was detected. Fishing poles are
ignored, so a pole cannot replace the main hand or clear the off hand. Weapon
setups are compared as a whole: a two-hand score against the recorded main
hand plus off hand. Rings and trinkets are compared as pairs. An unlisted
trinket shown as ??% may still be replaced by a trinket that is on the pre-BiS
trinket list and has a numeric score. A strictly higher score is recorded.

Enchant data is the equipment payload's enchantments array: display_string,
enchantment_id, and source_item.name. That is the field the guild tracker
shows when an item tooltip says "Enchanted: …". Unenchanted items omit it.
"""

from __future__ import annotations

import base64
import copy
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHARACTER_PATH = ROOT / "data" / "character.json"

SLUG = "goballistic-prfrslifeafk"
API_HOST = "https://us.api.blizzard.com"
TOKEN_URL = "https://oauth.battle.net/token"
NAMESPACE = "profile-forever-us"
LOCALE = "en_US"
CHARACTER_NAME = "Goballistic Prfrslifeafk"
ARMORY = (
    "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/"
    + SLUG
)

SLOT_ORDER = [
    "HEAD",
    "NECK",
    "SHOULDER",
    "BACK",
    "CHEST",
    "WRIST",
    "HANDS",
    "WAIST",
    "LEGS",
    "FEET",
    "FINGER_1",
    "FINGER_2",
    "TRINKET_1",
    "TRINKET_2",
    "MAIN_HAND",
    "OFF_HAND",
    "RANGED",
]

TRINKET_SLOTS = ("TRINKET_1", "TRINKET_2")
RING_SLOTS = ("FINGER_1", "FINGER_2")
WEAPON_SLOTS = ("MAIN_HAND", "OFF_HAND")
ARMOR_SLOTS = ("HEAD", "SHOULDER", "CHEST", "WRIST", "HANDS", "WAIST", "LEGS", "FEET")
# Classic and later poles. A name or subclass of "Fishing Pole" is enough on its own.
FISHING_POLE_IDS = {
    6256,
    6365,
    6366,
    6367,
    12225,
    19022,
    19970,
    25978,
    44050,
    45120,
    45858,
    45991,
    45992,
    52678,
}
FISHING_POLE_RE = re.compile(r"fishing\s*poles?", re.IGNORECASE)

# Asks assets/score.js, the same function the page uses. A null value is the
# page's ??%: no items.json or raid-items.json row, an effect the model cannot
# price, or a total that is not positive. SCORE_ROOT is the repo root. Optional
# request.records overrides both item files for tests and is keyed by item id.
SCORE_PROGRAM = r"""
import fs from "node:fs";
import vm from "node:vm";

const root = process.env.SCORE_ROOT;
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(root + "/assets/score.js", "utf8"), context);
const scoreApi = context.PrebisScore;
const guide = JSON.parse(fs.readFileSync(root + "/data/prebis.json", "utf8"));
const items = JSON.parse(fs.readFileSync(root + "/data/items.json", "utf8"));
const raidItems = JSON.parse(fs.readFileSync(root + "/data/raid-items.json", "utf8"));
const cfg = scoreApi.config(guide);

function norm(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function indexNames(table, byName) {
  for (const record of Object.values(table)) {
    if (record && record.name && !byName.has(norm(record.name))) byName.set(norm(record.name), record);
  }
}

const byName = new Map();
indexNames(items, byName);
indexNames(raidItems, byName);

const request = JSON.parse(fs.readFileSync(0, "utf8"));
const extra = request.records || {};
const extraByName = new Map();
for (const record of Object.values(extra)) {
  if (record && record.name) extraByName.set(norm(record.name), record);
}

function lookup(entry) {
  const id = entry.item_id == null ? null : String(entry.item_id);
  if (id && Object.prototype.hasOwnProperty.call(extra, id)) return extra[id];
  if (id && Object.prototype.hasOwnProperty.call(items, id)) return items[id];
  if (id && Object.prototype.hasOwnProperty.call(raidItems, id)) return raidItems[id];
  const name = norm(entry.name);
  if (name && extraByName.has(name)) return extraByName.get(name);
  if (name && byName.has(name)) return byName.get(name);
  return null;
}

const results = (request.entries || []).map((entry) => {
  const scored = scoreApi.score(lookup(entry), cfg);
  return {
    value: scored ? scored.value : null,
    estimate: scored ? !!scored.estimate : false,
  };
});
process.stdout.write(JSON.stringify({ results }));
"""

# Prices set-bonus lines with the same score.js helper the page uses.
BONUS_PROGRAM = r"""
import fs from "node:fs";
import vm from "node:vm";

const root = process.env.SCORE_ROOT;
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(root + "/assets/score.js", "utf8"), context);
const scoreApi = context.PrebisScore;
const guide = JSON.parse(fs.readFileSync(root + "/data/prebis.json", "utf8"));
const cfg = scoreApi.config(guide);
const request = JSON.parse(fs.readFileSync(0, "utf8"));
const results = (request.texts || []).map((text) => {
  const scored = scoreApi.bonusValue(text, cfg);
  return scored ? scored.value : null;
});
process.stdout.write(JSON.stringify({ results }));
"""


def log(message: str) -> None:
    print(message, flush=True)


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def request_json(url: str, headers: dict[str, str], data: bytes | None = None) -> dict:
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=45) as response:
            payload = json.load(response)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(f"HTTP {exc.code} for {url.split('?')[0]}: {body}") from exc
    if not isinstance(payload, dict):
        raise RuntimeError(f"Expected a JSON object from {url.split('?')[0]}")
    return payload


def get_token(client_id: str, client_secret: str) -> str:
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode()).decode("ascii")
    body = urllib.parse.urlencode({"grant_type": "client_credentials"}).encode()
    payload = request_json(
        TOKEN_URL,
        {
            "Authorization": f"Basic {basic}",
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
    )
    token = payload.get("access_token")
    if not isinstance(token, str) or not token:
        raise RuntimeError("Blizzard token response did not include an access token")
    return token


def api_get(token: str, path: str) -> dict:
    query = urllib.parse.urlencode({"namespace": NAMESPACE, "locale": LOCALE})
    return request_json(
        f"{API_HOST}{path}?{query}",
        {"Authorization": f"Bearer {token}"},
    )


def _text(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text or None


def _int(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int):
        return None
    return value


def enchant_from(entry: dict) -> dict | None:
    """The permanent enchant on one worn item, or the first listed enchant.

    A temporary weapon oil is kept when the item has no permanent enchant.
    The source item's API href is not stored.
    """
    chosen = None
    for raw in entry.get("enchantments") or []:
        if not isinstance(raw, dict):
            continue
        display = _text(raw.get("display_string"))
        if not display:
            continue
        source = raw.get("source_item") if isinstance(raw.get("source_item"), dict) else {}
        slot = raw.get("enchantment_slot") if isinstance(raw.get("enchantment_slot"), dict) else {}
        record = {
            "id": _int(raw.get("enchantment_id")),
            "name": _text(source.get("name")),
            "display": display,
        }
        if chosen is None:
            chosen = record
        if slot.get("type") == "PERMANENT":
            return record
    return chosen


def equipped_from(payload: dict) -> list[dict]:
    order = {slot: index for index, slot in enumerate(SLOT_ORDER)}
    rows = []
    for entry in payload.get("equipped_items") or []:
        if not isinstance(entry, dict):
            continue
        slot = (entry.get("slot") or {}).get("type")
        item = entry.get("item") or {}
        quality = (entry.get("quality") or {}).get("type")
        subclass = entry.get("item_subclass") if isinstance(entry.get("item_subclass"), dict) else {}
        inventory = entry.get("inventory_type") if isinstance(entry.get("inventory_type"), dict) else {}
        row = {
            "slot": slot,
            "item_id": item.get("id"),
            "name": entry.get("name"),
            "quality": quality,
            "enchant": enchant_from(entry),
        }
        subclass_name = _text(subclass.get("name"))
        if subclass_name:
            row["_subclass"] = subclass_name
        inventory_type = _text(inventory.get("type")) or _text(inventory.get("name"))
        if inventory_type:
            row["_inventory"] = inventory_type
        rows.append(row)
    rows.sort(key=lambda row: (order.get(row["slot"], len(order)), str(row["slot"])))
    return rows


def specs_from(payload: dict) -> list[dict]:
    groups = []
    for group in payload.get("specialization_groups") or []:
        if not isinstance(group, dict):
            continue
        trees = []
        for spec in group.get("specializations") or []:
            if not isinstance(spec, dict):
                continue
            trees.append(
                {
                    "name": spec.get("specialization_name"),
                    "points": spec.get("spent_points"),
                }
            )
        groups.append({"active": bool(group.get("is_active")), "trees": trees})
    return groups


def build_document(profile: dict, equipment: dict, specializations: dict, synced_at: str) -> dict:
    return {
        "synced_at": synced_at,
        "name": CHARACTER_NAME,
        "region": "US",
        "ruleset": "Normal",
        "level": profile.get("level"),
        "last_login": profile.get("last_login_timestamp"),
        "armory": ARMORY,
        "specs": specs_from(specializations),
        "equipped": equipped_from(equipment),
    }


def snapshot(document: dict | None) -> dict | None:
    """Fields that should create a commit.

    synced_at, last_login, and specs are ignored. Which spec is marked active
    is not a commit by itself. Gear rows include their enchants.
    """
    if not document:
        return None
    equipped = []
    for entry in document.get("equipped") or []:
        if not isinstance(entry, dict):
            continue
        equipped.append(
            {
                "slot": entry.get("slot"),
                "item_id": entry.get("item_id"),
                "name": entry.get("name"),
                "quality": entry.get("quality"),
                "enchant": entry.get("enchant"),
            }
        )
    return {
        "level": document.get("level"),
        "equipped": equipped,
    }


def _tree_points(value: object) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value


def primary_tree_name(specs: object) -> str | None:
    """Talent tree with the most points in the active spec group.

    None when no group is active, no tree has a point total, or two trees tie
    for the most points. The name is the specialization name the profile sent.
    """
    if not isinstance(specs, list):
        return None
    active = None
    for group in specs:
        if isinstance(group, dict) and group.get("active") is True:
            active = group
            break
    if not active:
        return None
    best_name = None
    best_points = None
    tie = False
    for tree in active.get("trees") or []:
        if not isinstance(tree, dict):
            continue
        points = _tree_points(tree.get("points"))
        name = _text(tree.get("name"))
        if points is None or not name:
            continue
        if best_points is None or points > best_points:
            best_name = name
            best_points = points
            tie = False
        elif points == best_points and name.casefold() != best_name.casefold():
            tie = True
    if tie:
        return None
    return best_name


def balance_active(specs: object) -> bool:
    """True when the active spec's highest-point tree is Balance."""
    name = primary_tree_name(specs)
    return isinstance(name, str) and name.casefold() == "balance"


def keep_recorded_gear(existing: dict | None, document: dict) -> tuple[dict, str]:
    """Balance is active: keep the recorded equipped list, including enchants.

    Level and specs on the returned document still come from the profile.
    With no recorded gear, the profile's equipped list is kept.
    """
    recorded = []
    if existing:
        for entry in existing.get("equipped") or []:
            if isinstance(entry, dict):
                recorded.append(copy.deepcopy(entry))
    if not recorded:
        return _public_document(_without_fishing(document)), (
            "Balance is the active spec, and no gear was recorded yet, "
            "so the equipped list is recorded."
        )
    updated = dict(document)
    updated["equipped"] = _sort_equipped(recorded)
    return _public_document(updated), (
        "Balance is the active spec, so recorded gear and enchants stay. "
        "Level and spec info can still update. Gear is compared when Restoration is active."
    )


def resolve_sync(existing: dict | None, document: dict, score_entries) -> tuple[dict, str]:
    """Balance keeps recorded gear. Otherwise every slot is protected from a downgrade."""
    if balance_active(document.get("specs")):
        return keep_recorded_gear(existing, document)
    return resolve_document(existing, document, score_entries)


def load_existing() -> dict | None:
    if not CHARACTER_PATH.exists():
        return None
    try:
        data = json.loads(CHARACTER_PATH.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        log("data/character.json is not valid JSON; it will be replaced.")
        return None
    return data if isinstance(data, dict) else None


def write_document(document: dict) -> None:
    CHARACTER_PATH.parent.mkdir(parents=True, exist_ok=True)
    CHARACTER_PATH.write_text(
        json.dumps(document, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def trinket_entries(document: dict | None) -> list[dict]:
    if not document:
        return []
    rows = []
    for entry in document.get("equipped") or []:
        if isinstance(entry, dict) and entry.get("slot") in TRINKET_SLOTS:
            rows.append(entry)
    return rows


def trinket_key(entry: dict) -> tuple:
    """Identity for pairing slots. The same item in either trinket slot is one item."""
    item_id = entry.get("item_id")
    if isinstance(item_id, int) and not isinstance(item_id, bool):
        return ("id", item_id)
    name = " ".join(str(entry.get("name") or "").split()).casefold()
    return ("name", name)


def _sort_equipped(rows: list[dict]) -> list[dict]:
    order = {slot: index for index, slot in enumerate(SLOT_ORDER)}
    rows.sort(key=lambda row: (order.get(row.get("slot"), len(order)), str(row.get("slot"))))
    return rows


def with_trinkets(document: dict, trinkets: list[dict]) -> dict:
    """Copy of document whose trinket slots are exactly the recorded rows."""
    equipped = [
        entry
        for entry in document.get("equipped") or []
        if not (isinstance(entry, dict) and entry.get("slot") in TRINKET_SLOTS)
    ]
    equipped.extend(copy.deepcopy(trinkets))
    updated = dict(document)
    updated["equipped"] = _sort_equipped(equipped)
    return updated


def _same_trinkets(old: list[dict], new: list[dict]) -> bool:
    return Counter(trinket_key(entry) for entry in old) == Counter(trinket_key(entry) for entry in new)


def listed_item_keys(
    slot_ids: tuple[str, ...],
    groups: tuple[str, ...],
    guide: dict | None = None,
) -> set[tuple]:
    """Item keys on the named pre-BiS lists: each pick and alternative.

    A key is the same identity trinket_key uses. Both the id and the name are
    stored so a profile row matches whether or not it has an item id.
    """
    if guide is None:
        guide = json.loads((ROOT / "data" / "prebis.json").read_text(encoding="utf-8"))
    keys: set[tuple] = set()
    for slot in guide.get("slots") or []:
        if not isinstance(slot, dict):
            continue
        if slot.get("id") not in slot_ids and slot.get("group") not in groups:
            continue
        rows = []
        pick = slot.get("pick")
        if isinstance(pick, dict):
            rows.append(pick)
        for alt in slot.get("alternatives") or []:
            if isinstance(alt, dict):
                rows.append(alt)
        for row in rows:
            item_id = row.get("item_id")
            if isinstance(item_id, int) and not isinstance(item_id, bool):
                keys.add(("id", item_id))
            name = row.get("item") or row.get("name")
            if isinstance(name, str) and name.strip():
                keys.add(("name", " ".join(name.split()).casefold()))
    return keys


def listed_trinket_keys(guide: dict | None = None) -> set[tuple]:
    """Item keys on the pre-BiS trinket lists."""
    return listed_item_keys(("trinket-1", "trinket-2"), ("trinkets",), guide)


def listed_ring_keys(guide: dict | None = None) -> set[tuple]:
    """Item keys on the pre-BiS ring lists."""
    return listed_item_keys(("ring-1", "ring-2"), ("rings",), guide)


def _pair_verdict(
    old: list[dict],
    new: list[dict],
    scores: dict[tuple, tuple[float | None, bool]],
    listed: set[tuple] | None = None,
) -> str:
    """'replace', 'listed-replace', 'lower', or 'unscored'.

    Shared items cancel, including a trinket the site cannot score. Empty
    slots score 0. The equipped pair is recorded when every trinket that
    would change has a number and the new sum is at least the old sum.
    An unlisted ??% trinket may be replaced by a listed trinket that has a
    number. A scored or listed recorded trinket is not given up for a worse
    or unscorable one.
    """
    if listed is None:
        listed = listed_trinket_keys()
    old_counts = Counter(trinket_key(entry) for entry in old)
    new_counts = Counter(trinket_key(entry) for entry in new)
    shared = old_counts & new_counts
    old_left = list((old_counts - shared).elements())
    new_left = list((new_counts - shared).elements())
    slot_count = max(2, len(old), len(new))
    slots_left = slot_count - sum(shared.values())
    old_left.extend([None] * (slots_left - len(old_left)))
    new_left.extend([None] * (slots_left - len(new_left)))

    def value(key: tuple | None) -> float | None:
        if key is None:
            return 0.0
        scored = scores.get(key) if scores else None
        if not scored:
            return None
        return scored[0]

    if _unlisted_upgrade(old_left, new_left, value, listed):
        return "listed-replace"
    old_vals = [value(key) for key in old_left]
    new_vals = [value(key) for key in new_left]
    if any(item is None for item in old_vals + new_vals):
        return "unscored"
    if sum(new_vals) >= sum(old_vals):
        return "replace"
    return "lower"


def _unlisted_upgrade(old_left, new_left, value, listed: set[tuple]) -> bool:
    """True when each unlisted ??% recorded trinket can swap for a listed scored one.

    The listed incoming used for those swaps are the lowest scores, so the
    trinkets that remain are the best ones to compare with a scored recorded
    trinket. The swap is allowed only when that remainder is not worse.
    """

    def unlisted_unscored(key: tuple | None) -> bool:
        return key is not None and value(key) is None and key not in listed

    def listed_numeric(key: tuple | None) -> bool:
        return key is not None and value(key) is not None and key in listed

    junk = [key for key in old_left if unlisted_unscored(key)]
    if not junk:
        return False
    cover_indexes = sorted(
        (index for index, key in enumerate(new_left) if listed_numeric(key)),
        key=lambda index: value(new_left[index]),
    )
    if len(cover_indexes) < len(junk):
        return False
    drop_new = set(cover_indexes[: len(junk)])
    old_vals = [value(key) for key in old_left if not unlisted_unscored(key)]
    new_vals = [value(key) for index, key in enumerate(new_left) if index not in drop_new]
    if any(item is None for item in old_vals + new_vals):
        return False
    return sum(new_vals) >= sum(old_vals)


def _format_value(scored: tuple[float | None, bool] | None) -> str:
    if not scored or scored[0] is None:
        return "??%"
    text = f"{scored[0]:.1f}"
    return f"≈{text}" if scored[1] else text


def _format_pair(entries: list[dict], scores: dict[tuple, tuple[float | None, bool]]) -> str:
    if not entries:
        return "none"
    parts = []
    for entry in entries:
        shown = _format_value(scores.get(trinket_key(entry)))
        parts.append(f"{entry.get('slot')} {entry.get('name')} ({shown})")
    return ", ".join(parts)


def _decision_message(
    verdict: str,
    old: list[dict],
    new: list[dict],
    scores: dict[tuple, tuple[float | None, bool]],
) -> str:
    recorded = _format_pair(old, scores)
    equipped = _format_pair(new, scores)
    if verdict == "replace":
        return f"Recording equipped trinkets. Recorded: {recorded}. Equipped: {equipped}."
    if verdict == "listed-replace":
        return (
            "Recording equipped trinkets. An unlisted trinket shown as ??% is replaced by a listed "
            f"trinket with a score. Recorded: {recorded}. Equipped: {equipped}."
        )
    if verdict == "unscored":
        return (
            "Keeping recorded trinkets because the equipped pair is not clearly as good. "
            "A trinket the site shows as ??% stays recorded unless the new pair is clearly not worse. "
            f"Recorded: {recorded}. Equipped: {equipped}."
        )
    return (
        "Keeping recorded trinkets because the equipped pair scores lower. "
        f"Recorded: {recorded}. Equipped: {equipped}."
    )


def score_with_node(
    entries: list[dict],
    records: dict | None = None,
) -> dict[tuple, tuple[float | None, bool]]:
    """Score rows with the site's score.js. Value None means the page shows ??%."""
    if not entries:
        return {}
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is not installed; trinkets cannot be scored")
    payload = {"entries": [{"item_id": entry.get("item_id"), "name": entry.get("name")} for entry in entries]}
    if records:
        payload["records"] = records
    env = {"PATH": os.environ.get("PATH", ""), "SCORE_ROOT": str(ROOT)}
    try:
        completed = subprocess.run(
            [node, "--input-type=module", "-e", SCORE_PROGRAM],
            input=json.dumps(payload),
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
            env=env,
            cwd=ROOT,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RuntimeError(f"trinket scorer did not finish: {exc}") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip()[:300]
        raise RuntimeError(f"trinket scorer exited {completed.returncode}: {detail}")
    try:
        parsed = json.loads(completed.stdout)
        results = parsed["results"]
    except (json.JSONDecodeError, KeyError, TypeError) as exc:
        raise RuntimeError("trinket scorer returned unexpected output") from exc
    if not isinstance(results, list) or len(results) != len(entries):
        raise RuntimeError("trinket scorer returned the wrong number of rows")
    scored: dict[tuple, tuple[float | None, bool]] = {}
    for entry, result in zip(entries, results):
        if not isinstance(result, dict):
            raise RuntimeError("trinket scorer returned a row that is not an object")
        value = result.get("value")
        if value is not None:
            value = float(value)
        scored[trinket_key(entry)] = (value, bool(result.get("estimate")))
    return scored


_ITEM_CACHE: tuple[dict, dict] | None = None
_SET_CACHE: list[dict] | None = None
_BONUS_CACHE: dict[str, float | None] | None = None


def _norm_name(value: object) -> str:
    return " ".join(str(value or "").split()).casefold()


def _index_item_file(path: Path, by_id: dict, by_name: dict, overwrite: bool) -> None:
    items = json.loads(path.read_text(encoding="utf-8"))
    for key, record in items.items():
        if not isinstance(record, dict):
            continue
        item_id = str(key)
        if overwrite or item_id not in by_id:
            by_id[item_id] = record
        name = _norm_name(record.get("name"))
        if name and (overwrite or name not in by_name):
            by_name[name] = record


def _item_tables() -> tuple[dict, dict]:
    """Pre-raid and raid item rows by id and by normalized name.

    items.json wins when both files have the same id or name. Used for scoring
    context, set membership, and telling a two-hand weapon from a one-hand.
    """
    global _ITEM_CACHE
    if _ITEM_CACHE is None:
        by_id: dict = {}
        by_name: dict = {}
        _index_item_file(ROOT / "data" / "items.json", by_id, by_name, True)
        raid_path = ROOT / "data" / "raid-items.json"
        if raid_path.exists():
            _index_item_file(raid_path, by_id, by_name, False)
        _ITEM_CACHE = (by_id, by_name)
    return _ITEM_CACHE


def _item_record(entry: dict) -> dict | None:
    by_id, by_name = _item_tables()
    item_id = entry.get("item_id")
    if isinstance(item_id, int) and not isinstance(item_id, bool) and str(item_id) in by_id:
        return by_id[str(item_id)]
    name = _norm_name(entry.get("name"))
    return by_name.get(name)


def _set_defs() -> list[dict]:
    """Set lists from the raid guide, then the pre-raid guide.

    Raid Grovekeeper Raiment names the full tier. The pre-raid file keeps the
    crafted Artisan subset under the same name, so the raid list wins.
    """
    global _SET_CACHE
    if _SET_CACHE is None:
        found: list[dict] = []
        seen: set[str] = set()
        for path in (ROOT / "data" / "raidbis.json", ROOT / "data" / "prebis.json"):
            if not path.exists():
                continue
            guide = json.loads(path.read_text(encoding="utf-8"))
            for row in guide.get("sets") or []:
                if not isinstance(row, dict):
                    continue
                name = row.get("name")
                if not isinstance(name, str) or not name or name in seen:
                    continue
                seen.add(name)
                found.append(row)
        _SET_CACHE = found
    return _SET_CACHE


def _set_name_for(entry: dict) -> str | None:
    record = _item_record(entry)
    if record and isinstance(record.get("set_name"), str) and record.get("set_name").strip():
        return record["set_name"].strip()
    name = _norm_name(entry.get("name"))
    if not name:
        return None
    for set_def in _set_defs():
        for piece in set_def.get("pieces") or []:
            if _norm_name(piece) == name:
                set_name = set_def.get("name")
                return set_name if isinstance(set_name, str) else None
    return None


def _bonus_values(texts: list[str]) -> dict[str, float | None]:
    """Price unique set-bonus lines. None means the model does not count that line."""
    global _BONUS_CACHE
    if _BONUS_CACHE is None:
        _BONUS_CACHE = {}
    missing = [text for text in texts if text not in _BONUS_CACHE]
    if missing:
        node = shutil.which("node")
        if not node:
            raise RuntimeError("node is not installed; set bonuses cannot be scored")
        env = {"PATH": os.environ.get("PATH", ""), "SCORE_ROOT": str(ROOT)}
        try:
            completed = subprocess.run(
                [node, "--input-type=module", "-e", BONUS_PROGRAM],
                input=json.dumps({"texts": missing}),
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
                env=env,
                cwd=ROOT,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise RuntimeError(f"set-bonus scorer did not finish: {exc}") from exc
        if completed.returncode != 0:
            detail = (completed.stderr or completed.stdout or "").strip()[:300]
            raise RuntimeError(f"set-bonus scorer exited {completed.returncode}: {detail}")
        try:
            parsed = json.loads(completed.stdout)
            results = parsed["results"]
        except (json.JSONDecodeError, KeyError, TypeError) as exc:
            raise RuntimeError("set-bonus scorer returned unexpected output") from exc
        if not isinstance(results, list) or len(results) != len(missing):
            raise RuntimeError("set-bonus scorer returned the wrong number of rows")
        for text, value in zip(missing, results):
            _BONUS_CACHE[text] = None if value is None else float(value)
    return {text: _BONUS_CACHE[text] for text in texts}


def _priced_set_bonus(rows: list[dict]) -> float:
    """Healing-equivalent of priced set bonuses on the worn armor."""
    counts: Counter = Counter()
    seen: set[tuple] = set()
    for entry in rows:
        if not isinstance(entry, dict) or entry.get("slot") not in ARMOR_SLOTS:
            continue
        key = trinket_key(entry)
        if key in seen:
            continue
        seen.add(key)
        set_name = _set_name_for(entry)
        if set_name:
            counts[set_name] += 1
    texts: list[str] = []
    active: list[str] = []
    for set_def in _set_defs():
        worn = counts.get(set_def.get("name"), 0)
        for bonus in set_def.get("bonuses") or []:
            if not isinstance(bonus, dict):
                continue
            count = bonus.get("count")
            text = bonus.get("text")
            if not isinstance(count, int) or isinstance(count, bool) or count > worn:
                continue
            if not isinstance(text, str) or not text:
                continue
            texts.append(text)
            active.append(text)
    if not active:
        return 0.0
    priced = _bonus_values(texts)
    total = 0.0
    for text in active:
        value = priced.get(text)
        if value:
            total += value
    return total


def _armor_swap_values(
    old: dict,
    new: dict,
    recorded_rows: list[dict],
    old_value: float,
    new_value: float,
) -> tuple[float, float]:
    """Item scores plus the priced set bonuses of that one armor swap."""
    slot = old.get("slot")
    others = [
        row
        for row in recorded_rows
        if isinstance(row, dict) and row.get("slot") in ARMOR_SLOTS and row.get("slot") != slot
    ]
    return (
        old_value + _priced_set_bonus(others + [old]),
        new_value + _priced_set_bonus(others + [new]),
    )


def _subclass_text(entry: dict) -> str:
    for field in ("_subclass", "subclass", "item_subclass"):
        value = entry.get(field)
        if isinstance(value, dict):
            value = value.get("name")
        if isinstance(value, str) and value.strip():
            return value
    return ""


def is_fishing_pole(entry: dict) -> bool:
    """True for a fishing pole by subclass, name, or known item id.

    A pole is a two-hand weapon in the client. It is never a Restoration weapon.
    """
    if not isinstance(entry, dict):
        return False
    if FISHING_POLE_RE.search(str(entry.get("name") or "")):
        return True
    if FISHING_POLE_RE.search(_subclass_text(entry)):
        return True
    item_id = entry.get("item_id")
    if isinstance(item_id, int) and not isinstance(item_id, bool) and item_id in FISHING_POLE_IDS:
        return True
    record = _item_record(entry)
    if not record:
        return False
    blob = " ".join(
        str(record.get(field) or "")
        for field in ("name", "slot", "subclass", "item_subclass")
    )
    return bool(FISHING_POLE_RE.search(blob))


def is_two_hand(entry: dict) -> bool:
    """True when the row is a two-hand weapon. A fishing pole counts, and is also filtered out."""
    if not isinstance(entry, dict):
        return False
    if entry.get("two_hand") is True or entry.get("_two_hand") is True:
        return True
    inventory = str(entry.get("_inventory") or entry.get("inventory_type") or "")
    if inventory.upper() in {"TWOHWEAPON", "TWO_HAND", "TWOHAND"} or inventory.casefold() == "two-hand":
        return True
    if is_fishing_pole(entry):
        return True
    record = _item_record(entry)
    return bool(record and record.get("slot") == "Two-Hand")


def _equipped_rows(document: dict | None) -> list[dict]:
    if not document:
        return []
    return [entry for entry in document.get("equipped") or [] if isinstance(entry, dict)]


def _rows_in(document: dict | None, slots: tuple[str, ...]) -> list[dict]:
    return [entry for entry in _equipped_rows(document) if entry.get("slot") in slots]


def weapon_entries(document: dict | None) -> list[dict]:
    """Main hand and off hand, with fishing poles removed."""
    return [entry for entry in _rows_in(document, WEAPON_SLOTS) if not is_fishing_pole(entry)]


def _has_fishing_pole(document: dict | None) -> bool:
    return any(is_fishing_pole(entry) for entry in _equipped_rows(document))


def _without_fishing(document: dict) -> dict:
    equipped = [
        copy.deepcopy(entry)
        for entry in _equipped_rows(document)
        if not (entry.get("slot") in WEAPON_SLOTS and is_fishing_pole(entry))
    ]
    updated = dict(document)
    updated["equipped"] = _sort_equipped(equipped)
    return updated


def _public_row(entry: dict) -> dict:
    return {
        "slot": entry.get("slot"),
        "item_id": entry.get("item_id"),
        "name": entry.get("name"),
        "quality": entry.get("quality"),
        "enchant": copy.deepcopy(entry.get("enchant")),
    }


def _public_document(document: dict) -> dict:
    updated = dict(document)
    updated["equipped"] = _sort_equipped([_public_row(entry) for entry in _equipped_rows(document)])
    return updated


def _same_item(old: dict, new: dict) -> bool:
    return trinket_key(old) == trinket_key(new)


def _same_items(old: list[dict], new: list[dict]) -> bool:
    return Counter(trinket_key(entry) for entry in old) == Counter(trinket_key(entry) for entry in new)


def _slot_key_map(rows: list[dict]) -> dict:
    return {entry.get("slot"): trinket_key(entry) for entry in rows}


def _merge_enchant(old: dict, new: dict) -> dict:
    """Same item: take a detected enchant, and never clear an enchant that is still recorded."""
    updated = copy.deepcopy(new)
    if not new.get("enchant"):
        updated["enchant"] = copy.deepcopy(old.get("enchant"))
    return updated


def _merge_same_slots(old_rows: list[dict], new_rows: list[dict]) -> list[dict]:
    old_by = {entry.get("slot"): entry for entry in old_rows}
    merged = []
    for entry in new_rows:
        previous = old_by.get(entry.get("slot"))
        if previous and _same_item(previous, entry):
            merged.append(_merge_enchant(previous, entry))
        else:
            merged.append(copy.deepcopy(entry))
    return merged


def _merge_by_item(old_rows: list[dict], new_rows: list[dict]) -> list[dict]:
    """Same items, possibly swapped: keep a recorded enchant the profile did not replace."""
    pools: dict[tuple, list[dict]] = {}
    for entry in old_rows:
        pools.setdefault(trinket_key(entry), []).append(entry)
    merged = []
    for entry in new_rows:
        bucket = pools.get(trinket_key(entry)) or []
        previous = bucket.pop(0) if bucket else None
        merged.append(_merge_enchant(previous, entry) if previous else copy.deepcopy(entry))
    return merged


def _keep_with_enchants(old_rows: list[dict], new_rows: list[dict]) -> list[dict]:
    """Keep the recorded items, and still take a new enchant on an item that did not change."""
    incoming = {entry.get("slot"): entry for entry in new_rows}
    kept = []
    for entry in old_rows:
        new = incoming.get(entry.get("slot"))
        if new and _same_item(entry, new):
            kept.append(_merge_enchant(entry, new))
        else:
            kept.append(copy.deepcopy(entry))
    return kept


def _score_value(scores: dict | None, entry: dict) -> float | None:
    if not scores:
        return None
    scored = scores.get(trinket_key(entry))
    if not scored:
        return None
    return scored[0]


def _setup_value(rows: list[dict], scores: dict | None) -> float | None:
    """Combined weapon score, or None when a worn piece cannot be priced.

    A two-hand weapon is the whole setup. Empty hands are absent and add nothing.
    """
    if not rows:
        return 0.0
    considered = [entry for entry in rows if is_two_hand(entry)] or rows
    total = 0.0
    for entry in considered:
        value = _score_value(scores, entry)
        if value is None:
            return None
        total += value
    return total


def _single_slots(existing: dict | None, incoming: dict) -> list[str]:
    skip = set(TRINKET_SLOTS) | set(RING_SLOTS) | set(WEAPON_SLOTS)
    found: list[str] = []
    seen: set[str] = set()
    for document in (existing, incoming):
        for entry in _equipped_rows(document):
            slot = entry.get("slot")
            if not isinstance(slot, str) or slot in skip or slot in seen:
                continue
            seen.add(slot)
            found.append(slot)
    order = {slot: index for index, slot in enumerate(SLOT_ORDER)}
    found.sort(key=lambda slot: (order.get(slot, len(order)), slot))
    return found


def _slot_row(document: dict | None, slot: str) -> dict | None:
    for entry in _equipped_rows(document):
        if entry.get("slot") == slot:
            return entry
    return None


def _choose_weapons(
    old: list[dict],
    new: list[dict],
    scores: dict | None,
    score_error: Exception | None,
    fishing: bool,
) -> tuple[list[dict], str]:
    if not old and not new:
        return [], ""
    if not old:
        return [copy.deepcopy(entry) for entry in new], "No weapons were recorded; recording the equipped setup."
    if not new:
        if fishing:
            return [copy.deepcopy(entry) for entry in old], (
                "Ignoring the equipped fishing pole. Recorded main hand and off hand stay."
            )
        return [copy.deepcopy(entry) for entry in old], (
            "Keeping recorded weapons because the equipped setup is empty."
        )
    if _slot_key_map(old) == _slot_key_map(new):
        return _merge_same_slots(old, new), "Equipped weapons match the recorded setup."
    if score_error is not None:
        return _keep_with_enchants(old, new), (
            "Keeping recorded weapons because they could not be scored against the equipped setup "
            f"({score_error})."
        )
    old_value = _setup_value(old, scores)
    new_value = _setup_value(new, scores)
    if old_value is not None and new_value is None:
        return _keep_with_enchants(old, new), (
            "Keeping recorded weapons because the equipped setup is not priced."
        )
    if new_value is not None and (old_value is None or new_value > old_value):
        return [copy.deepcopy(entry) for entry in new], "Recording equipped weapons."
    if old_value is None and new_value is None:
        return [copy.deepcopy(entry) for entry in new], "Recording equipped weapons."
    return _keep_with_enchants(old, new), (
        "Keeping recorded weapons because the equipped setup does not score higher."
    )


def _choose_pair(
    old: list[dict],
    new: list[dict],
    scores: dict | None,
    score_error: Exception | None,
    listed: set[tuple],
    label: str,
) -> tuple[list[dict], str]:
    """Rings and trinkets. Trinket messages stay the ones the existing tests expect."""
    if not old and not new:
        return [], ""
    if not old:
        return [copy.deepcopy(entry) for entry in new], f"No {label} were recorded; recording the equipped pair."
    if _same_items(old, new):
        noun = "trinkets" if label == "trinkets" else label
        return _merge_by_item(old, new), (
            f"Equipped {noun} match the recorded pair; recording the profile copy."
        )
    if score_error is not None:
        kept = "trinkets" if label == "trinkets" else label
        return _keep_with_enchants(old, new), (
            f"Keeping recorded {kept} because they could not be scored against the equipped pair "
            f"({score_error})."
        )
    verdict = _pair_verdict(old, new, scores or {}, listed)
    message = _decision_message(verdict, old, new, scores or {})
    if label != "trinkets":
        message = message.replace("trinkets", label).replace("trinket", "ring")
    if verdict in ("replace", "listed-replace"):
        return [copy.deepcopy(entry) for entry in new], message
    return _keep_with_enchants(old, new), message


def _choose_singles(
    existing: dict | None,
    incoming: dict,
    slots: list[str],
    scores: dict | None,
    score_error: Exception | None,
) -> tuple[list[dict], str]:
    rows: list[dict] = []
    kept: list[str] = []
    failed = False
    for slot in slots:
        old = _slot_row(existing, slot)
        new = _slot_row(incoming, slot)
        if old and new and _same_item(old, new):
            rows.append(_merge_enchant(old, new))
            continue
        if old and not new:
            rows.append(copy.deepcopy(old))
            kept.append(str(old.get("name") or slot))
            continue
        if new and not old:
            rows.append(copy.deepcopy(new))
            continue
        if not old or not new:
            continue
        if score_error is not None:
            rows.append(copy.deepcopy(old))
            failed = True
            kept.append(str(old.get("name") or slot))
            continue
        old_value = _score_value(scores, old)
        new_value = _score_value(scores, new)
        if slot in ARMOR_SLOTS and old_value is not None and new_value is not None:
            try:
                old_value, new_value = _armor_swap_values(
                    old, new, _equipped_rows(existing), old_value, new_value
                )
            except Exception as exc:  # noqa: BLE001 — a set-bonus failure must not drop recorded gear
                rows.append(copy.deepcopy(old))
                failed = True
                kept.append(str(old.get("name") or slot))
                if score_error is None:
                    score_error = exc
                continue
        if old_value is not None and (new_value is None or new_value < old_value):
            rows.append(copy.deepcopy(old))
            kept.append(str(old.get("name") or slot))
            continue
        rows.append(copy.deepcopy(new))
    if not kept:
        return rows, ""
    if failed:
        return rows, f"Keeping recorded gear because it could not be scored ({score_error})."
    return rows, (
        "Keeping recorded gear because the equipped item scores lower or is not priced: "
        + ", ".join(kept)
        + "."
    )


def resolve_document(existing: dict | None, document: dict, score_entries) -> tuple[dict, str]:
    """Keep recorded gear when the equipped item is a downgrade.

    score_entries(rows) -> key to (value, estimate). value None is unscorable.
    A raised exception keeps every recorded item that still needed a comparison.
    The same item still takes a newly detected enchant.
    """
    recorded = existing or {}
    weapon_old = weapon_entries(recorded)
    weapon_new = weapon_entries(document)
    trinket_old = trinket_entries(recorded)
    trinket_new = trinket_entries(document)
    ring_old = _rows_in(recorded, RING_SLOTS)
    ring_new = _rows_in(document, RING_SLOTS)
    singles = _single_slots(recorded, document)

    need: list[dict] = []
    if weapon_old and weapon_new and _slot_key_map(weapon_old) != _slot_key_map(weapon_new):
        need.extend(weapon_old + weapon_new)
    if trinket_old and not _same_trinkets(trinket_old, trinket_new):
        need.extend(trinket_old + trinket_new)
    if ring_old and not _same_items(ring_old, ring_new):
        need.extend(ring_old + ring_new)
    for slot in singles:
        old = _slot_row(recorded, slot)
        new = _slot_row(document, slot)
        if old and new and not _same_item(old, new):
            need.extend([old, new])

    scores = None
    score_error = None
    if need:
        try:
            scores = score_entries(need)
        except Exception as exc:  # noqa: BLE001 — a scoring failure must not drop recorded gear
            score_error = exc

    notes: list[str] = []
    weapons, weapon_note = _choose_weapons(weapon_old, weapon_new, scores, score_error, _has_fishing_pole(document))
    if weapon_note:
        notes.append(weapon_note)
    trinkets, trinket_note = _choose_pair(
        trinket_old, trinket_new, scores, score_error, listed_trinket_keys(), "trinkets"
    )
    if trinket_note:
        notes.append(trinket_note)
    rings, ring_note = _choose_pair(
        ring_old, ring_new, scores, score_error, listed_ring_keys(), "rings"
    )
    if ring_note:
        notes.append(ring_note)
    other, single_note = _choose_singles(recorded, document, singles, scores, score_error)
    if single_note:
        notes.append(single_note)

    updated = dict(document)
    updated["equipped"] = other + rings + trinkets + weapons
    return _public_document(updated), " ".join(notes)


def main() -> int:
    checked = utc_now()
    client_id = os.environ.get("BLIZZARD_CLIENT_ID", "").strip()
    client_secret = os.environ.get("BLIZZARD_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        log(
            "Blizzard API secrets are not set "
            "(BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET). Skipping character sync."
        )
        log(f"last_checked: {checked}")
        return 0

    try:
        token = get_token(client_id, client_secret)
        profile = api_get(token, f"/profile/wow/character/{SLUG}")
        equipment = api_get(token, f"/profile/wow/character/{SLUG}/equipment")
        specializations = api_get(token, f"/profile/wow/character/{SLUG}/specializations")
    except Exception as exc:  # noqa: BLE001 — surface API failures without secrets
        log(f"Character sync failed: {exc}")
        log(f"last_checked: {checked}")
        return 1

    document = build_document(profile, equipment, specializations, checked)
    existing = load_existing()
    document, trinket_note = resolve_sync(existing, document, score_with_node)
    log(trinket_note)
    if snapshot(existing) == snapshot(document):
        log(
            "No change in level, gear, or enchants. "
            f"level={document.get('level')} equipped={len(document['equipped'])} "
            f"spec_groups={len(document['specs'])}"
        )
        log(f"last_checked: {checked}")
        return 0

    write_document(document)
    log(
        "Updated data/character.json "
        f"(level {document.get('level')}, {len(document['equipped'])} equipped, "
        f"{len(document['specs'])} spec groups)."
    )
    log(f"last_checked: {checked}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
