# OreIndex

Perpetual futures for critical minerals on Solana. Live at [oreindex.net](https://oreindex.net).

Antimony, tungsten and rare earths run the defence, chip and clean-energy supply chains, and none of them trade on an exchange. Prices come from a few paid reports, and producers and buyers have no way to hedge. OreIndex puts an on-chain price on each metal and lets anyone go long or short against it.

Program on devnet: [`38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5`](https://explorer.solana.com/address/38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5?cluster=devnet)

## Markets

| Market | Why it has no venue today |
|---|---|
| Antimony | Priced from private assessments. Most supply is in China and Russia. |
| Tungsten (APT) | Assessment-only, no futures contract. |
| NdPr oxide | The magnet rare earth. Traded off-exchange between a handful of buyers. |

Prices are whole US dollars per tonne.

## Price feed

Every market tracks the **OreIndex Customs Reference Price**, computed automatically from official trade statistics:

1. **Trade data.** Eurostat publishes the value and net mass of every EU import, by product (CN8 code) and origin country. For each market, OreIndex takes the latest 3 months and divides total value by total tonnes, summed over all non-EU origin countries. Heavier months weigh more, so a small one-off shipment cannot move the price.
2. **Currency.** Euros are converted to US dollars at the European Central Bank reference rate.
3. **Delivery.** A Chainlink CRE workflow runs this on every node: each node fetches the trade data, the FX rate and the current on-chain price, and the network agrees on the median before the signed report lands through the Chainlink forwarder. A GitHub Actions job runs the same code daily as a second path.
4. **Guard rails.** Each update moves a price at most 20% toward its reference (the program itself rejects anything over 25%), and every input is published in [`prices.json`](prices.json).

| Market | CN8 code | Product |
|---|---|---|
| Antimony | 8110 10 00 | Unwrought antimony; antimony powders |
| Tungsten (APT) | 2841 80 00 | Tungstates (wolframates) |
| NdPr oxide | 2846 90 50 | Compounds of praseodymium, neodymium or samarium |

The method lives in [`scripts/price-index.mjs`](scripts/price-index.mjs), shared by the CRE workflow and the daily job.

Trade data: Eurostat Comext, dataset DS-045409, licensed under CC BY 4.0. FX: European Central Bank.

## What is in the repo

| Part | What it does |
|---|---|
| `programs/mineral-futures` | The Solana program (Anchor): markets, perpetual positions with up to 10x leverage, funding, liquidation, oracle role, price history and reserve. |
| `app` | The trading app (Vite, React). Reads markets, reserves and price history straight from the chain. |
| `scripts/oracle-keeper.mjs` | Price keeper. Takes the median of several sources and rejects outliers before writing a price. |
| `scripts/price-index.mjs` | The price method: customs unit values from Eurostat, converted at the ECB rate. |
| `scripts/daily-update.mjs` | Computes and publishes the day's prices, run on a schedule by GitHub Actions. |
| `cre/oreindex-prices` | Chainlink CRE workflow: computes the same prices on every node and delivers a signed report on-chain. |
| `scripts/liquidator.mjs` | Liquidation keeper. Finds positions past the threshold and liquidates them for a reward. |
| `scripts/trader-agent.mjs` | Example trading agent that reads the on-chain price history and trades a simple rule. |

## How it works

**Peer-to-peer pot.** Each market is one shared pot. Trades open instantly at the oracle price, with no liquidity provider and no order book. Losing positions fund the payout pool that pays winning ones, and anyone can top the pot up. The admin can withdraw only the payout pool, never trader collateral.

**Liquidations.** A position that has lost 90% of its collateral can be liquidated by anyone. The liquidator earns 2% of the collateral. `scripts/liquidator.mjs` does this automatically.

**Oracle.** Only a dedicated oracle key can change a price. One update can move a price by at most 25%, every update is stored in an on-chain history of the last 64 prices, and trades are blocked when the price is more than 24 hours old.

**Funding.** Every 8 hours, funding moves between the long and short side to keep the book balanced.

**Risk dashboard.** The trade page shows the pot, the payout pool, open interest on each side and each position's liquidation price.

## Run it

```bash
# app
cd app && npm install && npm run dev

# keepers and agent (devnet)
cd scripts && npm install
KEYPAIR=wallet.json node liquidator.mjs --dry-run --once
KEYPAIR=wallet.json node trader-agent.mjs ANTIMONY
```

## Tests

| Test | Command |
|---|---|
| Program math and payout rules | `cargo test` |
| Keeper and bot decisions | `node --test scripts/bots.test.mjs` |
| Price method | `node --test scripts/price-index.test.mjs` |
