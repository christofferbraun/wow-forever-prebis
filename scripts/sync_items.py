#!/usr/bin/env python3
"""Resolve pre-raid items and write data/items.json from the Blizzard Game Data API.

Reads BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. Those values are never
printed. If either secret is missing, the script logs that and exits 0.

Each item is resolved on its own, stopping at the first success:
known id in static-forever-us, then that same id in static-classic-us,
then an exact name match in static-forever-us, then static-classic-us
(lowest id), then static-classic1x-us (lowest id). Detail is read from
the namespace that resolved the item. Item ids that are null in
prebis.json are always searched again.
"""

from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PREBIS_PATH = ROOT / "data" / "prebis.json"
ITEMS_PATH = ROOT / "data" / "items.json"

TOKEN_URL = "https://oauth.battle.net/token"
API_HOST = "https://us.api.blizzard.com"
LOCALE = "en_US"
NS_FOREVER = "static-forever-us"
NS_CLASSIC = "static-classic-us"
NS_CLASSIC1X = "static-classic1x-us"


def log(message: str) -> None:
    print(message, flush=True)


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def norm_name(value: str) -> str:
    text = str(value or "").replace("’", "'").replace("`", "'")
    return " ".join(text.split()).casefold()


class ApiError(RuntimeError):
    def __init__(self, status: int, url: str, body: str):
        super().__init__(f"HTTP {status} for {url.split('?')[0]}: {body[:300]}")
        self.status = status
        self.body = body


def request_json(url: str, headers: dict[str, str], data: bytes | None = None, retries: int = 3) -> dict:
    method = "POST" if data is not None else "GET"
    last_error: Exception | None = None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=45) as response:
                payload = json.load(response)
            if not isinstance(payload, dict):
                raise RuntimeError(f"Expected a JSON object from {url.split('?')[0]}")
            return payload
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")
            if exc.code == 429 and attempt + 1 < retries:
                time.sleep(2 * (attempt + 1))
                last_error = ApiError(exc.code, url, body)
                continue
            raise ApiError(exc.code, url, body) from exc
        except urllib.error.URLError as exc:
            last_error = exc
            if attempt + 1 < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise
    if last_error:
        raise last_error
    raise RuntimeError(f"Request failed for {url.split('?')[0]}")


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


def api_get(token: str, path: str, namespace: str, params: dict | None = None) -> dict:
    query = {"namespace": namespace, "locale": LOCALE}
    if params:
        query.update(params)
    url = f"{API_HOST}{path}?{urllib.parse.urlencode(query)}"
    return request_json(url, {"Authorization": f"Bearer {token}"})


def display_name(value) -> str:
    if isinstance(value, dict):
        if isinstance(value.get("en_US"), str):
            return value["en_US"]
        for item in value.values():
            if isinstance(item, str):
                return item
        return ""
    return str(value or "")


def result_name_and_id(result: dict) -> tuple[str, int | None]:
    data = result.get("data") if isinstance(result.get("data"), dict) else result
    item_name = display_name(data.get("name"))
    item_id = data.get("id")
    if item_id is None and isinstance(data.get("key"), dict):
        href = str(data["key"].get("href") or "")
        tail = href.rstrip("/").split("/")[-1].split("?")[0]
        if tail.isdigit():
            item_id = int(tail)
    if item_id is None:
        return item_name, None
    return item_name, int(item_id)


def exact_ids_from_results(results: list, name: str) -> list[int]:
    target = norm_name(name)
    found: list[int] = []
    for result in results:
        if not isinstance(result, dict):
            continue
        item_name, item_id = result_name_and_id(result)
        if item_id is None or norm_name(item_name) != target:
            continue
        if item_id not in found:
            found.append(item_id)
    return found


def search_exact_ids(token: str, namespace: str, name: str) -> list[int]:
    """Every exact name match across search pages. Fuzzy hits are ignored."""
    found: list[int] = []
    page = 1
    page_size = 100
    while page <= 25:
        payload = api_get(
            token,
            "/data/wow/search/item",
            namespace,
            {
                "name.en_US": name,
                "orderby": "id",
                "_page": str(page),
                "_pageSize": str(page_size),
            },
        )
        batch = payload.get("results") or []
        for item_id in exact_ids_from_results(batch, name):
            if item_id not in found:
                found.append(item_id)
        page_count = payload.get("pageCount", payload.get("page_count"))
        if isinstance(page_count, int) and page >= page_count:
            break
        if len(batch) < page_size:
            break
        page += 1
    return found


def named(value) -> str | None:
    if isinstance(value, dict):
        name = value.get("name")
        if isinstance(name, str):
            return name
        if isinstance(name, dict):
            return display_name(name) or None
        kind = value.get("type")
        if isinstance(kind, str):
            return kind
    return None


def stat_rows(preview: dict) -> list[dict]:
    rows = []
    for stat in preview.get("stats") or []:
        if not isinstance(stat, dict):
            continue
        value = stat.get("value")
        if value in (None, 0):
            continue
        type_obj = stat.get("type") or {}
        stat_type = type_obj.get("type") if isinstance(type_obj, dict) else None
        if not stat_type and isinstance(type_obj, dict):
            stat_type = type_obj.get("name")
        if not stat_type:
            continue
        rows.append({"type": str(stat_type), "value": value})
    return rows


def effect_rows(preview: dict) -> list[str]:
    effects = []
    for spell in preview.get("spells") or []:
        if not isinstance(spell, dict):
            continue
        description = spell.get("description")
        if not isinstance(description, str) or not description.strip():
            nested = spell.get("spell")
            if isinstance(nested, dict):
                description = nested.get("description")
        if isinstance(description, str) and description.strip():
            effects.append(description.strip())
    return effects


def set_name(preview: dict) -> str | None:
    item_set = preview.get("set")
    if not isinstance(item_set, dict):
        return None
    nested = item_set.get("item_set")
    if isinstance(nested, dict) and isinstance(nested.get("name"), str):
        return nested["name"]
    display = item_set.get("display_string")
    if isinstance(display, str) and display.strip():
        return display.strip()
    return None


def armor_value(preview: dict):
    armor = preview.get("armor")
    if isinstance(armor, dict) and armor.get("value") not in (None, 0):
        return armor.get("value")
    if isinstance(armor, (int, float)) and armor:
        return armor
    return None


def simplify_item(payload: dict, namespace: str) -> dict:
    preview = payload.get("preview_item") if isinstance(payload.get("preview_item"), dict) else {}
    required = payload.get("required_level")
    if required is None:
        requirements = preview.get("requirements") if isinstance(preview.get("requirements"), dict) else {}
        level_req = requirements.get("level") if isinstance(requirements.get("level"), dict) else {}
        required = level_req.get("value")
    item_level = payload.get("level")
    if item_level is None:
        item_level = preview.get("level") or preview.get("item_level")
    subclass = named(payload.get("item_subclass")) or named(preview.get("item_subclass"))
    slot = named(payload.get("inventory_type")) or named(preview.get("inventory_type"))
    return {
        "name": payload.get("name") or preview.get("name"),
        "quality": named(payload.get("quality")) or named(preview.get("quality")),
        "item_level": item_level,
        "required_level": required,
        "slot": slot,
        "armor_type": subclass,
        "armor": armor_value(preview),
        "stats": stat_rows(preview) or stat_rows(payload),
        "effects": effect_rows(preview) or effect_rows(payload),
        "set_name": set_name(preview),
        "ns": namespace,
    }


def load_json(path: Path, fallback):
    if not path.exists():
        return fallback
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        log(f"{path.relative_to(ROOT)} is not valid JSON; starting from empty data.")
        return fallback


def write_json(path: Path, payload) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def iter_items(guide: dict):
    for slot in guide.get("slots") or []:
        pick = slot.get("pick")
        if isinstance(pick, dict):
            yield pick
        for alt in slot.get("alternatives") or []:
            if isinstance(alt, dict):
                yield alt


def collect_names(guide: dict) -> dict[str, dict]:
    """One record per item name. Keeps an already known id when present."""
    by_name: dict[str, dict] = {}
    for item in iter_items(guide):
        name = item.get("item")
        if not isinstance(name, str) or not name.strip():
            continue
        key = norm_name(name)
        current = by_name.setdefault(key, {"name": name, "item_id": None})
        if current["item_id"] is None and isinstance(item.get("item_id"), int):
            current["item_id"] = item["item_id"]
    return by_name


def fetch_item(token: str, namespace: str, item_id: int) -> dict | None:
    try:
        return api_get(token, f"/data/wow/item/{item_id}", namespace)
    except ApiError as exc:
        if exc.status == 404:
            return None
        raise


def first_existing(token: str, namespace: str, ids: list[int]) -> tuple[int, dict] | None:
    for item_id in sorted(ids):
        payload = fetch_item(token, namespace, item_id)
        if payload is not None:
            return item_id, payload
    return None


def resolve_item(token: str, name: str, known_id: int | None) -> tuple[int, str, dict] | None:
    """Stop at the first namespace that returns the item.

    A null known id always falls through to name search. A known id that
    404s in both Forever and Classic Era also falls through, so a stale id
    does not block a later exact name match.
    """
    if isinstance(known_id, int):
        for namespace in (NS_FOREVER, NS_CLASSIC):
            payload = fetch_item(token, namespace, known_id)
            if payload is not None:
                return known_id, namespace, payload
        log(f"{name}: id {known_id} returned 404 in {NS_FOREVER} and {NS_CLASSIC}.")

    searches = (
        (NS_FOREVER, "exact name"),
        (NS_CLASSIC, "exact name, lowest id"),
        (NS_CLASSIC1X, "exact name, lowest id"),
    )
    for namespace, how in searches:
        try:
            matches = search_exact_ids(token, namespace, name)
        except ApiError as exc:
            log(f"{name}: search in {namespace} failed (HTTP {exc.status}).")
            continue
        if not matches:
            continue
        if len(matches) > 1:
            log(
                f"{name}: {len(matches)} exact matches in {namespace} "
                f"({', '.join(str(item_id) for item_id in sorted(matches))}); {how}."
            )
        hit = first_existing(token, namespace, matches)
        if hit is not None:
            return hit[0], namespace, hit[1]
    return None


def apply_ids(guide: dict, ids_by_name: dict[str, int]) -> int:
    changed = 0
    for item in iter_items(guide):
        name = item.get("item")
        if not isinstance(name, str):
            continue
        resolved = ids_by_name.get(norm_name(name))
        if resolved is None or item.get("item_id") == resolved:
            continue
        item["item_id"] = resolved
        changed += 1
    return changed


def main() -> int:
    checked = utc_now()
    client_id = os.environ.get("BLIZZARD_CLIENT_ID", "").strip()
    client_secret = os.environ.get("BLIZZARD_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        log(
            "Blizzard API secrets are not set "
            "(BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET). Skipping item sync."
        )
        log(f"last_checked: {checked}")
        return 0

    guide = load_json(PREBIS_PATH, None)
    if not isinstance(guide, dict):
        log("data/prebis.json could not be read.")
        return 1

    try:
        token = get_token(client_id, client_secret)
    except Exception as exc:  # noqa: BLE001 — report the failure without secrets
        log(f"Item sync failed before lookups: {exc}")
        log(f"last_checked: {checked}")
        return 1

    existing = load_json(ITEMS_PATH, {})
    if not isinstance(existing, dict):
        existing = {}
    items_out: dict[str, dict] = {}
    ids_by_name: dict[str, int] = {}
    unresolved: list[str] = []
    fetched = 0
    kept = 0
    re_searched = 0

    names = sorted(collect_names(guide).values(), key=lambda record: record["name"])
    for record in names:
        name = record["name"]
        known = record["item_id"] if isinstance(record["item_id"], int) else None
        if known is None:
            re_searched += 1
            log(f"{name}: item id is null; resolving by name.")
        try:
            resolved = resolve_item(token, name, known)
        except ApiError as exc:
            log(f"{name}: lookup failed (HTTP {exc.status}).")
            key = str(known) if known is not None else ""
            if key and isinstance(existing.get(key), dict):
                items_out[key] = existing[key]
                ids_by_name[norm_name(name)] = known
                kept += 1
            else:
                unresolved.append(name)
            continue
        if resolved is None:
            unresolved.append(name)
            continue
        item_id, namespace, payload = resolved
        ids_by_name[norm_name(name)] = item_id
        items_out[str(item_id)] = simplify_item(payload, namespace)
        fetched += 1
        log(f"{name}: {item_id} ({namespace})")

    items_out = dict(sorted(items_out.items(), key=lambda item: int(item[0]) if item[0].isdigit() else item[0]))
    id_changes = apply_ids(guide, ids_by_name)
    items_changed = items_out != existing
    if items_changed:
        write_json(ITEMS_PATH, items_out)
    if id_changes:
        write_json(PREBIS_PATH, guide)
    log(
        f"Fetched {fetched} items, kept {kept} previous records, "
        f"re-searched {re_searched} null ids, updated {id_changes} ids in prebis.json."
    )
    if unresolved:
        log(f"Unresolved ({len(unresolved)}):")
        for name in unresolved:
            log(f"  {name}")
    else:
        log("Unresolved: none.")
    if not items_changed and not id_changes:
        log("No change in data/items.json or item ids.")
    log(f"last_checked: {checked}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
