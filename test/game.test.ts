import assert from "node:assert/strict";
import { test } from "node:test";
import { isOver, newGame, playRound, streak } from "../src/game.ts";
import { CoinGecko } from "../src/coingecko.ts";
import { type Coin, type History, MIN_RATIO, loadAddresses, loadHolders, pair, questionNow, questionOnChain, questionOnDay } from "../src/questions.ts";
import { Supply } from "../src/supply.ts";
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
  assert.match(reveal(q as NonNullable<typeof q>), /Holders on Solana right now:\nA: X \(x\) xAdd\*\*\*\*1111 120,000\nB: Y \(y\) yAdd\*\*\*\*1111 9,000\nAnswer: X/);
  const t = questionOnChain(sol("x", 120_000, 22.44), sol("y", 9_000, 61.07), "top10");
  assert.equal(t?.answer, "b");
  assert.match(ask(t as NonNullable<typeof t>), /^In which coin do the 10 biggest holders own more of the supply\?/);
  assert.match(reveal(t as NonNullable<typeof t>), /xAdd\*\*\*\*1111 22\.4%\n.*61\.1%\nAnswer: Y/);
  // A coin issued on another chain has a wrapped copy on Solana, with a handful of holders.
  assert.equal(questionOnChain(sol("x", 120_000, 22), sol("y", 3, 99, 2, "ethereum"), "holders"), null);
  assert.equal(questionOnChain(sol("x", 120_000, 22), sol("y", 3, 99, 2), "holders"), null);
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

test("the supply keeps a wrapped coin out of holder questions, lets a bridged Solana coin in, and reads each coin once", async () => {
  const infoCalls: string[] = [];
  const cg = fakeGecko(infoCalls);
  assert.deepEqual((await loadAddresses(cg)).get("ccc"), { address: "CccMint", chains: 2 });
  assert.deepEqual(await loadHolders(cg, "BbbMint"), { holders: 4_000, top10: 71.25 });
  infoCalls.length = 0;
  // 0.6 picks a holders question every time; the pair moves so every coin that may be asked about is.
  const picks = [0.6, 0, 0, 0.6, 0.99, 0.99, 0.6, 0, 0.99, 0.6, 0, 0];
  let n = 0;
  const supply = new Supply(cg, { dir: `${process.env.TMPDIR ?? "/tmp"}/capduel-test-history`, rand: () => picks[n++ % picks.length] });
  assert.equal(await supply.warm(), 4);
  const asked = new Set<string>();
  for (let i = 0; i < 4; i++) {
    const q = await supply.next();
    assert.equal(q.metric, "holders");
    asked.add(q.a.id).add(q.b.id);
  }
  assert.deepEqual([...asked].sort(), ["aaa", "bbb", "ddd"]);
  assert.deepEqual([...new Set(infoCalls)].sort(), ["AaaMint", "BbbMint", "DddMint"]);
  assert.equal(infoCalls.length, 3);
});
