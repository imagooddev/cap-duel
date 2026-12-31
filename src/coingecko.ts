// The one door to the CoinGecko API: paced, retried, counted.
// Every figure the product shows comes through here, so a caller can always
// say which endpoint a number came from (sourceOf).

// Two plans, told apart by which key is set. The free Demo key has its own
// address and header, 30 calls a minute, 10,000 a month, and a year of history.
// An empty value counts as not set, so one run can be pointed at the paid key: COINGECKO_DEMO_API_KEY= node ...
const DEMO_KEY = process.env.COINGECKO_DEMO_API_KEY || undefined;
export const DEMO = Boolean(DEMO_KEY);
const BASE = DEMO ? "https://api.coingecko.com/api/v3" : "https://pro-api.coingecko.com/api/v3";
const KEY_HEADER = DEMO ? "x-cg-demo-api-key" : "x-cg-pro-api-key";
/** How far back daily history is asked for: all of it on a paid plan, the year the Demo plan allows. */
export const HISTORY_DAYS: string = DEMO ? "365" : "max";

export const ATTRIBUTION = "Powered by CoinGecko API";
export const ATTRIBUTION_URL = "https://www.coingecko.com/en/api/";

export type Params = Record<string, string | number | boolean | undefined>;

export class CoinGeckoError extends Error {
  status: number;
  path: string;
  constructor(status: number, path: string, detail: string) {
    super(`CoinGecko ${status} on ${path}: ${detail}`);
    this.status = status;
    this.path = path;
  }
}

function query(params: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** The endpoint a figure was read from, with no key in it. Safe to show. */
export function sourceOf(path: string, params: Params = {}): string {
  return `${BASE}${path}${query(params)}`;
}

export class CoinGecko {
  calls = 0;
  #key: string;
  #gapMs: number;
  #next = 0;
  #fetch: typeof fetch;

  constructor(opts: { key?: string; perMinute?: number; fetch?: typeof fetch } = {}) {
    const key = opts.key ?? DEMO_KEY ?? process.env.COINGECKO_API_KEY;
    if (!key) throw new Error("No CoinGecko key is set. Copy .env.example to .env and add COINGECKO_DEMO_API_KEY or COINGECKO_API_KEY.");
    this.#key = key;
    this.#gapMs = 60_000 / (opts.perMinute ?? (DEMO ? 25 : 300));
    this.#fetch = opts.fetch ?? fetch;
  }

  /** Requests start no closer together than the plan's rate allows. */
  async #turn(): Promise<void> {
    const now = Date.now();
    const at = Math.max(now, this.#next);
    this.#next = at + this.#gapMs;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  }

  async get<T = unknown>(path: string, params: Params = {}): Promise<T> {
    const url = sourceOf(path, params);
    let last = "no attempt";
    let status = 0;
    for (let attempt = 1; attempt <= 4; attempt++) {
      await this.#turn();
      this.calls++;
      try {
        const res = await this.#fetch(url, {
          headers: { [KEY_HEADER]: this.#key, accept: "application/json" },
          signal: AbortSignal.timeout(30_000),
        });
        if (res.ok) return (await res.json()) as T;
        status = res.status;
        last = (await res.text()).slice(0, 200);
        // A bad request or a missing record will not get better on a retry.
        if (status !== 429 && status < 500) break;
        await new Promise((r) => setTimeout(r, status === 429 ? 20_000 : 1_500 * attempt));
      } catch (e) {
        status = 0;
        last = e instanceof Error ? e.message : String(e);
        await new Promise((r) => setTimeout(r, 1_500 * attempt));
      }
    }
    throw new CoinGeckoError(status, path, last);
  }
}
