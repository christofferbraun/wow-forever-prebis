# WoW Forever pre-raid BiS

Static Restoration Druid pre-raid list for World of Warcraft: Forever. GitHub Pages serves this repo from the **main** branch, root directory: [christofferbraun.github.io/wow-forever-prebis](https://christofferbraun.github.io/wow-forever-prebis/).

There is no build step. `index.html` loads `assets/stats.js`, `assets/score.js`, and `assets/app.js`, which renders the page from `data/prebis.json`, `data/character.json`, and `data/items.json`.

A **Balance** tab, opened with `#balance`, is a separate affordable Moonkin set for open-world farming. It reads `data/balance.json` and `data/balance-items.json` only after that tab is opened, scores them with its own caster weights, and keeps its own checkmarks (`wow-forever-prebis:balance-have`). It does not change the Restoration lists, their weights, or the character sync.

A **Raid BiS** tab, opened with `#raid`, is a separate Restoration list. It reads `data/raidbis.json` and `data/raid-items.json` only after that tab is opened, scores them with the same weights as the pre-raid list, and keeps its own checkmarks (`wow-forever-prebis:raid-have`). It does not change the pre-raid list, its checkmarks, or its percentages. Slots with no raid item yet say so. A raid pick that scores below the pre-raid pick or the equipped item is marked on that row.

## Data

- `data/prebis.json` — picks, alternatives, plan, enchants, notes, sources, and changelog. Enchant rows include materials and rough auction prices. Schema and tone rules: `data/README.md`.
- `data/items.json` — Forever item stats keyed by id. A daily research job edits this file. Missing stats render as —.
- `data/character.json` — equipped gear, level, and both talent builds for Goballistic Prfrslifeafk. A worn item fills a slot when its id or name matches the pick or an alternative.

## Sync

`.github/workflows/sync-character.yml` uses the repo secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` and never prints them. If the secrets are missing, the script logs that and exits successfully. It checks about once an hour and commits `data/character.json` only when level, gear, or enchants change. Switching which spec is marked active is not a commit by itself. GitHub's scheduler starts this public repo a couple of times a day, so a finished check queues the next one with `workflow_dispatch` an hour later. The `17 * * * *` cron stays as the backup that starts that chain again. The commit is `Christoffer Braun <chrisbraun99@gmail.com>`.

While the active spec's talent tree with the most points is Balance, the sync leaves the recorded gear and enchants unchanged. Level and spec info can still be stored on a commit that happens for another reason. The trinket rule applies when that tree is Restoration: the two slots are compared as a pair, with `assets/score.js` and the Dec 1 weights, because they can swap. When the equipped pair scores lower than the pair already in `data/character.json`, or the site cannot show that it is as good (a ??% trinket), those slots stay as recorded. An unlisted ??% trinket can be replaced by one that is on the pre-BiS trinket list and has a numeric score. A scored or listed recorded trinket is not replaced by a worse or unscorable one. Every other slot, including enchants, follows the profile.

Each equipped item records `enchant` from the equipment payload's `enchantments` array (`id`, `name`, and the tooltip line), or `null` when that item has none. It does not fetch item stats. Blizzard updates equipped gear on logout.

Item stats are not synced by the hourly workflow. `node scripts/refresh.mjs` checks the guide's sources, fills missing Forever item stats, and re-scores the list. It does not run in GitHub Actions: a scheduled commit would be authored by the Actions bot, and commits in this repo stay `Christoffer Braun <chrisbraun99@gmail.com>`. Run it locally. See `scripts/README.md`. Rules for the item rows are in `data/README.md`.

Enchant prices are separate. `node scripts/refresh-enchant-prices.mjs` reads thott.bot and rewrites the material prices in `data/prebis.json`. Run it about once a week. It also has no workflow. Each enchant slot lists up to three enchants, ranked by the same score as the gear, with the percent of that slot's best enchant and the material cost. The page decides whether a slot is worth enchanting from the synced gear and the % of BiS scorer: 85% of that slot's pick or higher. A two-hand weapon is compared with the main-hand and off-hand picks together, and the off-hand row is not a separate enchant while it is worn. The weapon list includes two-hand enchants that can be applied to a staff.

## Layout

The page shows one section at a time. On a wide screen a side menu lists them; on a phone the same list opens from a Menu button. Pre-raid sections are At a glance, Character, How to read, Slots, Sets, Plan, Enchants, Notes, Sources, and Changes. The Raid BiS tab has Slots, Sets, and Changes. The choice is the URL hash. `#prebis` is the pre-raid list, `#balance` is the affordable Balance set, and `#raid` is the raid list. A link such as `#slot-wrists`, `#enchant-head`, or `#sets` opens that section and, when the target is a fold, opens the fold. `#raid-slots`, `#raid-sets`, and `#raid-changes` stay on the raid list. Open folds stay open when a checkbox re-renders the page.

At a glance is one row per `at_a_glance[]` entry, with fill status, pick, source and odds, difficulty, and the best-scoring alternative with its % of BiS. A row that is not Pre-BiS also shows the piece the character has: its place on that slot's list (#1 is the pick, then the alternatives in list order) and its % of pre-BiS, scored the same way as the other badges, including paired rings and trinkets and set bonuses. Pre-BiS rows do not repeat that. A worn piece that is not on the list stays Open and, when the scorer can price it, shows the percent with "not on list". Slots that can take an enchant also show the synced enchant name, or No when the worn item has none. That follows the Enchants list: a scored option, or the cloak's optional resistance recipe. Shoulders, the waist, rings, trinkets, and the relic have no line. The line does not change Open, Filled, Pre-BiS, the list number, or the percent.

## % of BiS

Every alternative shows its score as a percentage of the slot pick's score. Rings and trinkets compare with the Ring 1 and Trinket 1 pick, so the same item shows the same % in the table, on the phone cards, and in the glance row. The pick itself shows no badge. The code is `assets/score.js`; the numbers live in `prebis.json` under `scoring`.

- **Weights** (per point, healing = 1): Spirit 2.94, Intellect 2.29, mp5 1.09, 1% crit 12.8. Source: [Swing Timer, WoW Forever stat weights](https://swingtimer.com/wow-forever/stat-weights/), level-60 Restoration Druid row, Forever Sims v0.39.0, computed Dec 1, 2026 (one target, 120 s, mana-limited). The Dec 10, 2026 row (Spirit 6.09, Intellect 2.76, mp5 1.78, 1% crit 12.9) was read and is not the row this list uses. Earlier cross-checks: ConquestCapped's stat priority (Nov 26, 2026) says one Spirit is worth about one healing for a Druid keeping Rejuvenation up through Bloom; the Mobalytics Forever guide's 5-minute sim puts Spirit at about 3.4 healing and 1% crit at about 11.8 healing.
- **Counted:** +healing, spell power that raises healing, Intellect, Spirit, mp5, crit %. Stamina, resistances, armor, hp5, and the damage half of healing items count zero.
- **Use effects** are averaged over one use per `fight_seconds` (300). Mana gained becomes mp5 (`mana / (fight_seconds / 5)`). Burst of Knowledge assumes `casts_per_second` (0.5) casts in its window. Mindtap Talisman's Intellect loss counts as lost crit only. These items show ≈.
- **Spirit procs.** An equip line of the form "N% chance on successful spellcast to increase your Spirit by X for D sec" is average Spirit, then the same Spirit weight as every other Spirit point. One Spirit is 2.94 healing because that is the Swing Timer Restoration Druid weight above, not a separate formula. The weight already includes what Forever Spirit does for this spec: Bloom heals for 100% of current Spirit when Rejuvenation or Regrowth expires, and Spirit also returns mana. A proc is Spirit that is present for part of the fight, so it uses that weight times its uptime.
- The proc rolls on spellcasts, at the list's `casts_per_second` (0.5), not on heal ticks. Darkmoon Card: Blue Dragon is the one on this list: 3% chance, 150 Spirit, 15 seconds ([ForeverDB item 19288](https://foreverdb.net/item/19288-darkmoon-card-blue-dragon), client build 1.60.1.71346; the item spell is [23688](https://foreverdiff.com/spells/aura-of-the-blue-dragon-23688/) and the buff is [23684](https://foreverdiff.com/spells/aura-of-the-blue-dragon-23684/), +150 Spirit). Foreverdiff for build 1.60.1.71346 (Dec 9, 2026) records no cooldown change. An earlier build moved the proc chance from 2% to 3%. The tooltip does not say "once per N sec", which Forever tooltips do say when a proc has a lockout.
- There is no internal cooldown, and the buff does not stack. The 3% roll sits on the equip spell, which stays up, and a later proc applies the same 15-second aura again, which restarts it. Uptime is the chance that the last 15 seconds contained at least one proc: `1 - exp(-casts_per_second × chance × duration)`. At these numbers that is 20.1%, or 30.2 Spirit, worth 88.9 healing. The score is marked ≈ because the cast rate is an assumption.
- Counting every proc's full 15 seconds with no restart (`150 × 0.5 × 0.03 × 15 × 2.94 = 99.2`) double-counts a proc that lands while the buff is already up. The page uses 88.9. A line that prints an internal cooldown ("once per N sec", or a cooldown) is not priced.
- **Not priced:** an item with no record in `items.json`, or an effect the model cannot read (the idols' Swiftmend and Regrowth effects, Mystic Mushroom's 5% Spirit, Fist of Revelation's hit chance, Hand of Edward the Odd's chance on hit, Lapidis Tankard of Tidesippe's seated drink), shows ??% of BiS. A zone-limited effect (Royal Seal's Spirit in Forest and Grassland areas) counts zero and marks the slot ≈.
- **Set bonuses are in the %.** When the pick is a piece of a set the list wears (`sets[].picks`), a non-set alternative loses the bonus tier at the current piece count (now the Feralheart 6-piece, +23 healing), shown as "−6-pc". An extra piece of a worn set gains the next tier, shown as "+N-pc" when that tier has a value. Bonuses priced: `N mana per 5`, `+N healing` / `+N damage and healing`, `+N Spirit`, mana procs ("chance … to restore N mana"), and a Spirit proc of the form above. A mana proc with a printed chance uses it; one without uses `scoring.proc_chance` (0.02, the Classic Era Feralheart rate, because Forever does not publish its rate) × `casts_per_second`, and is marked ≈. A Spirit proc that prints an internal cooldown is not priced. Resistances, movement speed, armor, and attack power count zero.

### Picks are ranked by score

- The pick in every slot is that slot's top score, after set bonuses. No alternative may show more than 100%.
- Alternatives are listed in score order, highest first, using the same set accounting as the badge.
- Rings and trinkets: the two highest-scoring distinct items are the Ring 1 / Ring 2 and Trinket 1 / Trinket 2 picks, in that order. Respect Unique-Equipped. The refresh validation fails when an unpicked alternative outscores any of those picks.
- Sets: score every combination of items in the armor slots (head, shoulders, chest, wrists, hands, waist, legs, feet) with the bonuses each set count reaches, and take the highest total. Set pieces are picks only when that total wins. Record the totals in `sets[].decision`.
- Slots where the pick cannot be scored (the relic, whose idols have no priced effect) keep the guide order.
- The daily refresh re-scores and re-ranks whenever `items.json`, the slot pools, `sets[]`, or `scoring` changes. If the ranking changes, it updates `at_a_glance[]`, the slot blurbs, the farming plan, `sets[].picks` and `decision`, and adds a changelog entry. Guide picks that differ from the score order stay mentioned in the slot blurb.

When the research job changes weights or the fight assumption, edit `scoring` in `prebis.json`, add a changelog entry, and keep the README line above in step. New effect wording that the parser does not know shows ??% of BiS until `assets/score.js` learns it; that is deliberate.

## Progress

Checkmarks are stored in this browser (`localStorage` key `wow-forever-prebis:have`). Enchants are read from `data/character.json` and are not stored in the browser. A slot counts as filled when its pick or any acceptable alternative is checked or equipped. Rings and trinkets need two different pieces. The page loads `data/*.json` with a cache-busting query so a synced file shows up without a hard refresh.

## Pages

`.nojekyll` is present so GitHub Pages does not run Jekyll. Source should be the `main` branch, folder `/`.
