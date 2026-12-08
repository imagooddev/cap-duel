// The Telegram bot. Run: node --env-file=.env src/bot.ts
// Needs COINGECKO_API_KEY and a bot token in .env: GAME_BOT_TOKEN, or TELEGRAM_BOT_TOKEN if that is not set.
import { Battles } from "./battle.ts";
import { Cards } from "./card.ts";
import { CoinGecko } from "./coingecko.ts";
import { Supply } from "./supply.ts";
import { Telegram } from "./telegram.ts";

const telegram = new Telegram({ token: process.env.GAME_BOT_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN });
const supply = new Supply(new CoinGecko());
const battles = new Battles(telegram, supply, undefined, {}, new Cards());

const me = await telegram.me();
const coins = await supply.warm();
await telegram.setCommands([
  { command: "battle", description: "Start a battle in this chat" },
  { command: "solo", description: "Play alone for a streak" },
  { command: "stop", description: "End the battle you started" },
  { command: "help", description: "How it works" },
]);
console.log(`@${me.username} is up with ${coins} coins in play`);

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => telegram.stop());
await telegram.poll((u) => (u.kind === "message" ? battles.onMessage(u) : battles.onPress(u)));
