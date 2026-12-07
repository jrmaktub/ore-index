# OreIndex

Perpetual futures for critical minerals on Solana. Live at [oreindex.net](https://oreindex.net).

Antimony, tungsten and rare earths run the defence, chip and clean-energy supply chains, yet traders, producers and buyers have no easy way to trade or hedge their prices. OreIndex puts a price for each metal on-chain and lets anyone go long or short against it with SOL.

Program on devnet: [`38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5`](https://explorer.solana.com/address/38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5?cluster=devnet)

## Markets

| Market | Account | Why it matters |
|---|---|---|
| Antimony | [`54YPw6cv…H4iSW`](https://explorer.solana.com/address/54YPw6cv3RugwuwuXW2CutptPZX8cZXUJCmzohWH4iSW?cluster=devnet) | Flame retardants, batteries, ammunition. About 110,000 t mined in 2025 ([reported USGS data](https://investingnews.com/top-antimony-production-country/)), roughly $1.5 billion a year at $13,867/t. |
| Tungsten (APT) | [`BuXKjatX…rS2ZS`](https://explorer.solana.com/address/BuXKjatXfGWosoSGF3ZGwrp4pBZoXXaSShpahTXrS2ZS?cluster=devnet) | Cutting tools, defence, chips. 81,000 t of tungsten mined in 2024 ([USGS](https://pubs.usgs.gov/periodicals/mcs2025/mcs2025-tungsten.pdf)). |
| NdPr oxide | [`5GWZWvC9…VdXX`](https://explorer.solana.com/address/5GWZWvC9km61a5r3E9e4ek2T5u2AqR5egpNRRCRkVdXX?cluster=devnet) | The magnet rare earth for electric motors and wind turbines. |

Prices are whole US dollars per tonne.

## How it is connected

```mermaid
flowchart LR
  M[Metals-API spot prices] --> C[Chainlink CRE workflow<br/>AWS server, every 4 hours]
  M --> G[GitHub Actions job<br/>second price path]
  C -->|report through the CRE forwarder: on_report| P[(Solana program<br/>markets, positions, bots,<br/>price history)]
  G -->|oracle key: update_price| P
  K[Bot keeper<br/>AWS server, every minute] -->|crank_bot| P
  S[Chainlink SOL/USD feed] --> A[Web app<br/>oreindex.net]
  L[Liquidator<br/>AWS server, every minute] -->|liquidate| P
  P <--> A
  W[Phantom wallet] <--> A
  P --> J[prices.json<br/>published to this repo]
```

| Piece | Where it runs | Code |
|---|---|---|
| Web app (Vite, React) | GitHub Pages | `app` |
| Program (Anchor) | Solana devnet | `programs/mineral-futures` |
| Price workflow | AWS server, every 4 hours | `cre/oreindex-prices`, `scripts/chainlink-run.sh` |
| Second price path | GitHub Actions | `scripts/daily-update.mjs` |
| Price publisher | AWS server, every 4 hours | `scripts/daily-update.mjs --record` |
| Grid bot keeper | AWS server, every minute | `scripts/bot-crank.mjs` |
| Liquidator | AWS server, every minute | `scripts/liquidator.mjs` |

The app reads markets, positions, bots and price history straight from the chain. There is no backend database.

## Price feed

OreIndex runs its own on-chain price oracle for these metals.

1. **One request, every market.** A single [Metals-API](https://metals-api.com) call returns antimony, NdPr and tungsten. Metals-API converts to tonnes (`unit=Ton`); tungsten is read from its USD per troy ounce quote.
2. **Delivery.** A Chainlink CRE workflow fetches the spot prices and the current on-chain prices, computes the next price for each market and sends it through the CRE forwarder on devnet to the program's `on_report` instruction.
3. **Second path.** A GitHub Actions job runs the same method and writes with a dedicated oracle key through `update_price`.
4. **Guard rails.** Each update moves a price at most 20% toward spot, the program rejects anything over 25%, trades are blocked when a price is more than 24 hours old, and the last 64 prices are stored on-chain.
5. **Open record.** The inputs and prices are published in [`prices.json`](prices.json).

The method lives in [`scripts/price-index.mjs`](scripts/price-index.mjs), shared by the CRE workflow and the job.

Profits are also shown in dollars, converted with the [Chainlink SOL/USD devnet feed](https://explorer.solana.com/address/99B2bTijsU6f1GCT73HmdR7HCFFjGMBcPZY6jZ96ynrR?cluster=devnet).

## Trading

**Perpetuals.** Long or short with SOL, up to 10x leverage, opened instantly at the oracle price. Each market is one shared pot. Profit counts up to a 30% price move and is paid from the pot's free funds, never from other traders' collateral. Anyone can top the pot up, and the admin can withdraw only the free funds.

**Liquidations.** A position that has lost 90% of its collateral can be liquidated by anyone, who earns 2% of the collateral. Our `scripts/liquidator.mjs` checks every minute.

**Funding.** Once 8 hours have passed, funding is applied between the long and short side on the next trade, or by anyone through `apply_funding`.

**Risk view.** The trade page shows the pot, the payout pool, open interest on each side and each position's liquidation price.

## On-chain grid bot

Pick a price range, a number of grids (2 to 10) and an amount, and approve once in your wallet.

- The SOL and the strategy live in a program account owned by your wallet address (`create_bot`).
- Each grid buys at its lower line and sells at its upper line. Grids whose sell line is above the current price buy right away.
- Anyone can run `crank_bot`; our keeper does it every minute, so bots keep working with the browser closed.
- Only the owner can end a bot (`close_bot`), which sells every grid and returns the SOL.

## What is in the repo

| Part | What it does |
|---|---|
| `programs/mineral-futures` | Markets, perpetual positions, funding, liquidation, oracle role, price history, payout pool and grid bots. |
| `app` | Trade page, grid bot page, live markets and price charts. |
| `scripts/price-index.mjs` | The price method. |
| `scripts/daily-update.mjs` | Fetches and publishes prices. |
| `scripts/bot-crank.mjs` | Grid bot keeper. |
| `scripts/liquidator.mjs` | Liquidation keeper. |
| `scripts/oracle-keeper.mjs` | Price keeper for several sources with outlier rejection. |
| `scripts/trader-agent.mjs` | Trading agent with take-profit, stop-loss, cooldown and kill switch. |
| `scripts/lib.mjs` | JavaScript client used by the scripts. |

## Run it

```bash
# app
cd app && npm install && npm run dev
```

```bash
# keepers and agent (devnet)
cd scripts && npm install
KEYPAIR=wallet.json node bot-crank.mjs --once
KEYPAIR=wallet.json node liquidator.mjs --dry-run --once
KEYPAIR=wallet.json node trader-agent.mjs agent.config.example.json --once
```

## Tests

| Test | Command |
|---|---|
| Program math, payout and grid rules | `cargo test` |
| Keeper and bot decisions | `node --test scripts/bots.test.mjs` |
| Price method | `node --test scripts/price-index.test.mjs` |
