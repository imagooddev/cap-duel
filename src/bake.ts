// Builds the question bank (data/bank.json) from CoinGecko: the coins in
// play, each one's holder figures today and, on a paid plan, on past days,
// and its daily market cap history. A coin is in play when it is worth $1M
// today, or is still listed and was worth $10M for a week or more. One call
// for every listed coin and two or three more for each one kept. Run again whenever the game should know newer
// coins and a newer holder snapshot; the running bot never calls the API.
// Run: node --env-file=.env src/bake.ts
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BANK_PATH, type BankFile, pack } from "./bank.ts";
import { ATTRIBUTION, CoinGecko, DEMO, HISTORY_DAYS } from "./coingecko.ts";
import { type Coin, FLOOR, KNOWN_DAYS, KNOWN_PEAK, MIN_MARKET_CAP, loadAddresses, loadCoins, loadHistory, loadHolders, loadHoldersHistory, loadHome, solanaHome } from "./questions.ts";

const cg = new CoinGecko(DEMO ? {} : { perMinute: 400 });
console.log(`Reading from the ${DEMO ? "free Demo" : "paid"} plan, history days=${HISTORY_DAYS}`);
const listed = await loadCoins(cg, FLOOR);
const addresses = await loadAddresses(cg);
const failed: string[] = [];
const coins: Coin[] = [];
const caps: BankFile["caps"] = {};
const holders: NonNullable<BankFile["holders"]> = {};
let noHolderDays = 0;
for (const c of listed) {
  // History first: it says whether a coin that is small today was ever one players knew.
  let history: Awaited<ReturnType<typeof loadHistory>>;
  try {
    history = await loadHistory(cg, c.id);
  } catch (e) {
    failed.push(`${c.id} history: ${e instanceof Error ? e.message : e}`);
    continue;
  }
  if (c.marketCap < MIN_MARKET_CAP && [...history.marketCaps.values()].filter((v) => v >= KNOWN_PEAK).length < KNOWN_DAYS) continue;
  caps[c.id] = pack(history.marketCaps);
  const at = addresses.get(c.id);
  let coin: Coin = { ...c, address: at?.address, chains: at?.chains };
  try {
    // A coin on several chains is asked for the one it was issued on: elsewhere than Solana, its holders here are a wrapped copy's.
    if ((at?.chains ?? 0) > 1) coin.home = (await loadHome(cg, c.id)) ?? undefined;
    if (solanaHome(coin)) coin = { ...coin, ...((await loadHolders(cg, coin.address as string)) ?? {}) };
  } catch (e) {
    failed.push(`${c.id} holders: ${e instanceof Error ? e.message : e}`);
  }
  if (coin.holders) {
    try {
      const days = pack(await loadHoldersHistory(cg, coin.address as string));
      if (days.values.length) holders[c.id] = days;
    } catch {
      // The free plan does not have this endpoint: the coin keeps its build-day figure alone.
      noHolderDays++;
    }
  }
  coins.push(coin);
}

const bank: BankFile = { built: new Date().toISOString().slice(0, 10), coins, caps, holders };
mkdirSync(dirname(BANK_PATH), { recursive: true });
// Written beside the old bank and swapped in, so a build that dies leaves the old one whole.
writeFileSync(`${BANK_PATH}.new`, JSON.stringify(bank));
renameSync(`${BANK_PATH}.new`, BANK_PATH);

const days = Object.values(caps).reduce((n, p) => n + p.values.filter((v) => v > 0).length, 0);
const first = Math.min(...Object.values(caps).filter((p) => p.values.length).map((p) => p.from));
console.log(`${coins.length} coins, ${coins.filter((c) => c.holders).length} with holder figures, ${Object.values(caps).filter((p) => p.values.length).length} with a history`);
const held = Object.values(holders).reduce((n, p) => n + p.values.filter((v) => v > 0).length, 0);
console.log(`${listed.length} coins read, ${coins.filter((c) => c.marketCap < MIN_MARKET_CAP).length} of those kept are under $1M today and were worth $10M for a week or more`);
console.log(`${Object.keys(holders).length} coins with holders on past days, ${held} coin-days of them${noHolderDays ? `; ${noHolderDays} not read` : ""}`);
console.log(`${days} coin-days of market cap, the oldest ${new Date(first * 86_400_000).toISOString().slice(0, 10)}`);
for (const f of failed) console.log(`not read: ${f}`);
console.log(`${cg.calls} API calls. ${ATTRIBUTION}. Bank written to ${BANK_PATH}`);
