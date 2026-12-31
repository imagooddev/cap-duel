# Cap Duel

Higher or lower with Solana meme coins, played in a Discord server or a Telegram group. Everyone gets the same question, a wrong answer puts you out, and the last one in wins.

Play it, and watch the demo: **[capduel.fly.dev](https://capduel.fly.dev)**

- **Discord:** [capduel.fly.dev/discord](https://capduel.fly.dev/discord) adds Cap Duel to a server, then type `/battle`
- **Telegram:** [capduel.fly.dev/telegram](https://capduel.fly.dev/telegram) adds [@capduel_bot](https://t.me/capduel_bot) to a group, then send `/battle`

It is one game in one process: the same questions, rules and words on both.

Built from 1 December 2026 for the Long Tail hackathon (CoinGecko API x Superteam), Consumer track.

## How it plays

- **`/battle`** starts a battle in the chat. The first question stays open for 20 seconds, and answering it is how you get in.
- **Each round** everyone still in gets the same question and 10 seconds to tap A or B. A wrong answer or no answer puts you out.
- **The last one in wins.** If everyone left gets a question wrong, nobody goes out and the round is played again, so a battle always has a winner. After 25 rounds whoever is still in shares the win.
- **`/solo`** plays alone against the clock: how many in a row?
- **`/stop`** ends the battle you started.

A question is two coins, one figure, one moment:

| Question | Share of questions |
|---|---|
| Which had the higher market cap on a past day? | 50% |
| Which had more holders on Solana, on a past day or the day the bank was built? | 30% |
| In which coin did the 10 biggest holders own more of the supply that day? | 20% |

Every question names its day. The game asks from a bank of figures read once (below), so it never says "right now".

Each question comes as a picture of the two coins' logos, A beside B (`src/card.ts`). After each round the bot turns the question into the answer: both figures, a tick on the right one, and who went out.

In a battle:

- **Your pick is private until the round closes.** Pressing A or B tells only you what you locked, so nobody can copy an answer.
- **Players are tagged** where something happens to them: who got in, who is still in each round, who went out and who won.
- **A wrong answer and no answer read differently**, so the chat can tell a bad call from someone who went quiet.

## What keeps it fair

- **Nothing is made up.** Both values and the answer were read from the CoinGecko API (`src/questions.ts`), and the question says which day they are from.
- **No coin flips.** A question whose two values are within 15% of each other is not asked.
- **Coins a player could know.** A Solana meme coin is in play when it was worth $1M or more on the day the bank was built, or is still listed and was once worth $10M for a week or more. Copies of a famous name sit below both.
- **No wrapped copies in holder questions.** A coin issued on another chain has a wrapped copy on Solana with a handful of holders, so holder questions use only coins issued on Solana.
- **A hint, not a lookup.** Each coin is shown with the first and last four characters of its address: enough to tell a coin from a copy, too little to paste into a search in 10 seconds.

## How CoinGecko API is used

The running bot calls no API for its questions. One script, `src/bake.ts`, reads everything the game asks about into a bank, `data/bank.json`, and the bot asks from that (`src/bank.ts`). So a rate limit, an expired key or an outage cannot stop a game, and a question is as true next year as the day it was banked, because it names its day. Run the script again when the game should know newer coins and a newer holder snapshot: one call for every listed coin and two or three more for each one kept, 1,390 calls for 264 coins.

Every call goes through one file, `src/coingecko.ts`, which paces, retries and counts them.

| Endpoint | What it gives the bank |
|---|---|
| `/coins/markets` with `category=solana-meme-coins` | The coins in play |
| `/coins/list` with `include_platform=true` | Each coin's Solana address and how many chains it is on |
| `/coins/{id}` | The chain a multi-chain coin was issued on |
| `/coins/{id}/market_chart` with `days=365` on the free Demo key (`max` on a paid one), `interval=daily` | Daily market cap history, for past-day questions |
| `/onchain/networks/solana/tokens/{address}/info` | Holder count and the top 10 holders' share, as of the build day |
| `/onchain/networks/solana/tokens/{address}/holders_chart` (paid plans only) | Holder counts on past days, about one a week. Without it, holder questions are all as of the build day |

The current, unfinished day is never banked for a past-day question, since its value is still moving.

Powered by [CoinGecko API](https://www.coingecko.com/en/api/).

## How Solana is used

Every coin in the game is a Solana token, and half the questions are about what is on the chain: how many wallets hold a coin, and how much of its supply the 10 biggest hold. Those figures are Solana on-chain data, read by token address through CoinGecko's on-chain endpoint. The game does not call a Solana RPC itself.

The Solana address is also what tells a coin from its copies, and what decides whether a coin was issued on Solana or is a wrapped copy from another chain.

## Run it

Needs Node 24 or later and one package, `sharp`, which draws the question pictures: run `npm install` once.

1. Copy `.env.example` to `.env`. Add a CoinGecko API key (the free Demo key is enough) and a Telegram bot token from @BotFather.
2. Build the question bank. Only this step uses the CoinGecko key:

```bash
node --env-file=.env src/bake.ts
```

   Then print some questions from it, without a chat:

```bash
node src/cli.ts 6
```

3. Start the bot:

```bash
node --env-file=.env src/bot.ts
```

Run one copy only. The bot reads Telegram by long polling, and two copies take each other's messages.

**Discord.** With `DISCORD_BOT_TOKEN` in `.env` the same process also runs the game on Discord: `/battle`, `/solo`, `/stop` and `/help` are slash commands, A and B are buttons, and a locked answer is shown only to the player who pressed. Invite the bot with the `bot` and `applications.commands` scopes and the View Channels, Send Messages, Embed Links and Attach Files permissions. It needs no privileged intents and reads no messages. Without the token the bot runs on Telegram alone.

**Tests:**

```bash
npm test
```

## How it is built

- `src/game.ts` is the battle as pure state: who is in, who is out, who won. No network and no clock.
- `src/battle.ts` runs battles and solo games in chats: who may answer, when a round closes.
- `src/questions.ts` makes a question from CoinGecko data, `src/bake.ts` reads that data into the bank, and `src/bank.ts` asks from it.
- `src/words.ts` is everything the bot says, and `src/card.ts` draws the question pictures.
- `src/telegram.ts` is the Telegram API over `fetch`, and `src/discord.ts` is Discord's gateway and REST API the same way. Both sit behind one small `Chat` interface, so the game does not know which app it is in.
- `src/web.ts` serves the one page and the two short links from the same process, with the demo video and pictures in `web/`.
- `src/marks.ts` carries bold and player tags as marks in plain text. Telegram gets them as entities and Discord as its own markup, with everything else escaped, so a coin named with stars or underscores shows letter for letter.

Questions, chat and time are all passed in, so the whole flow runs in the tests with no network and no waiting. Node runs the TypeScript as it is: no build step, and one dependency (`sharp`). The hosted bot is one small machine on Fly.io (`Dockerfile`, `fly.toml`), with the bank built into its image.

## Licence

MIT, see `LICENSE`. That covers the code. The coin data is CoinGecko's and is not part of this repo: the bank is built on your own key and stays out of git.
