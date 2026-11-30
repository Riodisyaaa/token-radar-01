# Token Radar — every protocol priced, every farm costed

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Riodisyaaa/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/Riodisyaaa/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

[Token Radar on make.fun](https://make.fun/bounty/token-radar-01)

A radar for the 758 protocols in the snapshot. Every protocol is ranked by a
stated implied value and put in exactly one lane — Farmable, Watch, Skip,
Already launched or Set aside — with a costed farm plan that says what to do,
what it costs and what it pays per hour.

## The model

**Implied value = launch value × launch odds within 2 years.**

- **Launch value** — fitted by OLS on the 128 traded tokens (market cap > 0,
  TVL > 0): `ln(mcap) = intercept + slope × ln(TVL) + family effect`. The
  family effects are the mean residual per sector family, shrunk toward the
  global mean with k = 30.
- **Launch odds** — fitted by logistic regression on the 383 dated
  rankable-rule peers (50.1% record a token): on `ln(age + 1)`, `ln(TVL)` and
  7-day growth, plus a shrunk family share adjustment (k = 20). The odds
  within two years are `(F(age+730) − F(age)) / (1 − F(age))`, where F is the
  fitted cumulative share at that age. They fall with age by construction:
  0.61 at day 0, 0.21 at five years.
- **Farm economics** — drop share 12% of the implied value over 12 weeks,
  deposit tiered by TVL ($5,000 / $10,000 / $25,000, $500 floor), gas $2
  off-Ethereum and $8 on Ethereum only, opportunity cost at the 4% T-bill
  rate, 3.5 hours of work. Verdicts: FARM at $25/h or more, MARGINAL at
  $0–$25/h, SKIP below $0.

Every coefficient is computed at runtime from the snapshot. No protocol name
is ever special-cased.

## What was tested and dropped

Each term was tested held out twice, ten-fold and older-to-newer, against a
flat global-multiple baseline — the full tables are on the Board tab of the
dashboard. 7-day growth and age failed every value test, so they do not move
the launch value; they move it through the odds, where both improve the Brier
score in all six tests. Chain count failed in both models. Size-curve
curvature failed. The noise control — a deterministic pseudo-random feature
from the slug alone — correctly fails, which is the check that the tests can
say no.

## The board

All 758 protocols, global rank 1–758 by implied value, values never rising.
The watchlist is covered 40/40. The "To come" view is the 198 pre-token
rankable protocols — the ones a launch can still come from. The giants are
too big for a $5,000 ticket to earn a real share; the farmable value is in
small, young protocols.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22, standard library only. Writes `board.json`, `data.js`, the dashboard
and screenshots, and `dossier.json` last. Two runs write the same bytes.
