// Questions: two Solana coins, one metric, one moment. The answer and both
// values are read from CoinGecko data, never made up, and a question whose
// two values are too close to call fairly is not asked.

import { CoinGecko, HISTORY_DAYS, sourceOf } from "./coingecko.ts";
import type { Pick } from "./game.ts";

export type Metric = "market_cap" | "volume" | OnChainMetric;
/** Read from Solana on-chain data: how many wallets hold the coin, and the share its ten largest holders own. */
export type OnChainMetric = "holders" | "top10";

export type Coin = { id: string; symbol: string; name: string; image: string | null; marketCap: number; volume: number; /** Its Solana contract address, when CoinGecko lists one. */ address?: string;
  /** How many chains CoinGecko lists it on. */
  chains?: number;
  /** The chain it was issued on, read for a coin on more than one: elsewhere than Solana, its Solana figures are a wrapped copy's. */
  home?: string;
  /** Wallets holding it on Solana. */
  holders?: number;
  /** Percent of the supply its ten largest holders own on Solana. */
  top10?: number;
};

/** Daily history of one coin: unix day start (ms) to value. */
export type History = { marketCaps: Map<number, number>; volumes: Map<number, number> };

export type Question = {
  a: Coin;
  b: Coin;
  metric: Metric;
  /** ISO date (YYYY-MM-DD) for a past day, null for now. */
  date: string | null;
  values: { a: number; b: number };
  answer: Pick;
  /** Larger value over the smaller. Closer to 1 is harder. */
  ratio: number;
  sources: string[];
};

export const CATEGORY = "solana-meme-coins";
/** A coin smaller than this today is left out: players should have a fair chance of knowing it, and copies of a known name sit below it. */
export const MIN_MARKET_CAP = 1_000_000;
/** A coin that has fallen below that is still one players know when it was once worth this much. */
export const KNOWN_PEAK = 10_000_000;
/** For at least this many days: one day up there is a spike, or a bad reading, and nobody remembers it. */
export const KNOWN_DAYS = 7;
/** No coin worth less than this today is read at all. */
export const FLOOR = 10_000;
/** Below this the two values are too close for a fair question. */
export const MIN_RATIO = 1.15;

const MARKETS = "/coins/markets";
const marketsParams = { vs_currency: "usd", category: CATEGORY, order: "market_cap_desc", per_page: 250, page: 1 };

/** Solana meme coins worth `min` or more, largest first, with both figures present. Up to four pages of 250. */
export async function loadCoins(cg: CoinGecko, min: number = MIN_MARKET_CAP): Promise<Coin[]> {
  const rows: Array<Record<string, any>> = [];
  for (let page = 1; page <= 4; page++) {
    const got = await cg.get<Array<Record<string, any>>>(MARKETS, { ...marketsParams, page });
    rows.push(...got);
    // The list is largest first, so a page that ends below the floor is the last one needed.
    if (got.length < marketsParams.per_page || !(got.at(-1)?.market_cap >= min)) break;
  }
  return rows
    // A ticker of nothing but spaces cannot be asked about.
    .filter((r) => r.market_cap >= min && r.total_volume > 0 && /[\p{L}\p{N}]/u.test(String(r.symbol)))
    .map((r) => ({ id: r.id, symbol: String(r.symbol).toUpperCase(), name: r.name, image: r.image ?? null, marketCap: r.market_cap, volume: r.total_volume }));
}

/** Every coin's Solana contract address by CoinGecko id, and how many chains it is on. One large call, so the caller keeps it for a day. */
export async function loadAddresses(cg: CoinGecko): Promise<Map<string, { address: string; chains: number }>> {
  const rows = await cg.get<Array<{ id: string; platforms?: Record<string, string | null> }>>("/coins/list", { include_platform: true });
  const out = new Map<string, { address: string; chains: number }>();
  for (const r of rows) if (r.platforms?.solana) out.set(r.id, { address: r.platforms.solana, chains: Object.values(r.platforms).filter(Boolean).length });
  return out;
}

const infoPath = (address: string) => `/onchain/networks/solana/tokens/${address}/info`;

/** A coin's holders on Solana, from CoinGecko's on-chain data. Null when it gives no count. */
export async function loadHolders(cg: CoinGecko, address: string): Promise<{ holders: number; top10: number } | null> {
  const r = await cg.get<{ data?: { attributes?: { holders?: { count?: number; distribution_percentage?: { top_10?: string | number } } } } }>(infoPath(address));
  const h = r.data?.attributes?.holders;
  const holders = Number(h?.count);
  const top10 = Number(h?.distribution_percentage?.top_10);
  return holders > 0 && top10 > 0 ? { holders, top10 } : null;
}

const holdersChartPath = (address: string) => `/onchain/networks/solana/tokens/${address}/holders_chart`;

/** A coin's holder count on past days, by unix day start (ms). A paid plan's endpoint: about one point a week over two years. */
export async function loadHoldersHistory(cg: CoinGecko, address: string): Promise<Map<number, number>> {
  const r = await cg.get<{ data?: { attributes?: { token_holders_list?: Array<[string, number]> } } }>(holdersChartPath(address), { days: "max" });
  const day = (ms: number) => Math.floor(ms / 86_400_000) * 86_400_000;
  const today = day(Date.now());
  const rows = (r.data?.attributes?.token_holders_list ?? []).map(([t, v]) => [day(Date.parse(t)), Number(v)] as [number, number]);
  return new Map(rows.filter(([t, v]) => t < today && v > 0));
}

/**
 * Which of two coins had more holders on a past day both have a count for.
 * Null when either was issued on another chain, or they share no day.
 */
export function questionHoldersOnDay(a: Coin, ha: Map<number, number>, b: Coin, hb: Map<number, number>, rand: () => number = Math.random): Question | null {
  if (!solanaHome(a) || !solanaHome(b)) return null;
  const shared = [...ha.keys()].filter((d) => hb.has(d));
  if (!shared.length) return null;
  const d = shared[Math.floor(rand() * shared.length)];
  return build(a, b, "holders", new Date(d).toISOString().slice(0, 10), ha.get(d) as number, hb.get(d) as number, [
    sourceOf(holdersChartPath(a.address as string), { days: "max" }),
    sourceOf(holdersChartPath(b.address as string), { days: "max" }),
  ]);
}

/** The chain a coin was issued on, as CoinGecko names it ("solana", "ethereum"). One call; it does not change. */
export async function loadHome(cg: CoinGecko, id: string): Promise<string | null> {
  const r = await cg.get<{ asset_platform_id?: string | null }>(`/coins/${id}`, { localization: false, tickers: false, market_data: false, community_data: false, developer_data: false, sparkline: false });
  return r.asset_platform_id ?? null;
}

/**
 * Whether a coin's Solana holder figures describe the coin itself: it is on
 * Solana alone, or it was issued there and only bridged elsewhere (BONK,
 * WIF). A coin issued on another chain has a wrapped copy on Solana.
 */
export const solanaHome = (c: Coin) => Boolean(c.address) && (c.chains === 1 || c.home === "solana");

/**
 * Which of two coins has more holders, or the more concentrated ones, on
 * Solana. Null when either coin was issued on another chain: a wrapped copy
 * with a handful of holders would make the question unfair. `date` is the
 * day the figures were read, when they are not today's.
 */
export function questionOnChain(a: Coin, b: Coin, metric: OnChainMetric, date: string | null = null): Question | null {
  if (!solanaHome(a) || !solanaHome(b)) return null;
  const v = (c: Coin) => (metric === "holders" ? c.holders : c.top10) ?? 0;
  return build(a, b, metric, date, v(a), v(b), [sourceOf(infoPath(a.address as string)), sourceOf(infoPath(b.address as string))]);
}

const chartPath = (id: string) => `/coins/${id}/market_chart`;
const chartParams = { vs_currency: "usd", days: HISTORY_DAYS, interval: "daily" };

/** One call per coin; the caller keeps the result, since history does not change. */
export async function loadHistory(cg: CoinGecko, id: string): Promise<History> {
  const r = await cg.get<{ market_caps: Array<[number, number]>; total_volumes: Array<[number, number]> }>(chartPath(id), chartParams);
  const day = (ms: number) => Math.floor(ms / 86_400_000) * 86_400_000;
  const today = day(Date.now());
  // The last point is the current, unfinished day. A past-day question never uses it.
  const closed = (rows: Array<[number, number]>) => new Map(rows.filter(([t, v]) => day(t) < today && v > 0).map(([t, v]) => [day(t), v]));
  return { marketCaps: closed(r.market_caps), volumes: closed(r.total_volumes) };
}

function build(a: Coin, b: Coin, metric: Metric, date: string | null, va: number, vb: number, sources: string[]): Question | null {
  if (!(va > 0) || !(vb > 0)) return null;
  const ratio = Math.max(va, vb) / Math.min(va, vb);
  if (ratio < MIN_RATIO) return null;
  return { a, b, metric, date, values: { a: va, b: vb }, answer: va > vb ? "a" : "b", ratio, sources };
}

/** Which of two coins is bigger right now, from the list already loaded. */
export function questionNow(a: Coin, b: Coin, metric: "market_cap" | "volume"): Question | null {
  const v = (c: Coin) => (metric === "market_cap" ? c.marketCap : c.volume);
  return build(a, b, metric, null, v(a), v(b), [sourceOf(MARKETS, marketsParams)]);
}

/**
 * Which of two coins was bigger on a past day when both were live. `rand`
 * picks the day among those both histories cover; null when they share none.
 */
export function questionOnDay(a: Coin, ha: History, b: Coin, hb: History, metric: "market_cap" | "volume", rand: () => number = Math.random): Question | null {
  const [ma, mb] = metric === "market_cap" ? [ha.marketCaps, hb.marketCaps] : [ha.volumes, hb.volumes];
  const shared = [...ma.keys()].filter((d) => mb.has(d));
  if (!shared.length) return null;
  const d = shared[Math.floor(rand() * shared.length)];
  return build(a, b, metric, new Date(d).toISOString().slice(0, 10), ma.get(d) as number, mb.get(d) as number, [
    sourceOf(chartPath(a.id), chartParams),
    sourceOf(chartPath(b.id), chartParams),
  ]);
}

/** Two different coins from the list. */
export function pair(coins: Coin[], rand: () => number = Math.random): [Coin, Coin] {
  if (coins.length < 2) throw new Error("Need at least two coins.");
  const i = Math.floor(rand() * coins.length);
  let j = Math.floor(rand() * (coins.length - 1));
  if (j >= i) j++;
  return [coins[i], coins[j]];
}
