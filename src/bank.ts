// Where the bot's questions come from: a bank of dated figures read from
// CoinGecko once (src/bake.ts) and kept in data/bank.json. The running bot
// asks CoinGecko nothing, so no rate limit, expired key or outage can stop a
// game. Every question carries the day its figures are from, since a bank
// cannot say "right now".

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Questions } from "./battle.ts";
import { type Coin, type History, type Question, pair, questionHoldersOnDay, questionOnChain, questionOnDay, solanaHome } from "./questions.ts";

const DAY_MS = 86_400_000;
export const BANK_PATH = join(import.meta.dirname, "..", "data", "bank.json");

export type BankFile = {
  /** The UTC day (YYYY-MM-DD) the coin list and the holder figures were read. */
  built: string;
  /** The coins in play, with their holder figures where CoinGecko gave them. */
  coins: Coin[];
  /** By coin id: the first day held (days since 1970) and one market cap a day from it, 0 where there is none. */
  caps: Record<string, Packed>;
  /** By coin id, packed the same way: holders on Solana on past days, where a paid plan gave them. */
  holders?: Record<string, Packed>;
};

export type Packed = { from: number; values: number[] };

/** A figure a day, by unix day start (ms), packed for the file: one number a day from the first. */
export function pack(byDay: Map<number, number>): Packed {
  const days = [...byDay.keys()].map((ms) => Math.round(ms / DAY_MS));
  if (!days.length) return { from: 0, values: [] };
  const from = Math.min(...days);
  const values = new Array<number>(Math.max(...days) - from + 1).fill(0);
  for (const [ms, v] of byDay) values[Math.round(ms / DAY_MS) - from] = Math.round(v);
  return { from, values };
}

const unpack = (p: Packed): Map<number, number> => new Map(p.values.flatMap((v, i) => (v > 0 ? [[(p.from + i) * DAY_MS, v] as [number, number]] : [])));

export class Bank implements Questions {
  readonly built: string;
  private coins: Coin[];
  private native: Coin[];
  private histories: Map<string, History>;
  private holderDays: Map<string, Map<number, number>>;
  private rand: () => number;

  constructor(file: BankFile, rand: () => number = Math.random) {
    this.built = file.built;
    this.histories = new Map(Object.entries(file.caps).map(([id, p]) => [id, { marketCaps: unpack(p), volumes: new Map() }]));
    this.holderDays = new Map(Object.entries(file.holders ?? {}).map(([id, p]) => [id, unpack(p)]));
    // A coin with no history can only be asked about its holders, and one with no holder figures only about its past.
    this.coins = file.coins.filter((c) => (this.histories.get(c.id)?.marketCaps.size ?? 0) > 0);
    this.native = file.coins.filter((c) => solanaHome(c) && (c.holders ?? 0) > 0 && (c.top10 ?? 0) > 0);
    this.rand = rand;
    if (this.coins.length < 2) throw new Error("The bank holds fewer than two coins with a history. Build it again: node --env-file=.env src/bake.ts");
  }

  static load(path: string = BANK_PATH, rand?: () => number): Bank {
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      throw new Error(`No question bank at ${path}. Build one: node --env-file=.env src/bake.ts`);
    }
    return new Bank(JSON.parse(text) as BankFile, rand);
  }

  /** Coins with a market cap history, coins with holder figures, and those of them with holders on past days. */
  get size(): { coins: number; withHolders: number; withHolderDays: number } {
    return { coins: this.coins.length, withHolders: this.native.length, withHolderDays: this.native.filter((c) => this.holderDays.get(c.id)?.size).length };
  }

  /**
   * Half the questions are market cap on a past day both coins were live
   * on. The other half are Solana on-chain, between coins issued on Solana:
   * three in five on holders, on a past day both have a count for or else
   * the day the bank was built, and two in five on the share the ten largest
   * held that day.
   */
  async next(): Promise<Question> {
    for (let tries = 0; tries < 30; tries++) {
      const kind = this.rand();
      let q: Question | null;
      if (kind >= 0.5 && this.native.length >= 2) {
        const [a, b] = pair(this.native, this.rand);
        const [da, db] = [this.holderDays.get(a.id), this.holderDays.get(b.id)];
        // Two holder questions in three are on a past day, where the bank has one for both coins.
        const past = kind < 0.7 && da && db ? questionHoldersOnDay(a, da, b, db, this.rand) : null;
        q = past ?? questionOnChain(a, b, kind < 0.8 ? "holders" : "top10", this.built);
      } else {
        const [a, b] = pair(this.coins, this.rand);
        q = questionOnDay(a, this.histories.get(a.id) as History, b, this.histories.get(b.id) as History, "market_cap", this.rand);
      }
      if (q) return q;
    }
    throw new Error("No fair question found in 30 tries.");
  }
}
