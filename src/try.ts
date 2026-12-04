// A battle played in the terminal against live CoinGecko data, with no
// Telegram: two made-up players answer at random so the whole flow can be
// read before a bot token exists.
// Run: node --env-file=.env src/try.ts
import { Battles, type Clock } from "./battle.ts";
import { ATTRIBUTION, CoinGecko } from "./coingecko.ts";
import { Supply } from "./supply.ts";
import type { Button, Chat } from "./telegram.ts";

const cg = new CoinGecko();
let lastButtons: Button[][] | undefined;
let lastId = 0;
const chat: Chat = {
  send: async (_c, text, buttons) => {
    console.log(`\n--- message ${++lastId}\n${text}${buttons ? `\n[${buttons[0].map((b) => b.text).join("] [")}]` : ""}`);
    lastButtons = buttons;
    return lastId;
  },
  edit: async (_c, id, text) => {
    console.log(`\n--- message ${id}, edited\n${text}`);
    lastButtons = undefined;
  },
  ack: async () => {},
};
let pending: (() => void) | null = null;
const clock: Clock = {
  after: (_ms, fn) => {
    pending = fn;
    return () => {
      if (pending === fn) pending = null;
    };
  },
};
const battles = new Battles(chat, new Supply(cg), clock, { maxRounds: 8 });
const say = (userId: number, text: string) => battles.onMessage({ kind: "message", chatId: 1, userId, name: `player${userId}`, text, group: true });
const press = (userId: number, data: string) => battles.onPress({ kind: "press", chatId: 1, userId, name: `player${userId}`, data, messageId: lastId, pressId: "" });

await say(1, "/battle");
await press(2, "j");
await press(1, "go");
for (let guard = 0; guard < 40; guard++) {
  const row = lastButtons?.[0];
  if (row?.[0].data.startsWith("p:")) {
    for (const player of [1, 2]) await press(player, row[Math.random() < 0.5 ? 0 : 1].data);
  }
  if (!pending) break;
  const fn: () => void = pending;
  pending = null;
  fn();
  await new Promise((r) => setTimeout(r, 50));
  while (!lastButtons && pending === null && guard < 40) {
    await new Promise((r) => setTimeout(r, 200));
    guard++;
  }
}
console.log(`\n${cg.calls} API calls. ${ATTRIBUTION}.`);
