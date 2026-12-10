#!/usr/bin/env python3
"""Fetch Goballistic's WoW Forever profile and update data/character.json.

Uses BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. The secrets are never
printed. When they are missing, the script logs that and exits 0.

The file is rewritten only when level, equipped gear, enchants, or specs
differ from the copy already on disk. synced_at and last_login alone do not
count.

Enchant data is the equipment payload's enchantments array: display_string,
enchantment_id, and source_item.name. That is the field the guild tracker
shows when an item tooltip says "Enchanted: …". Unenchanted items omit it.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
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
    """Fields that should create a commit. synced_at and last_login are ignored."""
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
        "specs": document.get("specs"),
        "equipped": equipped,
    }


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
    if snapshot(existing) == snapshot(document):
        log(
            "No change in level, gear, enchants, or specs. "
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
