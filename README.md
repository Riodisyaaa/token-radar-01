# Token Radar v5 — a fitted launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Riodisyaaa/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/Riodisyaaa/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

[Token Radar on make.fun](https://make.fun/bounty/token-radar-01)

A web dashboard that ranks pre-token protocols by an implied launch value **fitted from the snapshot's own launched peers** — not hand-set multiples, and not a TVL table.

## The model (fitted, not hand-set)

`log(market cap) = intercept + slope × log(TVL)`, fitted by least squares on the 128 launched peers in the sealed DefiLlama snapshot (market cap > 0). The program computes the fit at build time; the dashboard states the fitted coefficients and the validation numbers it measured.

- **198 rows**: every rankable pre-token protocol (all 40 watchlist protocols, plus 158 below the floor and outside the watchlist). Rankable means pre-token and not a wrapped, staked or bridged product of a token that already trades — the watchlist's own rule, applied to the whole board.
- **Held out on two blind splits** (four train/test halves): the fitted value beats the global-multiple baseline on mean absolute log error in all four halves. Rank correlation holds up too.
- **Five candidate terms were fitted the same way and dropped** — per-category multiple, 7-day growth, age, chain count, launch-odds multiplier — because none beat the fitted value held out. They are shown per row as context, but none enters the value. The methodology tab in the dashboard shows the full held-out table.
- **Token odds from the peers' record**: per-category launch rate, shrunk toward the overall 19.0% rate, shown on every row. The odds are a reference, not a multiplier — multiplying the value by them made held-out error much worse (the odds test is in the methodology tab too).
- **Integrity strip**: snapshot date, coverage (40/40 watchlist), fit-peer count, and the missing-data counts (null 7-day change, null listed date) are shown on the board.

## Farm plans

Every row carries six costed steps: a fresh wallet, the category's action with a capital figure from the protocol's own TVL, a weekly qualifying action, a hold window from the protocol's age, a claim-only-from-the-official-link step, and a verdict that totals the capital and gas against the fitted implied value. Gas figures are rough per-chain estimates, not quotes.

## How to run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

`main.ts` (Node 22, standard library only) reads the sealed snapshot, fits the model, writes `board.json` and `data.js`, copies `dashboard/` and `screenshots/`, and writes `dossier.json` with the vendored `vendor/makefun-board.ts`. Run it twice: both runs write the same bytes.

## Files

- `main.ts` — entrypoint: snapshot in, board + dashboard data + dossier out
- `lib/model.ts` — the fitted model, the two-split held-out validation, the farm plans
- `dashboard/` — the static page (index.html, app.css, app.js; no network, no framework)
- `screenshots/` — the board, a protocol's detail view, and a filtered view
- `vendor/makefun-board.ts` — make.fun's dossier library, as shipped in the kit
