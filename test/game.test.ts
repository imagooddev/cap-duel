import assert from "node:assert/strict";
import { test } from "node:test";
import { isOver, newGame, playRound, streak } from "../src/game.ts";
import { CoinGecko } from "../src/coingecko.ts";
import { type Coin, type History, MIN_RATIO, loadAddresses, loadHolders, pair, questionNow, questionOnChain, questionOnDay } from "../src/questions.ts";
import { Bank, type BankFile, pack } from "../src/bank.ts";
import { ask, reveal } from "../src/words.ts";

test("a wrong answer or no answer is out, the last one in wins", () => {
  let g = newGame(["ann", "bo", "cy"]);
  let r = playRound(g, "a", { ann: "a", bo: "b", cy: "a" });
  assert.deepEqual(r.out, ["bo"]);
  assert.equal(isOver(r.game), false);
  g = r.game;
  r = playRound(g, "b", { ann: "b" }); // cy did not answer
  assert.deepEqual(r.out, ["cy"]);
  assert.equal(r.game.winner, "ann");
  assert.equal(r.game.survived.ann, 2);
  assert.equal(r.game.survived.cy, 1);
});

test("when everyone left is wrong, nobody goes out", () => {
  const g = newGame(["ann", "bo"]);
  const r = playRound(g, "a", { ann: "b", bo: "b" });
  assert.equal(r.replay, true);
  assert.deepEqual(r.game.alive, ["ann", "bo"]);
  assert.equal(r.game.winner, null);
});

test("at the round limit the players still in share the win", () => {
  const g = newGame(["ann", "bo"], 1);
  const r = playRound(g, "a", { ann: "a", bo: "a" });
  assert.deepEqual(r.game.tied, ["ann", "bo"]);
  assert.throws(() => playRound(r.game, "a", {}));
});

test("a game needs two different players", () => {
  assert.throws(() => newGame(["ann", "ann"]));
});

test("a streak ends at the first miss", () => {
  assert.equal(streak([true, true, false, true]), 2);
  assert.equal(streak([true, true]), 2);
});

const coin = (id: string, marketCap: number, volume: number): Coin => ({ id, symbol: id.toUpperCase(), name: id, image: null, marketCap, volume });
const DAY = 86_400_000;
const hist = (mc: Array<[number, number]>): History => ({ marketCaps: new Map(mc.map(([d, v]) => [d * DAY, v])), volumes: new Map() });

test("the answer is the larger value, and each side keeps its figure", () => {
  const q = questionNow(coin("x", 5_000_000, 10), coin("y", 9_000_000, 99), "market_cap");
  assert.equal(q?.answer, "b");
  assert.deepEqual(q?.values, { a: 5_000_000, b: 9_000_000 });
  assert.equal(q?.date, null);
});

test("two values too close to call fairly make no question", () => {
  assert.equal(questionNow(coin("x", 100, 1), coin("y", 100 * (MIN_RATIO - 0.01), 1), "market_cap"), null);
});

test("a past day is one both coins were live on", () => {
  const a = hist([[10, 300], [11, 400], [12, 900]]);
  const b = hist([[12, 100], [13, 100]]);
  const q = questionOnDay(coin("x", 1, 1), a, coin("y", 1, 1), b, "market_cap", () => 0.99);
  assert.equal(q?.date, new Date(12 * DAY).toISOString().slice(0, 10));
  assert.equal(q?.answer, "a");
  assert.equal(questionOnDay(coin("x", 1, 1), hist([[1, 5]]), coin("y", 1, 1), hist([[2, 5]]), "market_cap"), null);
});

test("a pair is two different coins", () => {
  const coins = [coin("x", 1, 1), coin("y", 2, 2), coin("z", 3, 3)];
  for (const r of [0, 0.34, 0.67, 0.99]) {
    const [a, b] = pair(coins, () => r);
    assert.notEqual(a.id, b.id);
  }
});

const sol = (id: string, holders: number, top10: number, chains = 1, home?: string): Coin => ({ ...coin(id, 2_000_000, 1), address: `${id}Address11111111111111111111111111111111`, chains, home, holders, top10 });

test("holder questions are asked in their own words, between coins issued on Solana", () => {
  const q = questionOnChain(sol("x", 120_000, 22.44), sol("y", 9_000, 61.07), "holders");
  assert.equal(q?.answer, "a");
  assert.match(ask(q as NonNullable<typeof q>), /^Which has more holders on Solana right now\?/);
  assert.match(reveal(q as NonNullable<typeof q>), /Holders on Solana right now\n\nA: X \(x\) · 120,000 ✅\nB: Y \(y\) · 9,000\n\nAnswer: X\n\nPowered by CoinGecko API$/);
  const t = questionOnChain(sol("x", 120_000, 22.44), sol("y", 9_000, 61.07), "top10");
  assert.equal(t?.answer, "b");
  assert.match(ask(t as NonNullable<typeof t>), /^In which coin do the 10 biggest holders own more of the supply\?/);
  assert.match(reveal(t as NonNullable<typeof t>), /· 22\.4%\n.*61\.1% ✅\n\nAnswer: Y/);
  // A coin issued on another chain has a wrapped copy on Solana, with a handful of holders.
  assert.equal(questionOnChain(sol("x", 120_000, 22), sol("y", 3, 99, 2, "ethereum"), "holders"), null);
  assert.equal(questionOnChain(sol("x", 120_000, 22), sol("y", 3, 99, 2), "holders"), null);
  // From the bank the figures are a past day's, and the question says which.
  const d = questionOnChain(sol("x", 120_000, 22.44), sol("y", 9_000, 61.07), "holders", "2026-12-31");
  assert.match(ask(d as NonNullable<typeof d>), /^Which had more holders on Solana on December 31, 2026\?/);
  assert.match(reveal(d as NonNullable<typeof d>), /^Holders on Solana on December 31, 2026\n/);
  const e = questionOnChain(sol("x", 120_000, 22.44), sol("y", 9_000, 61.07), "top10", "2026-12-31");
  assert.match(ask(e as NonNullable<typeof e>), /^In which coin did the 10 biggest holders own more of the supply on December 31, 2026\?/);
  assert.match(reveal(e as NonNullable<typeof e>), /^Share of the supply the 10 biggest holders owned on Solana, December 31, 2026\n/);
  // One issued on Solana and bridged out is asked about like any other.
  assert.equal(questionOnChain(sol("x", 120_000, 22), sol("y", 900_000, 40, 5, "solana"), "holders")?.answer, "b");
  assert.equal(questionOnChain(sol("x", 120_000, 22), { ...sol("y", 0, 0), holders: undefined }, "holders"), null);
});

function fakeGecko(infoCalls: string[]) {
  const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  const markets = ["aaa", "bbb", "ccc", "ddd"].map((id, i) => ({ id, symbol: id, name: id, image: null, market_cap: (i + 2) * 1e6, total_volume: 5 }));
  const list = [
    { id: "aaa", platforms: { solana: "AaaMint" } },
    { id: "bbb", platforms: { solana: "BbbMint" } },
    { id: "ccc", platforms: { solana: "CccMint", ethereum: "0xccc" } },
    { id: "ddd", platforms: { solana: "DddMint", base: "0xddd" } },
  ];
  const homes: Record<string, string> = { ccc: "ethereum", ddd: "solana" };
  const holders: Record<string, [number, string]> = { AaaMint: [50_000, "30.5"], BbbMint: [4_000, "71.25"], CccMint: [1, "100"], DddMint: [900_000, "40"] };
  return new CoinGecko({
    key: "test",
    perMinute: 60_000,
    fetch: (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/coins/markets")) return answer(markets);
      if (url.includes("/coins/list")) return answer(list);
      const id = /\/coins\/(\w+)\?/.exec(url)?.[1];
      if (id) return answer({ asset_platform_id: homes[id] });
      const mint = /tokens\/(\w+)\/info/.exec(url)?.[1] as string;
      infoCalls.push(mint);
      return answer({ data: { attributes: { holders: { count: holders[mint][0], distribution_percentage: { top_10: holders[mint][1] } } } } });
    }) as typeof fetch,
  });
}

test("the loaders read a coin's address, chains and holder figures", async () => {
  const cg = fakeGecko([]);
  assert.deepEqual((await loadAddresses(cg)).get("ccc"), { address: "CccMint", chains: 2 });
  assert.deepEqual(await loadHolders(cg, "BbbMint"), { holders: 4_000, top10: 71.25 });
});

const bankFile = (): BankFile => ({
  built: "2026-12-31",
  coins: [sol("aaa", 50_000, 30.5), sol("bbb", 4_000, 71.25), sol("ccc", 1, 100, 2, "ethereum"), sol("ddd", 900_000, 40, 2, "solana"), { ...coin("eee", 3e6, 1), address: "EeeMint", chains: 1 }, sol("fff", 70, 12)],
  caps: {
    aaa: pack(hist([[20_000, 5e6], [20_001, 6e6], [20_003, 7e6]]).marketCaps),
    bbb: pack(hist([[20_001, 1e6], [20_002, 1e6], [20_003, 2e6]]).marketCaps),
    ccc: pack(hist([[20_003, 9e8]]).marketCaps),
    ddd: pack(hist([[20_003, 4e7]]).marketCaps),
    eee: pack(hist([[20_003, 3e5]]).marketCaps),
    fff: pack(new Map()),
  },
});

test("a packed history keeps every day's figure and leaves a gap a gap", () => {
  const p = pack(hist([[20_000, 5e6], [20_001, 6e6], [20_003, 7e6]]).marketCaps);
  assert.deepEqual(p, { from: 20_000, values: [5e6, 6e6, 0, 7e6] });
  assert.deepEqual(pack(new Map()), { from: 0, values: [] });
});

test("the bank asks holder questions as of the day it was built, between coins issued on Solana that have figures", async () => {
  // 0.6 picks a holders question every time; the pair moves so every coin that may be asked about is.
  const picks = [0.6, 0, 0, 0.6, 0.99, 0.99, 0.6, 0, 0.99, 0.6, 0.3, 0.3, 0.6, 0.6, 0];
  let n = 0;
  const bank = new Bank(bankFile(), () => picks[n++ % picks.length]);
  assert.deepEqual(bank.size, { coins: 5, withHolders: 4, withHolderDays: 0 });
  const asked = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const q = await bank.next();
    assert.equal(q.metric, "holders");
    assert.equal(q.date, "2026-12-31");
    asked.add(q.a.id).add(q.b.id);
  }
  // ccc is a wrapped copy and eee has no figures; fff has figures and no history, and is still asked about.
  assert.deepEqual([...asked].sort(), ["aaa", "bbb", "ddd", "fff"]);
});

test("the bank's market cap questions are on a past day both coins have, never on a gap", async () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 0.4999;
  const bank = new Bank(bankFile(), rand);
  const gap = new Date(20_002 * DAY).toISOString().slice(0, 10);
  for (let i = 0; i < 200; i++) {
    const q = await bank.next();
    assert.equal(q.metric, "market_cap");
    assert.ok(q.date && q.date < "2026-12-31");
    assert.notEqual(q.a.id, "fff");
    assert.notEqual(q.b.id, "fff");
    if (q.a.id === "aaa" || q.b.id === "aaa") assert.notEqual(q.date, gap);
  }
});

test("with holders banked for past days, a holders question is on a day both coins have, and falls back to the build day", async () => {
  const days = (rows: Array<[number, number]>) => pack(new Map(rows.map(([d, v]) => [d * DAY, v])));
  const file = { ...bankFile(), holders: { aaa: days([[20_000, 10_000], [20_007, 30_000]]), bbb: days([[20_007, 2_000], [20_014, 3_000]]), ddd: days([[20_021, 5]]) } };
  // 0.6 asks about holders on a past day; the pairs are aaa with bbb, then aaa with ddd, who share no day.
  const picks = [0.6, 0, 0, 0.5, 0.6, 0, 0.5];
  let n = 0;
  const bank = new Bank(file, () => picks[n++ % picks.length]);
  assert.equal(bank.size.withHolderDays, 3);
  const q = await bank.next();
  assert.deepEqual([q.a.id, q.b.id, q.metric, q.date, q.values], ["aaa", "bbb", "holders", new Date(20_007 * DAY).toISOString().slice(0, 10), { a: 30_000, b: 2_000 }]);
  const r = await bank.next();
  assert.deepEqual([r.a.id, r.b.id, r.metric, r.date], ["aaa", "ddd", "holders", "2026-12-31"]);
});

test("a bank with nothing to ask about says how to build one", () => {
  assert.throws(() => new Bank({ built: "2026-12-31", coins: [], caps: {} }), /src\/bake\.ts/);
  assert.throws(() => Bank.load("/nonexistent/bank.json"), /No question bank/);
});
