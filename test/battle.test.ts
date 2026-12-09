import assert from "node:assert/strict";
import { bold, tag, unmarked } from "../src/marks.ts";
import { test } from "node:test";
import { Battles, type Clock } from "../src/battle.ts";
import type { Question } from "../src/questions.ts";
import type { Button, Chat, Message, Press } from "../src/telegram.ts";
import { command, parts, read } from "../src/telegram.ts";
import { ask, longDate, peek, usd } from "../src/words.ts";

const CHAT = -100;
const coin = (symbol: string) => ({ id: symbol.toLowerCase(), symbol, name: `${symbol} coin`, image: null, marketCap: 1, volume: 1 });
const question = (answer: "a" | "b"): Question => ({
  a: coin("AAA"),
  b: coin("BBB"),
  metric: "market_cap",
  date: "2026-01-02",
  values: answer === "a" ? { a: 2_000_000, b: 1_000_000 } : { a: 1_000_000, b: 2_000_000 },
  answer,
  ratio: 2,
  sources: [],
});

function setup(answers: Array<"a" | "b">) {
  // What the players read, and beside it the text as the game wrote it, marks and all.
  const sent: Array<{ id: number; text: string; raw: string; buttons?: Button[][] }> = [];
  const acks: string[] = [];
  const chat: Chat = {
    send: async (_c, text, buttons) => {
      sent.push({ id: sent.length + 1, text: unmarked(text).text, raw: text, buttons });
      return sent.length;
    },
    edit: async (_c, id, text, buttons) => {
      sent[id - 1] = { id, text: unmarked(text).text, raw: text, buttons };
    },
    ack: async (_p, note) => {
      acks.push(note ?? "");
    },
  };
  const timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];
  const clock: Clock = {
    after: (ms, fn) => {
      const t = { ms, fn, live: true };
      timers.push(t);
      return () => {
        t.live = false;
      };
    },
  };
  let i = 0;
  const battles = new Battles(chat, { next: async () => question(answers[i++] ?? "a") }, clock, { maxRounds: 3 });
  const say = (userId: number, text: string) => battles.onMessage({ kind: "message", chatId: CHAT, userId, name: `u${userId}`, text, group: true } satisfies Message);
  const press = (userId: number, data: string, messageId = sent.length) =>
    battles.onPress({ kind: "press", chatId: CHAT, userId, name: `u${userId}`, data, messageId, pressId: "x" } satisfies Press);
  /** Fires the newest live timer and waits for what it started. */
  const tick = async () => {
    const t = timers.findLast((x) => x.live);
    assert.ok(t, "no live timer");
    t.live = false;
    t.fn();
    await new Promise((r) => setImmediate(r));
  };
  const last = () => sent[sent.length - 1];
  return { sent, acks, say, press, tick, last, timers };
}

test("a battle runs from its first question to a winner", async () => {
  const t = setup(["a", "b"]);
  await t.say(1, "/battle");
  assert.match(t.last().text, /Battle\. Answer inside 20 seconds to get in/);
  assert.deepEqual(t.last().buttons?.[0].map((b) => b.data), ["p:1:a", "p:1:b"]);

  await t.press(1, "p:1:a");
  assert.equal(t.acks.at(-1), "You are in. Locked: AAA");
  await t.press(1, "p:1:b");
  assert.match(t.acks.at(-1) as string, /Locked: AAA\. First answer counts\./);
  await t.press(2, "p:1:a");
  await t.press(3, "p:1:b");
  // The first question never closes early: nobody knows who else is coming.
  assert.match(t.last().text, /Answer inside 20 seconds/);
  await t.tick();
  assert.match(t.last().text, /Answer: AAA/);
  assert.match(t.last().text, /In the battle: u1, u2, u3/);
  assert.match(t.last().text, /u3 bought the top\./);
  assert.match(t.last().text, /Powered by CoinGecko API/);

  await t.tick();
  assert.match(t.last().text, /Round 2\./);
  await t.press(3, "p:2:b");
  assert.equal(t.acks.at(-1), "You are out.");
  await t.press(9, "p:2:b");
  assert.equal(t.acks.at(-1), "You are not in this battle.");
  await t.press(1, "p:1:b");
  assert.equal(t.acks.at(-1), "That round is over.");
  await t.press(1, "p:2:b");
  await t.press(2, "p:2:a");
  assert.match(t.last().text, /u2 was dumped on\./);
  assert.match(t.last().text, /u1 wins\./);
  // The winner is tagged and bold; the closing table names players without tagging them again.
  assert.ok(t.last().raw.includes(bold(`${tag("1", "u1")} wins.`)));
  assert.ok(t.last().raw.endsWith("u1: 2\nu2: 1\nu3: 0"));
  assert.match(t.last().text, /u1: 2\nu2: 1\nu3: 0/);
});

test("the clock closes a round and a player who did not answer is out", async () => {
  const t = setup(["a", "a"]);
  await t.say(1, "/battle");
  await t.press(1, "p:1:a");
  await t.press(2, "p:1:a");
  await t.tick();
  assert.match(t.last().text, /Everyone got it\./);
  await t.tick();
  await t.press(1, "p:2:a");
  await t.tick();
  assert.match(t.last().text, /u2 fell asleep on the buy button\./);
  assert.match(t.last().text, /u1 wins\./);
});

test("when everyone is wrong nobody goes out, and the rounds run out to a shared win", async () => {
  const t = setup(["a", "a", "a"]);
  await t.say(1, "/battle");
  for (const n of [1, 2, 3]) {
    await t.press(1, `p:${n}:b`);
    await t.press(2, `p:${n}:b`);
    if (n === 1) await t.tick();
    if (n < 3) {
      assert.match(t.last().text, /Nobody got it, so nobody is out\./);
      await t.tick();
    }
  }
  assert.match(t.last().text, /Shared win: u1, u2\./);
});

test("a first question fewer than two answer is no battle, and a second /battle is refused while one is open", async () => {
  const t = setup(["a", "a"]);
  await t.say(1, "/battle@some_bot");
  await t.say(2, "/battle");
  assert.equal(t.last().text, "A battle is already open in this chat.");
  await t.tick();
  assert.match(t.sent[0].text, /Nobody answered, so there is no battle\./);
  await t.say(2, "/battle");
  await t.press(2, "p:1:a");
  await t.tick();
  assert.match(t.last().text, /Only u2 answered, so there is no battle\. \/battle to try again\./);
  assert.equal(t.timers.some((x) => x.live), false);
});

test("a big round names its first casualties and lists the rest", async () => {
  const t = setup(["a"]);
  await t.say(1, "/battle");
  await t.press(1, "p:1:a");
  await t.press(2, "p:1:a");
  for (let u = 3; u <= 10; u++) await t.press(u, "p:1:b");
  await t.tick();
  assert.match(t.last().text, /u3 bought the top\.\nu4 got front-run\./);
  assert.match(t.last().text, /Also out: u9, u10/);
});

test("only the starter stops a battle, and a stopped battle asks nothing more", async () => {
  const t = setup(["a", "a"]);
  await t.say(1, "/battle");
  await t.press(1, "p:1:a");
  await t.press(2, "p:1:a");
  await t.say(2, "/stop");
  assert.equal(t.last().text, "Only u1 can stop this battle.");
  await t.say(1, "/stop");
  assert.equal(t.last().text, "Battle stopped. Nobody wins.");
  assert.equal(t.timers.some((x) => x.live), false);
  await t.press(1, "p:1:a");
  assert.equal(t.acks.at(-1), "That round is over.");
});

test("solo counts a streak, ends on the first miss, and ignores another player's press", async () => {
  const t = setup(["a", "b", "a"]);
  await t.say(1, "/solo");
  assert.match(t.last().text, /u1, solo run\. 10 seconds\./);
  await t.press(2, "s:1:a");
  assert.equal(t.acks.at(-1), "That is not your question.");
  await t.press(1, "s:1:a");
  assert.match(t.sent[0].text, /Right\. 1 in a row\./);
  assert.match(t.last().text, /u1, 1 in a row\./);
  await t.press(1, "s:2:b");
  await t.press(1, "s:3:b");
  assert.match(t.last().text, /Wrong\. u1 finished on 2 in a row\./);
  assert.equal(t.sent.length, 3);
});

test("a solo question left unanswered ends the run when the clock runs out", async () => {
  const t = setup(["a", "a"]);
  await t.say(1, "/solo");
  await t.press(1, "s:1:a");
  await t.tick();
  assert.match(t.sent[1].text, /Out of time\. u1 finished on 1 in a row\./);
  await t.press(1, "s:2:a");
  assert.equal(t.acks.at(-1), "That is not your question.");
  assert.equal(t.sent.length, 2);
});

test("a question gives the date in full and a hint of each contract address", () => {
  assert.equal(longDate("2026-10-10"), "October 10, 2026");
  assert.equal(peek("GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump"), "GJAF****pump");
  const q = question("a");
  q.a = { ...q.a, address: "GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump" };
  const text = ask(q);
  assert.match(text, /Which had the higher market cap on January 2, 2026\?/);
  assert.match(text, /A: AAA \(AAA coin\) GJAF\*\*\*\*pump\nB: BBB \(BBB coin\)$/);
});

test("transport helpers: commands, long text, updates", () => {
  assert.deepEqual(command("/battle@some_bot 5"), { command: "battle", rest: "5" });
  assert.equal(command("hello /battle"), null);
  const long = `${"x".repeat(3000)}\n${"y".repeat(3000)}`;
  assert.deepEqual(parts(long).map((p) => p.length), [3000, 3000]);
  assert.equal(read({ update_id: 1, message: { text: "hi", from: { id: 5, is_bot: true }, chat: { id: 1, type: "private" } } }), null);
  assert.deepEqual(read({ update_id: 1, callback_query: { id: "q", data: "j", from: { id: 5, username: "abc" }, message: { message_id: 7, chat: { id: -1 } } } }), {
    kind: "press",
    chatId: -1,
    userId: 5,
    name: "@abc",
    data: "j",
    messageId: 7,
    pressId: "q",
  });
});

test("dollars print at three significant figures", () => {
  assert.equal(usd(1_234_567), "$1.23M");
  assert.equal(usd(45_600), "$45.6K");
  assert.equal(usd(812.4), "$812");
  assert.equal(usd(2_000_000_000), "$2B");
});
