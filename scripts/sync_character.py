#!/usr/bin/env python3
"""Fetch Goballistic's WoW Forever profile and update data/character.json.

Uses BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. The secrets are never
printed. When they are missing, the script logs that and exits 0.

The file is rewritten only when level, equipped gear, or enchants differ from
the copy already on disk. synced_at, last_login, and spec info alone do not
count, including which spec is marked active. A write still stores the latest
level and spec info.

While the active spec's talent tree with the most points is Balance, the
recorded gear and enchants stay as they are. The trinket rule applies on
Restoration syncs: the two slots can swap, so they are scored together with
assets/score.js, data/prebis.json, and data/items.json. When the equipped pair
scores lower than the pair already recorded, or the site cannot show that the
new pair is as good, the recorded trinkets stay. An unlisted trinket shown as
??% may be replaced by a trinket that is on the pre-BiS trinket list and has a
numeric score. A scored or listed recorded trinket is not replaced by a worse
or unscorable one. Every other slot, including enchants, follows the profile.

Enchant data is the equipment payload's enchantments array: display_string,
enchantment_id, and source_item.name. That is the field the guild tracker
shows when an item tooltip says "Enchanted: …". Unenchanted items omit it.
"""

from __future__ import annotations

import base64
import copy
import json
import os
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

# Asks assets/score.js, the same function the page uses. A null value is the
# page's ??%: no items.json row, an effect the model cannot price, or a total
# that is not positive. SCORE_ROOT is the repo root. Optional request.records
# overrides items.json for tests and is keyed by item id.
SCORE_PROGRAM = r"""
import fs from "node:fs";
import vm from "node:vm";

const root = process.env.SCORE_ROOT;
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(root + "/assets/score.js", "utf8"), context);
const scoreApi = context.PrebisScore;
const guide = JSON.parse(fs.readFileSync(root + "/data/prebis.json", "utf8"));
const items = JSON.parse(fs.readFileSync(root + "/data/items.json", "utf8"));
const cfg = scoreApi.config(guide);

function norm(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

const byName = new Map();
for (const record of Object.values(items)) {
  if (record && record.name) byName.set(norm(record.name), record);
}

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
        rows.append(
            {
                "slot": slot,
                "item_id": item.get("id"),
                "name": entry.get("name"),
                "quality": quality,
                "enchant": enchant_from(entry),
            }
        )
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
        return document, (
            "Balance is the active spec, and no gear was recorded yet, "
            "so the equipped list is recorded."
        )
    updated = dict(document)
    updated["equipped"] = _sort_equipped(recorded)
    return updated, (
        "Balance is the active spec, so recorded gear and enchants stay. "
        "Level and spec info can still update. The trinket rule applies when Restoration is active."
    )


def resolve_sync(existing: dict | None, document: dict, score_entries) -> tuple[dict, str]:
    """Balance keeps recorded gear. Otherwise the trinket rule runs."""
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


def listed_trinket_keys(guide: dict | None = None) -> set[tuple]:
    """Item keys on the pre-BiS trinket lists: each pick and alternative.

    A key is the same identity trinket_key uses. Both the id and the name are
    stored so a profile row matches whether or not it has an item id.
    """
    if guide is None:
        guide = json.loads((ROOT / "data" / "prebis.json").read_text(encoding="utf-8"))
    keys: set[tuple] = set()
    for slot in guide.get("slots") or []:
        if not isinstance(slot, dict):
            continue
        if slot.get("id") not in ("trinket-1", "trinket-2") and slot.get("group") != "trinkets":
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
        return scores[key][0]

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


def resolve_document(existing: dict | None, document: dict, score_entries) -> tuple[dict, str]:
    """Apply the trinket rule. score_entries(rows) -> key to (value, estimate).

    value None is unscorable. A raised exception keeps the recorded trinkets.
    """
    old = trinket_entries(existing)
    new = trinket_entries(document)
    if not old:
        return document, "No trinkets were recorded; recording the equipped pair."
    if _same_trinkets(old, new):
        return document, "Equipped trinkets match the recorded pair; recording the profile copy."
    try:
        scores = score_entries(old + new)
        verdict = _pair_verdict(old, new, scores, listed_trinket_keys())
    except Exception as exc:  # noqa: BLE001 — a scoring failure must not drop recorded trinkets
        return with_trinkets(document, old), (
            "Keeping recorded trinkets because they could not be scored against the equipped pair "
            f"({exc})."
        )
    message = _decision_message(verdict, old, new, scores)
    if verdict in ("replace", "listed-replace"):
        return document, message
    return with_trinkets(document, old), message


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
