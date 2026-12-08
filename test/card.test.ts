import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { Battles, type Clock } from "../src/battle.ts";
import { Cards } from "../src/card.ts";
import type { Question } from "../src/questions.ts";
import { type Button, type Chat, Telegram } from "../src/telegram.ts";

const coin = (symbol: string, image: string | null) => ({ id: symbol.toLowerCase(), symbol, name: symbol, image, marketCap: 1, volume: 1 });
const question = (a: string | null, b: string | null): Question => ({ a: coin("AAA", a), b: coin("B$B", b), metric: "market_cap", date: null, values: { a: 2, b: 1 }, answer: "a", ratio: 2, sources: [] });
const logo = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#ff0000" } }).png().toBuffer();

test("a card is a 1200 by 630 picture, and each logo is read once however often its coin comes round", async () => {
  let reads = 0;
  const cards = new Cards({ fetch: async () => (reads++, await logo()) });
  const q = question("https://x/a.png", "https://x/b.png");
  const meta = await sharp(await cards.draw(q)).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 1200, 630]);
  await cards.draw(q);
  assert.equal(reads, 2);
});

test("a coin with no logo, or one that cannot be read, still gets a card", async () => {
  const cards = new Cards({ fetch: async (url) => { if (url.includes("broken")) throw new Error("gone"); return new TextEncoder().encode("not a picture"); } });
  for (const q of [question(null, "https://x/broken.png"), question("https://x/text.png", null)]) {
    const meta = await sharp(await cards.draw(q)).metadata();
    assert.equal(meta.width, 1200);
  }
});

test("a question goes out with its picture, and without one when the picture cannot be drawn", async () => {
  const sent: Array<{ text: string; picture?: Uint8Array }> = [];
  const chat: Chat = { send: async (_c, text, _b, picture) => sent.push({ text, picture }), edit: async () => {}, ack: async () => {} };
  const clock: Clock = { after: () => () => {} };
  const say = (b: Battles, chatId: number) => b.onMessage({ kind: "message", chatId, userId: 1, name: "u1", text: "/battle", group: true });
  const questions = { next: async () => question(null, null) };
  await say(new Battles(chat, questions, clock, {}, { draw: async () => new Uint8Array([1, 2, 3]) }), 1);
  await say(new Battles(chat, questions, clock, {}, { draw: async () => { throw new Error("no"); } }), 2);
  await say(new Battles(chat, questions, clock), 3);
  assert.deepEqual(sent.map((s) => s.picture?.length), [3, undefined, undefined]);
  assert.ok(sent.every((s) => /Which has the higher market cap/.test(s.text)));
});

/** A Bot API that records each call and answers as told. */
function api(answer: (method: string) => unknown) {
  const calls: Array<{ method: string; body: any }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const method = String(input).split("/").pop() as string;
    const body = init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : "file"])) : JSON.parse(String(init?.body));
    calls.push({ method, body });
    const result = answer(method);
    return new Response(JSON.stringify(result === null ? { ok: false, description: "Bad Request" } : { ok: true, result }), { status: result === null ? 400 : 200 });
  }) as typeof fetch;
  return { calls, telegram: new Telegram({ token: "t", fetch: fetcher }) };
}
const buttons: Button[][] = [[{ text: "A", data: "p:1:a" }]];

test("a picture goes out as a photo with the text under it, and its edits go to the caption", async () => {
  const { calls, telegram } = api(() => ({ message_id: 7 }));
  assert.equal(await telegram.send(-1, "question", buttons, new Uint8Array([1])), 7);
  assert.equal(calls[0].method, "sendPhoto");
  assert.deepEqual([calls[0].body.caption, calls[0].body.photo, JSON.parse(calls[0].body.reply_markup).inline_keyboard[0][0].callback_data], ["question", "file", "p:1:a"]);
  await telegram.edit(-1, 7, "answer");
  assert.deepEqual([calls[1].method, calls[1].body.caption], ["editMessageCaption", "answer"]);
  // A message sent as text is still edited as text.
  await telegram.edit(-1, 8, "answer");
  assert.equal(calls[2].method, "editMessageText");
});

test("an answer too long for a caption keeps its start under the picture and sends the rest after it", async () => {
  const { calls, telegram } = api(() => ({ message_id: 7 }));
  await telegram.send(-1, "question", buttons, new Uint8Array([1]));
  await telegram.edit(-1, 7, `${"x".repeat(900)}\n${"y".repeat(600)}`);
  assert.deepEqual(calls.slice(1).map((c) => [c.method, (c.body.caption ?? c.body.text).length]), [["editMessageCaption", 900], ["sendMessage", 600]]);
});

test("a photo Telegram refuses, or text too long for a caption, goes out as an ordinary message", async () => {
  const refused = api((method) => (method === "sendPhoto" ? null : { message_id: 9 }));
  assert.equal(await refused.telegram.send(-1, "question", buttons, new Uint8Array([1])), 9);
  assert.deepEqual(refused.calls.map((c) => c.method), ["sendPhoto", "sendMessage"]);
  const long = api(() => ({ message_id: 9 }));
  await long.telegram.send(-1, "x".repeat(1100), buttons, new Uint8Array([1]));
  assert.deepEqual(long.calls.map((c) => c.method), ["sendMessage"]);
});
