// The bot. Run: node --env-file=.env src/bot.ts
// Needs the question bank (data/bank.json, built by src/bake.ts) and a Telegram bot token in .env: GAME_BOT_TOKEN, or TELEGRAM_BOT_TOKEN if that is not set.
// With DISCORD_BOT_TOKEN set as well, the same game runs on Discord beside it.
import { Battles } from "./battle.ts";
import { Cards } from "./card.ts";
import { Discord } from "./discord.ts";
import { Bank } from "./bank.ts";
import { Telegram } from "./telegram.ts";
import { serve } from "./web.ts";

const COMMANDS = [
  { command: "battle", description: "Start a battle in this chat" },
  { command: "solo", description: "Play alone for a streak" },
  { command: "stop", description: "End the battle you started" },
  { command: "help", description: "How it works" },
];

// The page and the two short links. They share the process and nothing else.
serve();

const telegram = new Telegram({ token: process.env.GAME_BOT_TOKEN ?? process.env.TELEGRAM_BOT_TOKEN });
// Read once at the start: the bot asks CoinGecko nothing while it runs.
const supply = Bank.load();
const cards = new Cards();
// Each chat app has its own battles: their chats and players are counted apart, and share only the questions.
const battles = new Battles(telegram, supply, undefined, {}, cards);

const me = await telegram.me();
await telegram.setCommands(COMMANDS);
console.log(`@${me.username} is up with ${supply.size.coins} coins in the bank built ${supply.built}`);

const running: Array<Promise<void>> = [telegram.poll((u) => (u.kind === "message" ? battles.onMessage(u) : battles.onPress(u)))];
let discord: Discord | null = null;
if (process.env.DISCORD_BOT_TOKEN) {
  // Discord never takes Telegram down with it: a failure here is reported and the bot goes on without it.
  try {
    discord = new Discord();
    const onDiscord = new Battles(discord, supply, undefined, {}, cards);
    const name = await discord.setCommands(COMMANDS);
    console.log(`${name} is up on Discord`);
    running.push(discord.run((u) => (u.kind === "message" ? onDiscord.onMessage(u) : onDiscord.onPress(u))));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    discord = null;
  }
}

for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, () => {
    telegram.stop();
    discord?.stop();
    // A long poll can sit for 50 seconds and nothing is kept between runs, so the process leaves now.
    setTimeout(() => process.exit(0), 300);
  });
await Promise.all(running);
