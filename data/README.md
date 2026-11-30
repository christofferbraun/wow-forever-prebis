# Guide data

The site renders from `prebis.json`, `character.json`, and `items.json`. Keep every guide fact. Do not invent drops, odds, or difficulty. If the summary and a slot table word the same item differently, keep both wordings.

## Tone

Prose in `prebis.json` is neutral reference copy. State the fact, the source disagreement, and which row is the pick. Do not add first person, personal names, owner references, or opinion phrasing ("I think", "my judgement", "you can", "don't count on it"). Imperatives that only restate a step ("Keep every Wildheart drop") are fine. Automated edits should match that tone and add a `changelog` entry.

## `items.json`

Keyed by item id string. The page shows — when an id is missing or the file has no record. Do not hand-write guessed stats; `scripts/sync_items.py` fills this file from the Game Data API.

```json
{
  "18723": {
    "name": "Animated Chain Necklace",
    "quality": "Rare",
    "item_level": 62,
    "required_level": 57,
    "slot": "Neck",
    "armor_type": "Miscellaneous",
    "armor": null,
    "stats": [
      { "type": "STAMINA", "value": 7 },
      { "type": "SPIRIT", "value": 6 }
    ],
    "effects": ["Increases healing done by spells and effects by up to 33."],
    "set_name": null,
    "ns": "static-classic-us"
  }
}
```

| Field | Meaning |
| --- | --- |
| `name` | Item name from the API. |
| `quality` | Quality name, such as Rare. |
| `item_level` | Item level (`level` on the item payload). |
| `required_level` | Required level, or null. |
| `slot` | Inventory type name. |
| `armor_type` | Item subclass (Cloth, Leather, Miscellaneous, and so on). |
| `armor` | Armor value, or null when the item has none. |
| `stats` | Nonzero `{type, value}` rows from the preview stats. `type` is the API enum (`INTELLECT`, `SPIRIT`, `STAMINA`, …). |
| `effects` | Spell or equip description strings, including healing and mana per 5. |
| `set_name` | Set name, or null. |
| `ns` | Namespace that resolved the item: `static-forever-us`, `static-classic-us`, or `static-classic1x-us`. The page marks `static-classic-us` with †. |

The page condenses a record to one line, healer stats first: item level, +healing, Intellect, Spirit, mana per 5, crit, Stamina, then any other nonzero stat. A stat on an alternative that is higher than the pick is highlighted. The sync also writes resolved ids back onto `item_id` in `prebis.json`.

## `prebis.json` schema

Dates are `YYYY-MM-DD` unless a source's own update line is not a plain date (`sources[].updated` keeps that phrase, or `null`).

## Top level

| Field | Type | Meaning |
| --- | --- | --- |
| `meta` | object | Title, class, spec, race, `updated`, `raid_open`, `summary`. `character` stays null; the armory name is only in `character.json`. |
| `difficulty_legend` | object | `intro` is the legend sentence. `levels[]` is `{key, label, description}`. Keys: `easy`, `medium`, `hard`, `very_hard`. |
| `reals_note` | string | Note under the glance table defining Tarnished Undermine Reals. |
| `slots_intro` | string | Paragraph above the slot-by-slot tables. |
| `at_a_glance` | array | One row per equipment slot in the summary table. |
| `slots` | array | One object per equipment slot (17: two rings, two trinkets). |
| `farming_plan` | object | `{intro, steps[]}`. `steps` are the numbered plan, without the numbers. |
| `enchants` | object | `{intro, rows[]}`. Each row is `{slot, enchant, also_fine}`. Use `"—"` when the source has no swap. |
| `notes` | string[] | Horde notes, one bullet each. |
| `sources_intro` | string | Line above the source list. |
| `sources` | array | `{name, url, updated, read_on}`. |
| `changelog` | array | Newest first. `{date, title, changes[]}`. Add an entry whenever the guide data changes. |

`meta.raid_open` is `2026-12-09` because the notes say raids open Dec 9 and the guide date is Nov 30, 2026. If that date moves, change `meta.raid_open` and leave the notes sentence as the sources wrote it unless you are editing the note itself.

## `at_a_glance[]`

```json
{
  "slot": "Head",
  "slot_id": "head",
  "pick": "Living Crown",
  "where": "…",
  "odds": "…",
  "difficulty": "Medium"
}
```

`slot_id` must match `slots[].id`. `difficulty` may be a single label or a compound such as `"Medium → Very hard"`.

When the summary cell names more than one item, set `pick` to the full cell text and `pick_parts` to the item names in order, for example `"Robes of the Exalted → Embrace of the Wind Serpent"` with `pick_parts: ["Robes of the Exalted", "Embrace of the Wind Serpent"]`. Omit `pick_parts` for a single item.

## `slots[]`

```json
{
  "id": "head",
  "name": "Head",
  "section": "head",
  "section_title": "Head",
  "blurb": "Prose under the heading, or null.",
  "table": true,
  "group": null,
  "pick": { "item": "…", "where": "…", "odds": "…", "difficulty": "Medium", "notes": null, "item_id": null },
  "alternatives": []
}
```

- `id` is unique and stable. Checkmarks and glance status use it.
- Slots that share one heading and one table use the same `section` and `section_title`. The first slot in that section has the `blurb` and `"table": true`. Later slots in the section set `"table": false` and `"blurb": null` so the table is not drawn twice. Ring 2 and Trinket 2 are like this. Their `pick` and `alternatives` must still list the full pool, because progress reads every slot.
- `group` is `null`, `"rings"`, or `"trinkets"`. A group needs one distinct obtained item per slot in the group. The page prefers each slot's `pick`, then fills the rest with other obtained items from the pool. A normal slot (`group: null`) is filled by its pick or any alternative.
- The displayed table is `[pick, ...alternatives]` of the slot with `"table": true`. The first row is the pick. Keep that order.

### Item objects

`pick` and each `alternatives[]` entry:

| Field | Type | Meaning |
| --- | --- | --- |
| `item` | string | Exact item name. This is the checkbox key. |
| `where` | string | Source text from that table. Glance and detail often differ; do not merge them. |
| `odds` | string | Odds, cost, `Quest`, `Craft`, `Buy`, `Rep`, or `"—"` when the source cell is an em dash. |
| `difficulty` | string | `Easy`, `Medium`, `Hard`, or `Very hard`. |
| `notes` | string or null | Extra note for that row. Use `null` when the prose already lives in `blurb`. |
| `item_id` | number or null | Classic item id only when the name matches a known item. Otherwise `null`. |

Item links: a non-null `item_id` links to `https://www.wowhead.com/classic/item=<id>`. `null` links to `https://www.wowhead.com/classic/search?q=<name>`. Do not guess Forever-only ids (Pix Xizzix pieces, Restoration Feralheart names, new crafts). The same name must keep the same id everywhere it appears.

An item is "obtained" when its checkbox is stored in the browser or it matches `character.json`.

## `character.json`

Written by `scripts/sync_character.py`. The page fetches it and ignores a missing file. Do not hand-edit it during a sync window; the hourly job overwrites it when level, gear, or specs change.

```json
{
  "synced_at": "2026-11-30T08:18:00Z",
  "name": "Goballistic Prfrslifeafk",
  "region": "US",
  "ruleset": "Normal",
  "level": 54,
  "last_login": null,
  "armory": "https://worldofwarcraft.blizzard.com/en-us/forever/us/armory/character/goballistic-prfrslifeafk",
  "specs": [
    {
      "active": false,
      "trees": [
        { "name": "Balance", "points": 11 },
        { "name": "Restoration", "points": 33 }
      ]
    }
  ],
  "equipped": [
    { "slot": "HEAD", "item_id": 10751, "name": "Gemburst Circlet", "quality": null }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `synced_at` | ISO UTC time of the last write. Not a reason to commit by itself. |
| `name` | Display name. The sync keeps `Goballistic Prfrslifeafk`. |
| `region` | `US`. |
| `ruleset` | `Normal`. |
| `level` | From the profile. A level change is committed. |
| `last_login` | `last_login_timestamp` from the profile, in milliseconds, or `null`. A login-only change is not committed. |
| `armory` | Forever armory URL. |
| `specs` | One entry per `specialization_groups[]` item: `{active, trees: [{name, points}]}`. `name` is `specialization_name`, `points` is `spent_points`. A spec change is committed. |
| `equipped` | `{slot, item_id, name, quality}`. `slot` is the Blizzard `slot.type` (`HEAD`, `NECK`, `SHOULDER`, `BACK`, `CHEST`, `WRIST`, `HANDS`, `WAIST`, `LEGS`, `FEET`, `FINGER_1`, `FINGER_2`, `TRINKET_1`, `TRINKET_2`, `MAIN_HAND`, `OFF_HAND`, `RANGED`). `quality` is `quality.type` or `null`. |

The page maps those slot types onto the guide slots (`RANGED` is the relic). A worn item fills a slot when its `item_id` matches a listed id, or when the name matches ignoring case. The manual checkbox is separate and still stored in the browser. The character card shows both spec groups, for example `Resto 11/33 (inactive)` and `Balance 32/13 (active)`.

## Updating

1. Edit the fields above. Do not drop a row to "clean up" a disagreement between sources.
2. Prepend a `changelog` entry with the date, a short title, and what changed.
3. Set `meta.updated` to that date.
4. Commit `data/prebis.json`. The page has no build.
