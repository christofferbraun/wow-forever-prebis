# WoW Forever pre-raid BiS

Static Restoration Druid pre-raid list for World of Warcraft: Forever. GitHub Pages serves this repo from the **main** branch, root directory: [christofferbraun.github.io/wow-forever-prebis](https://christofferbraun.github.io/wow-forever-prebis/).

There is no build step. `index.html` loads `assets/app.js`, which renders the page from `data/prebis.json`, `data/character.json`, and `data/items.json`.

## Data

- `data/prebis.json` — picks, alternatives, plan, enchants, notes, sources, and changelog. Schema and tone rules: `data/README.md`.
- `data/items.json` — Forever item stats keyed by id. A daily research job edits this file. Missing stats render as —.
- `data/character.json` — equipped gear, level, and both talent builds for Goballistic Prfrslifeafk. A worn item fills a slot when its id or name matches the pick or an alternative.

## Sync

`.github/workflows/sync-character.yml` uses the repo secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` and never prints them. If the secrets are missing, the script logs that and exits successfully. It runs at minute 17 of every hour and on demand, and commits `data/character.json` only when level, gear, or specs change. It does not fetch item stats. Blizzard updates equipped gear on logout.

Item stats are not synced by Actions. A daily research job writes Forever-only rows in `data/items.json`. Rules for that job are in `data/README.md`.

## Progress

Checkmarks are stored in this browser (`localStorage` key `wow-forever-prebis:have`). A slot counts as filled when its pick or any acceptable alternative is checked or equipped. Rings and trinkets need two different pieces. The page loads `data/*.json` with a cache-busting query so a synced file shows up without a hard refresh.

## Pages

`.nojekyll` is present so GitHub Pages does not run Jekyll. Source should be the `main` branch, folder `/`.
