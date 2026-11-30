# WoW Forever pre-raid BiS

Static Restoration Druid pre-raid list for World of Warcraft: Forever. GitHub Pages serves this repo from the **main** branch, root directory: [christofferbraun.github.io/wow-forever-prebis](https://christofferbraun.github.io/wow-forever-prebis/).

There is no build step. `index.html` loads `assets/app.js`, which renders the page from `data/prebis.json`, `data/character.json`, and `data/items.json`.

## Data

- `data/prebis.json` — picks, alternatives, plan, enchants, notes, sources, and changelog. Schema and tone rules: `data/README.md`.
- `data/items.json` — item stats keyed by id. Empty until the item sync runs. Missing stats render as —.
- `data/character.json` — equipped gear, level, and both talent builds for Goballistic Prfrslifeafk. A worn item fills a slot when its id or name matches the pick or an alternative.

## Sync

Both workflows use the repo secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` and never print them. If the secrets are missing, the scripts log that and exit successfully.

- `.github/workflows/sync-character.yml` runs at minute 17 of every hour and on demand. It commits `data/character.json` only when level, gear, or specs change. Blizzard updates equipped gear on logout.
- `.github/workflows/sync-items.yml` runs on pushes that change `data/prebis.json`, daily at 05:17 UTC, and on demand. It writes `data/items.json` and any newly resolved ids in `data/prebis.json`, and commits only when those files change. A push whose only file is `data/items.json`, or whose message is `Update item stats`, does not start another run.

## Progress

Checkmarks are stored in this browser (`localStorage` key `wow-forever-prebis:have`). A slot counts as filled when its pick or any acceptable alternative is checked or equipped. Rings and trinkets need two different pieces. The page loads `data/*.json` with a cache-busting query so a synced file shows up without a hard refresh.

## Pages

`.nojekyll` is present so GitHub Pages does not run Jekyll. Source should be the `main` branch, folder `/`.
