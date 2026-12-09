import assert from "node:assert/strict";
import { test } from "node:test";
import { Battles, type Clock } from "../src/battle.ts";
import { literal, Discord, type Socket } from "../src/discord.ts";
import type { Question } from "../src/questions.ts";
import type { Incoming } from "../src/telegram.ts";

/** A Discord that records each REST call and answers as told. */
function api(answer: (method: string, path: string) => unknown = () => ({ id: "900000000000000001" })) {
  const calls: Array<{ method: string; path: string; body: any }> = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace("https://discord.com/api/v10", "");
    const body = init?.body instanceof FormData ? { ...JSON.parse(String(init.body.get("payload_json"))), file: (init.body.get("files[0]") as File).name } : init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path, body });
    assert.equal((init?.headers as Record<string, string>).authorization, "Bot t");
    const result = answer(init?.method ?? "GET", path);
    if (result === null) return new Response(JSON.stringify({ message: "Missing Access" }), { status: 403 });
    return new Response(JSON.stringify(result), { status: 200 });
  }) as typeof fetch;
  let socket: (Socket & { sent: any[]; closed?: number }) | null = null;
  const discord = new Discord({
    token: "t",
    fetch: fetcher,
    wait: async () => {},
    socket: () => (socket = { sent: [], send(d) { this.sent.push(JSON.parse(d)); }, close(code) { this.closed = code; this.onclose?.({ code: code ?? 1000 }); }, onmessage: null, onclose: null, onerror: null }),
  });
  return { calls, discord, socket: () => socket!, push: (m: unknown) => socket!.onmessage?.({ data: JSON.stringify(m) }) };
}
const CHANNEL = "1234567890123456789";
const user = (id: string, name: string) => ({ user: { id, username: name, global_name: name.toUpperCase() } });
const commandFrom = (id: string, name: string) => ({ id: "1", token: "tok", type: 2, channel_id: CHANNEL, guild_id: "5", member: user(id, name), data: { name: "battle" } });
const pressFrom = (id: string, name: string, message: string, data = "p:1:a") => ({ id: "2", token: "tok2", type: 3, channel_id: CHANNEL, guild_id: "5", member: user(id, name), data: { custom_id: data }, message: { id: message } });

test("a slash command and a button press read as the game's own message and press", () => {
  const { discord } = api();
  const m = discord.read(commandFrom("111111111111111111", "ann")) as Incoming & { kind: "message" };
  assert.deepEqual([m.kind, m.text, m.name, m.group], ["message", "/battle", "ANN", true]);
  const p = discord.read(pressFrom("111111111111111112", "bob", "900000000000000001")) as Incoming & { kind: "press" };
  assert.deepEqual([p.kind, p.data, p.pressId, p.chatId], ["press", "p:1:a", "2/tok2", m.chatId]);
  // Two ids that differ only in their last digit are two players: a plain number would have merged them.
  assert.notEqual(p.userId, m.userId);
  assert.equal(discord.read({ type: 2, channel_id: CHANNEL, user: { id: "9", bot: true }, data: { name: "battle" } }), null);
  assert.equal(discord.read({ type: 1 }), null);
});

test("a question goes to the channel with its picture and buttons, and its answer replaces the text and takes the buttons away", async () => {
  const { calls, discord } = api();
  const chat = (discord.read(commandFrom("1", "ann")) as Incoming).chatId;
  const id = await discord.send(chat, "question @everyone", [[{ text: "A: AAA", data: "p:1:a" }]], new Uint8Array([1]));
  assert.deepEqual([calls[0].method, calls[0].path], ["POST", `/channels/${CHANNEL}/messages`]);
  assert.deepEqual([calls[0].body.content, calls[0].body.file, calls[0].body.components[0].components[0].custom_id, calls[0].body.allowed_mentions.parse.length], ["question @everyone", "card.jpg", "p:1:a", 0]);
  await discord.edit(chat, id, "answer");
  assert.deepEqual([calls[1].method, calls[1].path, calls[1].body.content, calls[1].body.components.length], ["PATCH", `/channels/${CHANNEL}/messages/900000000000000001`, "answer", 0]);
  // A press on that message comes back with the number the game was given for it.
  assert.equal((discord.read(pressFrom("1", "ann", "900000000000000001")) as Incoming & { kind: "press" }).messageId, id);
});

test("a picture Discord refuses leaves the question as text, and long text is split", async () => {
  let first = true;
  const { calls, discord } = api(() => (first ? ((first = false), null) : { id: "900000000000000002" }));
  const chat = (discord.read(commandFrom("1", "ann")) as Incoming).chatId;
  await discord.send(chat, "question", undefined, new Uint8Array([1]));
  assert.deepEqual(calls.map((c) => c.body.file), ["card.jpg", undefined]);
  calls.length = 0;
  await discord.send(chat, `${"x".repeat(1500)}\n${"y".repeat(1500)}`);
  assert.deepEqual(calls.map((c) => c.body.content.length), [1500, 1500]);
});

test("a press is answered privately with its note, or silently without one", async () => {
  const { calls, discord } = api(() => ({}));
  await discord.ack("2/tok2", "Locked: AAA");
  await discord.ack("2/tok2");
  assert.deepEqual(calls.map((c) => [c.path, c.body.type, c.body.data?.flags]), [["/interactions/2/tok2/callback", 4, 64], ["/interactions/2/tok2/callback", 6, undefined]]);
});

test("the connection says who it is, keeps time, hands interactions to the game and picks a dropped session up", async () => {
  const { calls, discord, socket, push } = api((_m, path) => (path === "/gateway/bot" ? { url: "wss://gateway.example" } : {}));
  const got: Incoming[] = [];
  const errors: unknown[] = [];
  const running = discord.run(async (u) => void got.push(u), (e) => errors.push(e));
  await new Promise((r) => setImmediate(r));
  push({ op: 10, d: { heartbeat_interval: 60_000 } });
  assert.deepEqual([socket().sent[0].op, socket().sent[0].d.intents, socket().sent[0].d.token], [2, 0, "t"]);
  push({ op: 0, s: 1, t: "READY", d: { session_id: "sess", resume_gateway_url: "wss://resume.example" } });
  push({ op: 0, s: 2, t: "INTERACTION_CREATE", d: commandFrom("1", "ann") });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(got[0].kind, "message");
  // The command was answered at once, privately.
  assert.deepEqual(calls.filter((c) => c.path.includes("callback")).map((c) => [c.body.type, c.body.data.flags]), [[4, 64]]);
  // Discord asks for a reconnect: the next connection resumes rather than starting over.
  const before = socket();
  push({ op: 7, d: null });
  await new Promise((r) => setImmediate(r));
  assert.notEqual(socket(), before);
  push({ op: 10, d: { heartbeat_interval: 60_000 } });
  assert.deepEqual([socket().sent[0].op, socket().sent[0].d.session_id, socket().sent[0].d.seq], [6, "sess", 2]);
  discord.stop();
  await running;
  assert.deepEqual(errors, []);
});

test("a bad token ends the connection for good and says so", async () => {
  const { discord, socket } = api((_m, path) => (path === "/gateway/bot" ? { url: "wss://gateway.example" } : {}));
  const errors: unknown[] = [];
  const running = discord.run(async () => {}, (e) => errors.push(e));
  await new Promise((r) => setImmediate(r));
  socket().onclose?.({ code: 4004 });
  await running;
  assert.match(String(errors[0]), /for good \(4004\)/);
});

test("a whole battle plays through Discord", async () => {
  const { calls, discord } = api(() => ({ id: "900000000000000009" }));
  const timers: Array<() => void> = [];
  const clock: Clock = { after: (_ms, fn) => (timers.push(fn), () => {}) };
  const coin = (symbol: string) => ({ id: symbol, symbol, name: symbol, image: null, marketCap: 1, volume: 1 });
  const q: Question = { a: coin("AAA"), b: coin("BBB"), metric: "market_cap", date: null, values: { a: 2, b: 1 }, answer: "a", ratio: 2, sources: [] };
  const battles = new Battles(discord, { next: async () => q }, clock);
  const go = (d: Record<string, any>) => { const u = discord.read(d) as Incoming; return u.kind === "message" ? battles.onMessage(u) : battles.onPress(u); };
  await go(commandFrom("1", "ann"));
  await go(pressFrom("1", "ann", "900000000000000009", "p:1:a"));
  await go(pressFrom("2", "bob", "900000000000000009", "p:1:b"));
  timers.at(-1)!();
  await new Promise((r) => setImmediate(r));
  const edit = calls.find((c) => c.method === "PATCH")!;
  assert.match(edit.body.content, /Answer: AAA/);
  // Players are mentioned where something happens to them, and only they may be notified.
  assert.match(edit.body.content, /In the battle: <@1>, <@2>\n<@2> /);
  assert.match(edit.body.content, /\*\*<@1> wins\.\*\*/);
  assert.deepEqual(edit.body.allowed_mentions, { parse: [], users: ["1", "2"] });
  assert.match(edit.body.content, /ANN: 1\nBOB: 0$/);
});

test("text reaches Discord letter for letter", () => {
  assert.equal(literal("A: DADDY (Daddy Tate) 4Cnk****pump"), "A: DADDY (Daddy Tate) 4Cnk\\*\\*\\*\\*pump");
  assert.equal(literal("_X_ ~~y~~ `z` a|b"), "\\_X\\_ \\~\\~y\\~\\~ \\`z\\` a\\|b");
  assert.equal(literal("# one\n> two\n- three\n/solo to go again."), "\\# one\n\\> two\n\\- three\n/solo to go again.");
});
