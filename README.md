# Token Launch Radar — token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jarvis-yim/makefun-token-radar-20261202/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jarvis-yim/makefun-token-radar-20261202/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)


A program that reads a sealed DefiLlama snapshot, finds the protocols that
record no token and are not a wrapped / staked / bridged product of a token
that already trades, ranks them by an implied launch value, and writes a
static web dashboard a reader can use to pick what to farm next.

## How it works

`main.ts` (Node 22, standard library only) reads `input/snapshot.json`:

- **Candidates** — protocols with no `gecko_id` and no `symbol`, excluding
  Bridge / Canonical Bridge / Liquid Staking / Liquid Restaking / Restaked
  BTC / CEX categories, version-suffixed names, names containing a whole word
  wrapped / staked / staking, and exchange-prefixed names. 198 protocols
  qualify, including all 40 on the snapshot's watchlist.
- **Implied value** — `implied = TVL × multiple`, with
  `multiple = 0.50 × growth × age × size`, clamped to 0.12–2.40. Growth comes
  from the 7-day TVL change, age from days listed with no token (capped at
  3 years), size from the protocol's log-TVL position in the field. The same
  formula scores every protocol; no name is hardcoded.
- **Farm plans** — five concrete steps per protocol, with position sizes,
  costs and time, generated from its category, chains and TVL.

It writes `board.json` (198 rows), `data.js` (board + the 60 largest
already-launched protocols for comparison), copies `dashboard/` and
`screenshots/` to the output, and writes `dossier.json` with
`vendor/makefun-board.ts`.

## The dashboard

`dashboard/` is a static page with no network: a sortable, filterable board
(search, category, chain, watchlist-only), a detail view for every protocol
(model breakdown + farm plan), and an already-launched comparison table.

## Run it locally

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path to snapshot.json>
```

Then open `out/dashboard/index.html` in a browser.

## Entry

Built for the make.fun `token-radar-01` bounty. "Records no token" means
DefiLlama records none — it is not proof a protocol has none. Implied value
is this entry's own claim, never a prediction that a token will launch.

---

<sub>Entered on [make.fun](https://make.fun/?ref=0qk5v6eq&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
