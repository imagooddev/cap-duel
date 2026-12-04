import assert from "node:assert/strict";
import { test } from "node:test";
import { isOver, newGame, playRound, streak } from "../src/game.ts";
import { type Coin, type History, MIN_RATIO, pair, questionNow, questionOnDay } from "../src/questions.ts";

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
