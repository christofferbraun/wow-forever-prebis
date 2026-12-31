# Refresh

`scripts/refresh.mjs` does the mechanical part of the daily pre-BiS pass and the raid-list pass. It uses Node's standard library and `assets/score.js`. An AI still has to read the summary when the exit code is 10. The raid pass watches `data/raidbis.json` sources, fills missing Forever stats into `data/raid-items.json`, and flags a raid pick that an alternative outscores. Raid scoring looks up `data/raid-items.json`, then `data/items.json`, so dungeon, quest, crafted, reputation, Alterac Valley, PvP, and world-drop rows can use the pre-raid item records. A two-hand staff is compared with the raid main-hand pick plus the raid off-hand pick. The script does not rewrite raid picks.

```bash
node scripts/refresh.mjs
node scripts/refresh.mjs --apply
```

The report is a short text summary, a `---` line, then one JSON object. `--apply` writes only safe updates: `sources[].read_on` after a successful fetch, new `data/items.json` rows for listed pre-raid items that had no stats, new `data/raid-items.json` rows for listed raid items that had no stats in either item file, and `data/source-state.json`. It does not change picks, blurbs, the changelog, or `data/character.json`.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | No material change. |
| 10 | Someone should read the summary. A source's text is new or changed, an alternative scores above 100% of its pick, a pick is outscored by an unpicked alternative (including the second ring or trinket), the armor-set total is no longer the best, the ??% list gained an item, a listed item has no id and no stats, or `at_a_glance` does not match the slots. |
| 20 | Only safe mechanical updates. With `--apply` they are already written. Without it they are listed and the files are left unchanged. |
| 1 | `data/prebis.json`, `data/items.json`, `data/raidbis.json`, or `data/raid-items.json` could not be read, or the arguments are wrong. |

The first successful read of a source stores a baseline hash and does not count as a change. Later runs compare against that hash. A fetch that fails is listed and does not stop the run.

## What the script checks

Sources are fetched one host at a time, at least one second apart, after `robots.txt`. Conditional requests send the stored `ETag` and `Last-Modified`. The hash is of the page text with scripts, styles, ad blocks, comment widgets, clock timestamps, and countdown chips removed. The summary includes a short excerpt of changed text.

Item stats are filled only when a listed item has an id and `items.json` has no usable row. Name-only rows, including the Restoration Feralheart pieces, keep their slug keys and are not given ids. Healing, spell power, mp5, and crit are parsed from equip lines. Classic Era, Season of Discovery, and `static-classic` URLs are refused.

Every slot is scored with `assets/score.js`, including the set-bonus adjustment the page shows. Armor slots are also scored as full combinations, with each set bonus the piece count reaches and Unique-Equipped limits from the row text and the set decision. A higher total is flagged. When two totals are within `scoring.set_tie_margin`, the setup that reaches the higher priced set-bonus count wins, so a complete set is kept over a near-tie. Picks are not rewritten.

Rings and trinkets must be the top two distinct scores that can be worn together. Validation fails when an unpicked alternative outscores any pick. `node --test` runs the same check.

Known ??% items are listed every run. Exit 10 is only for a name that was not in the previous `data/source-state.json`.

## GitHub Actions

There is no workflow for this script. The hourly gear sync is `.github/workflows/sync-character.yml`. It commits as `Christoffer Braun <chrisbraun99@gmail.com>`, with no bot author and no trailers. This refresh should be committed the same way. Run it locally:

```bash
node scripts/refresh.mjs --apply
```

Commit `data/prebis.json`, `data/items.json`, `data/raidbis.json`, `data/raid-items.json`, and `data/source-state.json` when the exit code is 20 and those files changed. On exit 10, read the summary first. `--apply` still records the new source hashes, so the same text is not flagged again on the next run.

Finding a guide that is not already in `sources[]` is still a web search. Weekly is enough.

Blizzard item stats are used only when `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` are set. The script never prints them.

## Enchant prices

`scripts/refresh-enchant-prices.mjs` refreshes the rough Horde auction prices on the enchant list. It uses Node's standard library. There is no GitHub workflow for it: a scheduled commit would be authored by the Actions bot, and commits in this repo stay `Christoffer Braun <chrisbraun99@gmail.com>`.

```bash
node scripts/refresh-enchant-prices.mjs
node scripts/refresh-enchant-prices.mjs --apply
```

The report lists each material whose price changed. `--apply` writes `materials[].unit_copper` and `enchants.prices.as_of` in `data/prebis.json`, and `unit_copper` plus `prices.as_of` in `data/consumables.json` when those changed. It does not change enchant picks, the changelog, or `meta.updated`. It fetches `kind: "ah"` materials only. Consumable rows use the same rule, including an `economy` row with its own slug. A consumable with no listing has its price cleared and the run continues. A vendor row and a bind-on-pickup row are not fetched. An enchant listing that fails still stops the run before either file is written. Quest items, NPC fees, bind-on-pickup drops, and crafted materials are not fetched as listings. The reported all-enchants total is the sum of each counted slot's highest-scoring `options[]` entry. The weapon row ranks `Enchant Weapon -` and `Enchant 2H Weapon -` separately, and the total uses the one-hand group's best, which matches the listed one-hand weapon plus off-hand. A slot with no options still prices `rows[].mats`. When `prices.added_as_of` is older than the new snapshot, the script drops it. The script rewrites `data/prebis.json` as JSON, so `hand` and `groups` on the weapon row stay.

Each auction mat is read from `https://thott.bot/auction-house/item/<slug>`, using the page's meta description (`costs 32g 64s on US Normal Horde … as of 5:53 PM PT on December 9, 2026`). The script checks `robots.txt` first and skips a disallowed path. Quest items (`kind: "quest"`) and NPC fees (`kind: "fee"`) are not fetched. A `kind: "craft"` mat with no listing is repriced from `craft.inputs` and `craft.yield` (`Math.round(sum / yield)`). If that mat is listed, the report prints the listing and the stored price stays the craft cost.

Run it about once a week, then commit `data/prebis.json` and `data/consumables.json` when prices moved. The Enchants section shows `prices.as_of` in Eastern Time, so the page does not need a changelog line for a price refresh. Worth enchanting is computed when the page loads, from `data/character.json` and the % of BiS scorer, and does not need a refresh.
