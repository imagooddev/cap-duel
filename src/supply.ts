// Where the bot's questions come from: the coin list, read again every ten
// minutes, and each coin's daily history, read once a day and kept on disk
// (data/history/, not in the repo), since a closed day never changes.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Questions } from "./battle.ts";
import type { CoinGecko } from "./coingecko.ts";
import { type Coin, type History, type Question, loadAddresses, loadCoins, loadHistory, pair, questionNow, questionOnDay } from "./questions.ts";

const COINS_TTL_MS = 10 * 60_000;
const DAY_MS = 86_400_000;
const today = () => Math.floor(Date.now() / DAY_MS);

type Stored = { day: number; marketCaps: Array<[number, number]>; volumes: Array<[number, number]> };

export class Supply implements Questions {
  private cg: CoinGecko;
  private dir: string;
  private rand: () => number;
  private coins: Coin[] = [];
  private coinsAt = 0;
  private addresses = new Map<string, string>();
  private addressesDay = -1;
  private histories = new Map<string, { day: number; history: History }>();

  constructor(cg: CoinGecko, opts: { dir?: string; rand?: () => number } = {}) {
    this.cg = cg;
    this.dir = opts.dir ?? join(import.meta.dirname, "..", "data", "history");
    this.rand = opts.rand ?? Math.random;
    mkdirSync(this.dir, { recursive: true });
  }

  /** Reads the coin list, so the first question does not wait on it. Returns how many coins are in play. */
  async warm(): Promise<number> {
    return (await this.list()).length;
  }

  private async list(): Promise<Coin[]> {
    if (!this.coins.length || Date.now() - this.coinsAt > COINS_TTL_MS) {
      try {
        const coins = await loadCoins(this.cg);
        if (this.addressesDay !== today()) {
          try {
            this.addresses = await loadAddresses(this.cg);
            this.addressesDay = today();
          } catch {
            // Without the addresses a question still stands; it only loses its hint.
          }
        }
        this.coins = coins.map((c) => ({ ...c, address: this.addresses.get(c.id) }));
        this.coinsAt = Date.now();
      } catch (e) {
        // A list ten minutes old still makes fair questions; with none at all there is nothing to ask.
        if (!this.coins.length) throw e;
      }
    }
    return this.coins;
  }

  private file = (id: string) => join(this.dir, `${id.replace(/[^a-z0-9_-]/gi, "_")}.json`);

  private async history(id: string): Promise<History> {
    const day = today();
    const held = this.histories.get(id);
    if (held?.day === day) return held.history;
    let history: History | null = null;
    try {
      const s = JSON.parse(readFileSync(this.file(id), "utf8")) as Stored;
      if (s.day === day) history = { marketCaps: new Map(s.marketCaps), volumes: new Map(s.volumes) };
    } catch {
      // No file yet, or one that does not parse: read it from the API.
    }
    if (!history) {
      history = await loadHistory(this.cg, id);
      const stored: Stored = { day, marketCaps: [...history.marketCaps], volumes: [...history.volumes] };
      writeFileSync(this.file(id), JSON.stringify(stored));
    }
    this.histories.set(id, { day, history });
    return history;
  }

  /** Market cap only: half the questions are about now, half about a past day both coins were live on. */
  async next(): Promise<Question> {
    const coins = await this.list();
    for (let tries = 0; tries < 30; tries++) {
      const [a, b] = pair(coins, this.rand);
      const q = this.rand() < 0.5 ? questionNow(a, b, "market_cap") : questionOnDay(a, await this.history(a.id), b, await this.history(b.id), "market_cap", this.rand);
      if (q) return q;
    }
    throw new Error("No fair question found in 30 tries.");
  }
}
