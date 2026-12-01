# WoW Forever pre-raid BiS

Static Restoration Druid pre-raid list for World of Warcraft: Forever. GitHub Pages serves this repo from the **main** branch, root directory: [christofferbraun.github.io/wow-forever-prebis](https://christofferbraun.github.io/wow-forever-prebis/).

There is no build step. `index.html` loads `assets/stats.js`, `assets/score.js`, and `assets/app.js`, which renders the page from `data/prebis.json`, `data/character.json`, and `data/items.json`.

## Data

- `data/prebis.json` — picks, alternatives, plan, enchants, notes, sources, and changelog. Schema and tone rules: `data/README.md`.
- `data/items.json` — Forever item stats keyed by id. A daily research job edits this file. Missing stats render as —.
- `data/character.json` — equipped gear, level, and both talent builds for Goballistic Prfrslifeafk. A worn item fills a slot when its id or name matches the pick or an alternative.

## Sync

`.github/workflows/sync-character.yml` uses the repo secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` and never prints them. If the secrets are missing, the script logs that and exits successfully. It runs at minute 17 of every hour and on demand, and commits `data/character.json` only when level, gear, or specs change. It does not fetch item stats. Blizzard updates equipped gear on logout.

Item stats are not synced by Actions. A daily research job writes Forever-only rows in `data/items.json`. Rules for that job are in `data/README.md`.

## Layout

The page opens with an **At a glance** table: one row per `at_a_glance[]` entry with fill status, pick, source and odds, difficulty, and the best-scoring alternative with its % of BiS. Everything else is folded: "How to read this list" (summary, slot notes, the % of BiS method, difficulty legend, Reals note), one fold per slot section with the full pick and alternatives table, and folds for the farming plan, set bonuses, enchants, Horde notes, sources, and changes. A link to `#<id>` (for example `#slot-wrists` or `#sets`) opens that fold. Open folds stay open when a checkbox re-renders the page. No schema field was added for the layout; the glance rows still come from `at_a_glance[]`.

## % of BiS

Every alternative shows its score as a percentage of the slot pick's score. Rings and trinkets compare with the Ring 1 and Trinket 1 pick, so the same item shows the same % in the table, on the phone cards, and in the glance row. The pick itself shows no badge. The code is `assets/score.js`; the numbers live in `prebis.json` under `scoring`.

- **Weights** (per point, healing = 1): Spirit 2.94, Intellect 2.29, mp5 1.09, 1% crit 12.8. Source: [Swing Timer, WoW Forever stat weights](https://swingtimer.com/wow-forever/stat-weights/), level-60 Restoration Druid row, WoWSims Forever, computed Nov 29, 2026 (one target, 120 s, mana-limited). Cross-checks: ConquestCapped's stat priority (Nov 26, 2026) says one Spirit is worth about one healing for a Druid keeping Rejuvenation up through Bloom; the Mobalytics Forever guide's 5-minute sim puts Spirit at about 3.4 healing and 1% crit at about 11.8 healing.
- **Counted:** +healing, spell power that raises healing, Intellect, Spirit, mp5, crit %. Stamina, resistances, armor, hp5, and the damage half of healing items count zero.
- **Use effects** are averaged over one use per `fight_seconds` (300). Mana gained becomes mp5 (`mana / (fight_seconds / 5)`). Burst of Knowledge assumes `casts_per_second` (0.5) casts in its window. Mindtap Talisman's Intellect loss counts as lost crit only. These items show ≈.
- **Not priced:** an item with no record in `items.json`, or an effect the model cannot read (the idols' Swiftmend and Regrowth effects, Mystic Mushroom's 5% Spirit), shows ??% of BiS. A zone-limited effect (Royal Seal's Spirit in Forest and Grassland areas) counts zero and marks the slot ≈.
- **Set bonuses are in the %.** When the pick is a piece of a set the list wears (`sets[].picks`), a non-set alternative loses the bonus tier at the current piece count (now the Feralheart 6-piece, +23 healing), shown as "−6-pc". An extra piece of a worn set gains the next tier, shown as "+N-pc" when that tier has a value. Bonuses priced: `N mana per 5`, `+N healing` / `+N damage and healing`, `+N Spirit`, and mana procs ("chance … to restore N mana"). A proc with a printed chance uses it; one without uses `scoring.proc_chance` (0.02, the Classic Era Feralheart rate, because Forever does not publish its rate) × `casts_per_second`, and is marked ≈. Resistances, movement speed, armor, and attack power count zero.

### Picks are ranked by score

- The pick in every slot is that slot's top score, after set bonuses. No alternative may show more than 100%.
- Alternatives are listed in score order, highest first, using the same set accounting as the badge.
- Rings and trinkets: the two highest-scoring distinct items are the Ring 1 / Ring 2 and Trinket 1 / Trinket 2 picks, in that order. Respect Unique-Equipped.
- Sets: score every combination of items in the armor slots (head, shoulders, chest, wrists, hands, waist, legs, feet) with the bonuses each set count reaches, and take the highest total. Set pieces are picks only when that total wins. Record the totals in `sets[].decision`.
- Slots where the pick cannot be scored (the relic, whose idols have no priced effect) keep the guide order.
- The daily refresh re-scores and re-ranks whenever `items.json`, the slot pools, `sets[]`, or `scoring` changes. If the ranking changes, it updates `at_a_glance[]`, the slot blurbs, the farming plan, `sets[].picks` and `decision`, and adds a changelog entry. Guide picks that differ from the score order stay mentioned in the slot blurb.

When the research job changes weights or the fight assumption, edit `scoring` in `prebis.json`, add a changelog entry, and keep the README line above in step. New effect wording that the parser does not know shows ??% of BiS until `assets/score.js` learns it; that is deliberate.

## Progress

Checkmarks are stored in this browser (`localStorage` key `wow-forever-prebis:have`). A slot counts as filled when its pick or any acceptable alternative is checked or equipped. Rings and trinkets need two different pieces. The page loads `data/*.json` with a cache-busting query so a synced file shows up without a hard refresh.

## Pages

`.nojekyll` is present so GitHub Pages does not run Jekyll. Source should be the `main` branch, folder `/`.
