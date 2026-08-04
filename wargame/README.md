# Wargame Scoreboard (in-repo)

This folder keeps a **free, git-native** scoreboard for adversarial findings.

## Why not a paid host?

We deliberately avoid paid hosting for the scoreboard. Anyone can:

1. Run the API locally / self-host
2. Submit findings via `POST /api/wargame/findings` or the UI `/wargame.html`
3. Export with `node scripts/export-wargame-scoreboard.js`
4. Commit `wargame/scoreboard.json` so the ranking is visible on GitHub

Optional: mirror the JSON on GitHub Pages later — still free.

## UI

- http://localhost:3000/wargame.html

## Issue template

Use `.github/ISSUE_TEMPLATE/wargame-finding.yml` when filing public repros.
