// The battle: everyone still in answers the same question; a wrong answer or
// no answer puts a player out; the last one in wins. Pure state, no network,
// no clock: the chat layer collects answers and calls `playRound`.

export type Pick = "a" | "b";

export type Game = {
  players: string[];
  alive: string[];
  round: number;
  /** Rounds each player survived, for the final table. */
  survived: Record<string, number>;
  winner: string | null;
  /** Set when the game ended with more than one player in: they share it. */
  tied: string[] | null;
  maxRounds: number;
};

export type RoundResult = {
  game: Game;
  out: string[];
  /** True when everyone left got it wrong, so nobody went out and the round does not count. */
  replay: boolean;
};

export function newGame(players: string[], maxRounds = 25): Game {
  const unique = [...new Set(players)];
  if (unique.length < 2) throw new Error("A battle needs at least two players.");
  return {
    players: unique,
    alive: unique,
    round: 0,
    survived: Object.fromEntries(unique.map((p) => [p, 0])),
    winner: null,
    tied: null,
    maxRounds,
  };
}

export const isOver = (g: Game) => g.winner !== null || g.tied !== null;

/**
 * Scores one round. `answers` holds each player's pick; a player missing
 * from it did not answer in time and is out. If every player left is wrong
 * the round is replayed with nobody out, so a game cannot end with no
 * winner. At `maxRounds` whoever is still in shares the win.
 */
export function playRound(g: Game, correct: Pick, answers: Record<string, Pick | undefined>): RoundResult {
  if (isOver(g)) throw new Error("This game is over.");
  const right = g.alive.filter((p) => answers[p] === correct);
  const round = g.round + 1;
  if (right.length === 0) {
    const game = { ...g, round };
    if (round >= g.maxRounds) game.tied = [...g.alive];
    return { game, out: [], replay: true };
  }
  const out = g.alive.filter((p) => !right.includes(p));
  const survived = { ...g.survived };
  for (const p of right) survived[p]++;
  const game: Game = { ...g, alive: right, round, survived };
  if (right.length === 1) game.winner = right[0];
  else if (round >= g.maxRounds) game.tied = right;
  return { game, out, replay: false };
}

/** Solo play: how many in a row before the first miss. */
export function streak(results: boolean[]): number {
  const miss = results.indexOf(false);
  return miss === -1 ? results.length : miss;
}
