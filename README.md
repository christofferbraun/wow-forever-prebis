# WoW Forever pre-raid BiS

Static guide for Chris's Tauren Restoration Druid in World of Warcraft: Forever. GitHub Pages serves this repo from the **main** branch, root directory: [christofferbraun.github.io/wow-forever-prebis](https://christofferbraun.github.io/wow-forever-prebis/).

There is no build step. `index.html` loads `assets/app.js`, which renders the page from `data/prebis.json`.

## Data

- `data/prebis.json` — the whole guide (picks, alternatives, plan, enchants, notes, sources, changelog). A daily update should change this file and add a `changelog` entry. Schema: `data/README.md`.
- `data/character.json` — Goballistic’s equipped gear, level, and both talent builds. Matching item ids (or names, when the guide has no id) are marked **Equipped**, separate from the manual "have it" checkboxes. The glance table shows the worn item next to each pick.

## Gear sync

`.github/workflows/sync-character.yml` runs at minute 17 of every hour, and on demand. It uses the repo secrets `BLIZZARD_CLIENT_ID` and `BLIZZARD_CLIENT_SECRET` (never printed) and `scripts/sync_character.py` to read the Forever profile, equipment, and specializations. The job commits `data/character.json` only when level, gear, or specs change. If the secrets are missing it logs that and exits successfully. Blizzard updates equipped gear on logout.

## Progress

Checkmarks are stored in this browser (`localStorage` key `wow-forever-prebis:have`). A slot counts as filled when its pick or any acceptable alternative is checked or equipped. Rings and trinkets need two different pieces. The page loads `data/*.json` with a cache-busting query so a synced file shows up without a hard refresh.

## Pages

`.nojekyll` is present so GitHub Pages does not run Jekyll. Source should be the `main` branch, folder `/`.
