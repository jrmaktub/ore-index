# OreIndex

Perpetual futures for critical minerals on Solana. Go long or short on antimony, tungsten and NdPr oxide with SOL, up to 10x.

**Live:** [oreindex.net](https://oreindex.net) (devnet) · **Video:** [watch the demo](https://www.youtube.com/watch?v=i559y7N3rVc) · **Program:** [`38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5`](https://explorer.solana.com/address/38z5oKzgMvp8roHCAb9wdXJGAo4JWztaHmCJ9EC29xK5?cluster=devnet)

## Why

These metals run the defence, chip and clean-energy supply chains, yet there is no easy way to trade or hedge their prices.

| Market | Used in | Market value a year |
|---|---|---|
| [Antimony](https://explorer.solana.com/address/54YPw6cv3RugwuwuXW2CutptPZX8cZXUJCmzohWH4iSW?cluster=devnet) | Batteries, chips, flame retardants | ~$1.5B |
| [Tungsten (APT)](https://explorer.solana.com/address/BuXKjatXfGWosoSGF3ZGwrp4pBZoXXaSShpahTXrS2ZS?cluster=devnet) | Cutting tools, defence, chips | ~$5B |
| [NdPr oxide](https://explorer.solana.com/address/5GWZWvC9km61a5r3E9e4ek2T5u2AqR5egpNRRCRkVdXX?cluster=devnet) | Magnets for electric motors and wind turbines | ~$5B |

## Who it's for

- **Producers and buyers** who want to hedge antimony, tungsten or NdPr prices.
- **Traders** who want exposure to critical minerals without handling a tonne.

## Why Solana

Low fees and fast confirmation make it practical to check grid bots and liquidations every minute, even for small positions. Positions, collateral, bots and price history all live on-chain.

## Where we fit

- **Perpetuals:** margin and risk engine (isolated margin up to 10x, funding, price limits), liquidations and keepers.
- **Trading:** on-chain grid bot and trading agent.
- **Infrastructure:** price feed and oracle (Metals-API and Chainlink CRE), on-chain price history and settlement in SOL, and a risk view showing the pot, open interest and liquidation prices.

## Try it

1. Switch Phantom to Solana devnet.
2. Get devnet SOL at [faucet.solana.com](https://faucet.solana.com).
3. Open [oreindex.net](https://oreindex.net), then trade or create a grid bot.

## What it does

- **Perpetuals:** open instantly at the oracle price. Each market is one shared pot. Profit counts up to a 30% price move and is paid from the pot's free funds, never from other traders' collateral.
- **Liquidations:** a position that has lost 90% of its collateral can be liquidated by anyone, who earns 2% of it.
- **Funding:** applied between longs and shorts every 8 hours.
- **Grid bot:** pick a range and 2 to 10 grids, approve once. It buys dips and sells rises with your browser closed. Only you can end it.
- **Trading agent:** take-profit, stop-loss, cooldown and kill switch.

## How it works

We built our own on-chain price oracle for these metals, fed by Metals-API and delivered through Chainlink CRE.

```mermaid
flowchart LR
  M[Metals-API] --> C[Chainlink CRE<br/>on AWS]
  M --> G[GitHub Actions<br/>backup]
  C -->|on_report| P[(Solana program)]
  G -->|update_price| P
  K[Keepers on AWS] -->|crank_bot, liquidate| P
  P <--> A[oreindex.net]
  S[Chainlink SOL/USD] --> A
```

| Service | What we use it for |
|---|---|
| **Chainlink CRE** | A workflow fetches spot prices and writes them to the program every 4 hours, run with the CRE CLI. |
| **Chainlink SOL/USD feed** | Shows profits in dollars. |
| **Metals-API** | Spot prices for all three metals. |
| **AWS** | One server runs the price workflow, and checks grid bots and liquidations every minute. |
| **GitHub Actions** | Backup price updates. |
| **GitHub Pages** | Hosts the web app. |
| **Helius** | Devnet RPC. |

The app reads everything straight from the chain. There is no backend database.

## Price safety

- Each update moves a price at most 20% toward spot, and the program rejects anything over 25%.
- Trades are blocked when a price is more than 24 hours old.
- The last 64 prices are stored on-chain, and every input is published in [`prices.json`](prices.json).

## Proof on-chain

[Position opened](https://explorer.solana.com/tx/4J7X8xh2ay39HXb4bYMp3gFckpgGyudT1we6Rj1o9kEZHDWrsmUVTe1GvbBtjHhk4YAGPgYaNipfybjdyD4fdCaX?cluster=devnet) ·
[Closed and paid out](https://explorer.solana.com/tx/58f4rcLBMApn7Hhu66gyVZoBaNcE6farehsw5X1MRiZju6dnJp9yg3KEnrK86e5eXj4tZRKrwdFnBsgjxjHJ11E7?cluster=devnet) ·
[Liquidation](https://explorer.solana.com/tx/j8XkBcRa9eEFd3Qb9J1EEvPAUxp5hGXTDJ9RpdAYzYfGNFaeTBxcUkxY95gLACUCmbjp2MKcmwbQT47VsGsC2mm?cluster=devnet) ·
[Bot traded by keeper](https://explorer.solana.com/tx/42cNvHzyiuH7SVHJeYsAZTciuQEpZRwfTryuztEd8NQw4hL7V1rmvbT7PLj94jfTt2EQRBmC1nhj28NtLLGJ6CcG?cluster=devnet) ·
[Bot ended](https://explorer.solana.com/tx/a3hHLZU5RBLPjmB5aNa74Nq1fAceFEQuzZoLXKYYVKgCvj98Jq6CwVJA5BDKcDh2Gb5fqDMdmKkDFwCf6H45Bok?cluster=devnet) ·
[Chainlink price report](https://explorer.solana.com/tx/2zUgbaq9R1tBVHDuFg8AxRMr2wcoqqzqxk4DnNsfZq45FpEjC2b4Ybx3o88dBPgiEFFjaYFBdo5zJdTqkXUQi5Wh?cluster=devnet)

## Built with

Open-source components: Anchor, Solana web3.js, React, Vite, Tailwind CSS, Radix, Recharts, Lucide, Sonner and the Chainlink CRE SDK.

## Code

| Path | What it is |
|---|---|
| `programs/mineral-futures` | Anchor program: markets, positions, funding, liquidation, price history, grid bots |
| `app` | React web app |
| `cre/oreindex-prices` | Chainlink CRE workflow |
| `scripts` | Price jobs, keepers, trading agent and JavaScript client |

## Run and test

```bash
cd app && npm install && npm run dev
```

```bash
cargo test
```

```bash
cd scripts && npm install && node --test bots.test.mjs price-index.test.mjs
```
