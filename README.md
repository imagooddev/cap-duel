# Higher or lower

A head-to-head game: which of two Solana coins had the higher market cap or volume, now or on a past day. A wrong answer is out and the last player in wins.

Status: foundation. Built from 1 December 2026 for the Long Tail hackathon.

## Setup

Needs Node 24 or later. There is nothing to install.

1. Copy `.env.example` to `.env` and add a CoinGecko API key (Analyst plan or above).
2. Run the tests: `npm test`
3. Print sample questions: `node --env-file=.env src/cli.ts 6`.

## How CoinGecko API is used

To be written against the finished build. Every endpoint the code calls is in `src/`, and all calls go through `src/coingecko.ts`.

## How Solana is used

To be written against the finished build.

## Screenshots

To be added.

Data provided by [CoinGecko](https://www.coingecko.com/en/api).
