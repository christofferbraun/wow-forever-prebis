# Guide data

The site renders from `prebis.json`, `character.json`, and `items.json`. Keep every guide fact. Do not invent drops, odds, or difficulty. If the summary and a slot table word the same item differently, keep both wordings.

## Tone

Prose in `prebis.json` is neutral reference copy. State the fact, the source disagreement, and which row is the pick. Do not add first person, personal names, owner references, or opinion phrasing ("I think", "my judgement", "you can", "don't count on it"). Imperatives that only restate a step ("Keep every Wildheart drop") are fine. Automated edits should match that tone and add a `changelog` entry.

## `items.json`

Keyed by Forever item id string. An item that the list keeps without an id (`item_id: null`, for example the Restoration Feralheart pieces) is keyed by a lowercase slug of its name, such as `feralheart-headdress`; the page matches those records by `name`, so `name` must equal the list's `item` text. The page shows — when the file has no record for the item. `scripts/refresh.mjs` fills rows that are missing stats. It does not replace rows already in the file, and it does not run in GitHub Actions. The hourly character sync does not write this file and does not attach stats to equipped gear.

```json
{
  "252561": {
    "name": "Living Crown",
    "quality": "Epic",
    "item_level": 61,
    "required_level": 56,
    "slot": "Head",
    "armor_type": "Leather",
    "armor": 152,
    "stats": [
      { "type": "INTELLECT", "value": 18 },
      { "type": "SPELL_DAMAGE_DONE", "value": 25 },
      { "type": "SPELL_HEALING_DONE", "value": 73 },
      { "type": "SPIRIT", "value": 14 }
    ],
    "effects": [],
    "set_name": null,
    "source": "https://us.api.blizzard.com/data/wow/item/252561?namespace=static-forever-us&locale=en_US",
    "checked": "2026-11-30"
  }
}
```

| Field | Meaning |
| --- | --- |
| `name` | Item name as printed on the Forever source. |
| `quality` | Quality name, such as Rare or Epic. |
| `item_level` | Item level. |
| `required_level` | Required level, or null. |
| `slot` | Inventory slot name (Head, Neck, Shoulder, Back, Chest, Wrist, Hands, Waist, Legs, Feet, Finger, Trinket, Main Hand, Off Hand, Relic). |
| `armor_type` | Cloth, Leather, Miscellaneous, or null when the source does not say. |
| `armor` | Armor value, or null. |
| `stats` | Nonzero `{type, value}` rows. `type` is `INTELLECT`, `SPIRIT`, `STAMINA`, `SPELL_HEALING_DONE`, `SPELL_DAMAGE_DONE`, `SPELL_CRIT_RATING` or `CRIT`, `MANA_REGEN` for mp5 when the source lists it as a stat, plus any other printed stat. |
| `effects` | Equip or use sentences copied from the source, including healing, spell power, and mana per 5 when those are not already in `stats`. |
| `set_name` | Set name, or null. |
| `source` | Exact URL the numbers were read from. |
| `checked` | Date of that read, `YYYY-MM-DD`. |

The page condenses a record to one line, healer stats first: item level, +healing, Intellect, Spirit, mana per 5, crit, Stamina, spell power, then any other nonzero stat. Healing, spell power, and mp5 are taken from `stats` or parsed from `effects` (for example "Increases healing done by spells and effects by up to 33." and "Restores 4 mana per 5 sec."). A stat on an alternative that is higher than the pick is highlighted. A record with no usable numbers still shows —.

### Daily research job

`node scripts/refresh.mjs` reads missing rows from Wowhead Forever item XML (`https://www.wowhead.com/forever/item=<id>&xml`) and, when `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` are set, from the `static-forever-us` item API. It does not print those secrets, and it does not run in GitHub Actions. See `scripts/README.md`. A person still edits rows that are already filled.

- Forever sources only. Use item pages on foreverdb.net, wowdb.dev, wowforeverbislist, or the wow4ever item tooltip, and Forever Wowhead when that site has the item. The URL goes in `source`.
- Never copy Classic Era, Season of Discovery, or retail stats. Do not use `static-classic-us`, `static-classic1x-us`, or a Classic Wowhead page as a stat source.
- Record the healer line the page can show: item level, +healing, spell power, intellect, spirit, mp5, crit, stamina, and any other nonzero stat printed on the item. Parse +healing, spell power, and mp5 from effect text into `stats` or leave the sentence in `effects`.
- Leave the item out of the file when the source does not show the number. Do not guess an id, a quality, or a stat.
- The object key is the Forever item id. Do not add a row under a Classic Era or Season of Discovery id. When the list keeps an item without an id, key the record by the name slug and do not add an id field.
- When a Forever page prints a set name, copy it into `set_name` exactly.
- Set `checked` to the date of the read. Replace `source` when a later read uses a different page.
- Rows already in the file that came from the Forever Game Data API (`namespace=static-forever-us`) may stay until the job rechecks them. Drop any row whose source is Classic Era or Season of Discovery.

## `prebis.json` schema

Dates are `YYYY-MM-DD` unless a source's own update line is not a plain date (`sources[].updated` keeps that phrase, or `null`).

## Top level

| Field | Type | Meaning |
| --- | --- | --- |
| `meta` | object | Title, class, spec, race, `updated`, `raid_open`, `summary`. `character` stays null; the armory name is only in `character.json`. |
| `difficulty_legend` | object | `intro` is the legend sentence. `levels[]` is `{key, label, description}`. Keys: `easy`, `medium`, `hard`, `very_hard`. |
| `reals_note` | string | Note under the glance table defining Tarnished Undermine Reals. |
| `slots_intro` | string | Paragraph above the slot-by-slot tables. |
| `scoring` | object | % of BiS model. See `scoring` below. Omit it to hide the badges. |
| `at_a_glance` | array | One row per equipment slot in the At a glance table at the top of the page. |
| `slots` | array | One object per equipment slot (17: two rings, two trinkets). |
| `farming_plan` | object | `{intro, steps[]}`. `steps` are the numbered plan, without the numbers. |
| `sets_intro` | string | Line above the Set bonuses section. |
| `sets` | array | One object per item set that touches the list. See `sets[]` below. |
| `enchants` | object | Enchant list, materials, and rough prices. See `enchants` below. |
| `notes` | string[] | Horde notes, one bullet each. |
| `sources_intro` | string | Line above the source list. |
| `sources` | array | `{name, url, updated, read_on}`. |
| `changelog` | array | Newest first. `{date, title, changes[]}`. Add an entry whenever the guide data changes. |

`meta.raid_open` is `2026-12-09` because the notes say raids open Dec 9 and the guide date is Nov 30, 2026. If that date moves, change `meta.raid_open` and leave the notes sentence as the sources wrote it unless you are editing the note itself.

## `scoring`

```json
{
  "weights": { "healing": 1, "spirit": 2.2, "intellect": 1, "mp5": 2.7, "crit_pct": 7 },
  "fight_seconds": 300,
  "casts_per_second": 0.5,
  "proc_chance": 0.02,
  "proc_note": "Where the proc chance comes from.",
  "set_tie_margin": 2,
  "set_tie_note": "When two armor setups differ by at most this many points, prefer the higher priced set-bonus count.",
  "source": { "name": "Independent Forever Restoration model and a survey of third-party weights", "date": "2026-12-14" },
  "note": "Sentence shown after the weights in How to read this list."
}
```

Weights are healing-equivalents per point (`crit_pct` per 1% crit). `proc_chance` is the chance per cast used for a mana proc whose text prints no chance; it is an estimate until Forever publishes a rate. `set_tie_margin` is the armor-set near-tie: within that many points, the setup that reaches the higher priced set-bonus count wins, so a complete set is kept. The current weights come from an independent Forever Restoration model plus a survey of third-party weights (Dec 14, 2026). When they change, update `source`, the README "% of BiS" section, and the changelog. The page computes every % from `items.json` at load, so a stat refresh updates the badges with no other edit. Method details are in the top-level README.

A spellcast Spirit proc ("N% chance on spellcast to increase Spirit by X for D sec") is priced in `assets/score.js`. It uses these weights for the Spirit and `casts_per_second` for the cast rate. No internal cooldown: a proc during the buff restarts it, and uptime is `1 - exp(-casts_per_second × chance × duration)`. That uptime times the Spirit amount is the average Spirit. The score is an estimate, because the cast rate is an assumption. A line that prints "once per N sec" or a cooldown is not priced. Do not invent a separate Spirit-to-healing conversion; the Spirit weight is the conversion.

## `sets[]`

```json
{
  "name": "Feralheart Raiment",
  "kind": "Tier 0.5, Druid only (Restoration version)",
  "pieces": ["Feralheart Headdress", "Feralheart Mantle"],
  "picks": ["Feralheart Mantle"],
  "bonuses": [{ "count": 3, "text": "Restores 8 mana per 5 sec." }],
  "decision": "How many pieces the list wears and the stat trade-off against the best non-set items.",
  "sources": ["https://foreverdb.net/set/1667"]
}
```

- `pieces` are the set items as named on the Forever source; names that appear in a slot table are linked on the page.
- `picks` are the pieces that are slot picks. The page marks bonuses with `count` at or below `picks.length` as active. The % of BiS badges read `picks` and `bonuses` too: a bonus is priced only when its text has `N mana per 5`, `+N healing` / `+N damage and healing`, `+N Spirit`, a mana proc (`chance … to restore N mana`), or a Spirit proc (`N% chance on spellcast to increase Spirit by X for D sec`, with no printed cooldown).
- `bonuses` come from a Forever source (ForeverDB set page, Forever Wowhead tooltip, or the `static-forever-us` item-set endpoint). Never Classic Era or Season of Discovery set text.
- `decision` states the outcome and the numbers behind it in neutral copy.

### Set bonuses in picks

Count set bonuses before choosing a pick. Picks are ranked by the `scoring` weights; see "Picks are ranked by score" in the top-level README.

1. Score every combination of the items listed in the armor slots, adding every bonus each set's piece count reaches (a mana proc at `scoring.proc_chance` when the text prints no chance; a Spirit proc at the uptime in the scoring section).
2. The highest total sets the picks. When two totals are within `scoring.set_tie_margin`, the setup that reaches the higher priced set-bonus count wins. Set pieces are picks only when the set total wins against the best non-set items.
3. Put the winning total and the runner-up totals in `sets[].decision`, set `sets[].picks`, and note the trade-off in each affected slot `blurb`.
4. Re-run this whenever stats, weights, a slot pool, or a set changes. Swapping one piece can drop a bonus tier.
5. Order each slot's `alternatives` by score after set accounting, so no alternative shows more than 100%.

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
- `group` is `null`, `"rings"`, or `"trinkets"`. A group needs one distinct obtained item per slot in the group. The page prefers each slot's `pick`, then fills the rest with other obtained items from the pool. A normal slot (`group: null`) is filled by its pick or any alternative. The picks in a group are the top scores in that pool, in order, after set bonuses and Unique-Equipped limits. An unpicked alternative that outscores a pick is a validation error.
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

Item links: a non-null `item_id` links to `https://www.wowhead.com/forever/item=<id>`. `null` links to `https://www.wowhead.com/forever/search?q=<name>`. Do not guess Forever-only ids (Pix Xizzix pieces, Restoration Feralheart names, new crafts). The Restoration Feralheart pieces stay at `item_id: null`; their stats live in `items.json` under name slugs. The same name must keep the same id everywhere it appears.

An item is "obtained" when its checkbox is stored in the browser or it matches `character.json`.

## `enchants`

```json
{
  "intro": "Sentence under the Enchants heading.",
  "worth_cutoff": 85,
  "prices": { "as_of": "2026-12-09T17:53:00-08:00", "source": "thott.bot, US Normal Horde" },
  "materials": [
    { "name": "Dream Dust", "slug": "dream-dust", "kind": "ah", "unit_copper": 3297, "note": null }
  ],
  "rows": [
    {
      "slot": "Head",
      "slot_id": "head",
      "in_total": true,
      "options": [
        {
          "enchant": "Lesser Arcanum of Voracity (Spirit)",
          "stats": "+8 Spirit",
          "score_stats": [{ "type": "SPIRIT", "value": 8 }],
          "mats": [{ "qty": 4, "name": "Dream Dust" }]
        }
      ]
    }
  ]
}
```

- `slot_id` matches `slots[].id`. The page scores the piece equipped in that slot.
- `options[]` is the enchant pool for the slot. Each option is `{enchant, stats, score_stats, mats}`. `stats` is the tooltip line. `score_stats` is `{type, value}` rows in the same shape as `items.json` `stats`, limited to stats the scorer counts (healing, Intellect, Spirit, mp5, crit). Spell damage on a healing enchant is left out of `score_stats`, so it is not scored twice. The page ranks options by `assets/score.js`, highest score first, and shows the top three in that order with the score, the percent of the slot's best, the rough gold cost, and score per gold. Best value marks the highest score per gold and does not change the order. Materials for those options stay one click away on the same slot.
- The weapon row is the exception. Options named `Enchant Weapon - …` are the one-hand group (`hand: "one"`). Options named `Enchant 2H Weapon - …` are the two-hand group (`hand: "two"`). `hand` wins when it is `one` or `two`, so a refresh that keeps the field keeps the split. Each group ranks by score on its own, and the percent, cost, and score per gold stay inside the group. One-hand is the primary group because the listed setup is a one-hand weapon plus an off-hand. `groups[]` is `{id, label, note}` for those two headings. The all-enchants total uses the one-hand best. Worth enchanting and the at-a-glance enchant count use the group that matches the equipped weapon: one-hand for a main-hand or one-hand weapon, two-hand when the worn weapon's slot is Two-Hand. A two-hand weapon still covers the off-hand row.
- `mats[]` is `{qty, name}`, on an option or, for a slot with no scoring enchant, on the row. `name` matches `materials[].name`. Prices are not copied onto the row.
- `note` is a short line. Shoulders and the back have no scoring option, so the note is the whole row. The weapon row's two-hand group note says those enchants are only for a staff or other two-hander.
- `in_total` is false for a row left out of the all-enchants total. Shoulders have no enchant. The back row is `optional: true` and is a resistance filler, so it is left out of that total. A worth-enchanting total still includes an optional row when the equipped piece qualifies. The all-enchants total sums the highest-scoring option in each counted slot.
- `materials[].kind` is `ah`, `craft`, `fee`, `quest`, or `bop`. `unit_copper` is the price of one, or null when the mat is not priced. 100 copper is 1 silver, 100 silver is 1 gold. `slug` is the thott.bot path segment (`https://thott.bot/auction-house/item/<slug>`). `note` is a short source note, shown as a tooltip. `component: true` marks a mat that exists only to price a craft. `craft` is `{yield, inputs: [{name, qty}]}`.
- `prices.as_of` is the auction snapshot instant. `prices.source` is the house. `prices.added_as_of`, when set and different from `as_of`, is the later read used for materials that were not in the earlier snapshot. The page says the prices are rough and refreshed weekly, counts Whipper Root Tubers and says they are quest items and not priced, marks a cost with `+` when a material has no price, and says an optional row is outside the all-enchants total.
- Worth enchanting is not stored. The page computes it from `character.json` and the % of BiS scorer. At `worth_cutoff` or higher is yes. Below that is no. Unknown means the slot is empty, the main hand is a fishing pole or another non-weapon, or the scorer cannot price the piece (no `items.json` record, or an effect it does not read). The percent is the equipped piece against that slot's pick, with the same set-bonus adjustment as the slot table. A two-hand weapon is the exception: the slot table does not list staffs, and the notes score one against the main-hand pick plus the off-hand pick. The page uses that sum. While a two-hand weapon is equipped, the off-hand row is not applicable and is left out of the worth-enchanting total.
- `node scripts/refresh-enchant-prices.mjs` rewrites `unit_copper` and `prices.as_of` from thott.bot. It does not change layout, picks, or the changelog. See `scripts/README.md`.

## `character.json`

Written by `scripts/sync_character.py`. The page fetches it and ignores a missing file. Do not hand-edit it during a sync window. The hourly job overwrites it when level, gear, or enchants change. While the active spec's talent tree with the most points is Balance, recorded gear and enchants stay. On a Restoration sync, every slot is scored with `assets/score.js`, `data/items.json`, and `data/raid-items.json`. Armor slots also count priced set bonuses, so a piece that completes a bonus can replace a higher raw item score. A lower score does not overwrite the recorded item, and an unpriced or utility item does not replace a scored one. Trinkets are compared as a pair: when the equipped pair scores lower than the pair already in this file, or the site cannot show that the new pair is as good, those two slots stay as recorded. An unlisted ??% trinket can be replaced by one that is on the pre-BiS trinket list and has a numeric score. A scored or listed recorded trinket is not replaced by a worse or unscorable one.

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
    {
      "slot": "HEAD",
      "item_id": 10751,
      "name": "Gemburst Circlet",
      "quality": null,
      "enchant": null
    },
    {
      "slot": "CHEST",
      "item_id": 13346,
      "name": "Robes of the Exalted",
      "quality": "RARE",
      "enchant": {
        "id": 1893,
        "name": "Enchant Chest - Major Intellect",
        "display": "Enchanted: Intellect +10"
      }
    }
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
| `specs` | One entry per `specialization_groups[]` item: `{active, trees: [{name, points}]}`. `name` is `specialization_name`, `points` is `spent_points`. The page marks the group with `active: true`. A spec change, including that flag, is not a commit by itself. |
| `equipped` | `{slot, item_id, name, quality, enchant}`. `slot` is the Blizzard `slot.type` (`HEAD`, `NECK`, `SHOULDER`, `BACK`, `CHEST`, `WRIST`, `HANDS`, `WAIST`, `LEGS`, `FEET`, `FINGER_1`, `FINGER_2`, `TRINKET_1`, `TRINKET_2`, `MAIN_HAND`, `OFF_HAND`, `RANGED`). `quality` is `quality.type` or `null`. `enchant` is `null` when the item has no enchantment. Otherwise it is `{id, name, display}`: `id` is `enchantment_id`, `name` is `source_item.name` (or `null` when Blizzard omits the source item), and `display` is `display_string` (for example `Enchanted: Intellect +10`). A permanent enchant wins over a temporary oil. An enchant change is committed. The API href on `source_item` is not stored. |

The page maps those slot types onto the guide slots (`RANGED` is the relic). A worn item fills a slot when its `item_id` matches a listed id, or when the name matches ignoring case. The manual checkbox is separate and still stored in the browser. On At a glance, an enchantable slot shows `enchant.name`, or No when `enchant` is null. A file written before enchants were recorded has no `enchant` key, and those rows stay blank. The character card shows both spec groups, for example `Resto 11/33 (inactive)` and `Balance 32/13 (active)`.

## Updating

1. Edit the fields above. Do not drop a row to "clean up" a disagreement between sources.
2. Prepend a `changelog` entry with the date, a short title, and what changed.
3. Set `meta.updated` to that date.
4. Commit `data/prebis.json`. The page has no build.
