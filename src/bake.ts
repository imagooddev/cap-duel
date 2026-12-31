// Builds the question bank (data/bank.json) from CoinGecko: the coins in
// play, each one's holder figures today, and its daily market cap history.
// About two calls a coin. Run again whenever the game should know newer
// coins and a newer holder snapshot; the running bot never calls the API.
// Run: node --env-file=.env src/bake.ts
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BANK_PATH, type BankFile, pack } from "./bank.ts";
import { ATTRIBUTION, CoinGecko, DEMO, HISTORY_DAYS } from "./coingecko.ts";
import { type Coin, loadAddresses, loadCoins, loadHistory, loadHolders, loadHome, solanaHome } from "./questions.ts";

const cg = new CoinGecko();
console.log(`Reading from the ${DEMO ? "free Demo" : "paid"} plan, history days=${HISTORY_DAYS}`);
const listed = await loadCoins(cg);
const addresses = await loadAddresses(cg);
const failed: string[] = [];
const coins: Coin[] = [];
const caps: BankFile["caps"] = {};
for (const c of listed) {
  const at = addresses.get(c.id);
  let coin: Coin = { ...c, address: at?.address, chains: at?.chains };
  try {
    // A coin on several chains is asked for the one it was issued on: elsewhere than Solana, its holders here are a wrapped copy's.
    if ((at?.chains ?? 0) > 1) coin.home = (await loadHome(cg, c.id)) ?? undefined;
    if (solanaHome(coin)) coin = { ...coin, ...((await loadHolders(cg, coin.address as string)) ?? {}) };
  } catch (e) {
    failed.push(`${c.id} holders: ${e instanceof Error ? e.message : e}`);
  }
  try {
    caps[c.id] = pack(await loadHistory(cg, c.id));
  } catch (e) {
    failed.push(`${c.id} history: ${e instanceof Error ? e.message : e}`);
  }
  coins.push(coin);
}

const bank: BankFile = { built: new Date().toISOString().slice(0, 10), coins, caps };
mkdirSync(dirname(BANK_PATH), { recursive: true });
// Written beside the old bank and swapped in, so a build that dies leaves the old one whole.
writeFileSync(`${BANK_PATH}.new`, JSON.stringify(bank));
renameSync(`${BANK_PATH}.new`, BANK_PATH);

const days = Object.values(caps).reduce((n, p) => n + p.values.filter((v) => v > 0).length, 0);
const first = Math.min(...Object.values(caps).filter((p) => p.values.length).map((p) => p.from));
console.log(`${coins.length} coins, ${coins.filter((c) => c.holders).length} with holder figures, ${Object.values(caps).filter((p) => p.values.length).length} with a history`);
console.log(`${days} coin-days of market cap, the oldest ${new Date(first * 86_400_000).toISOString().slice(0, 10)}`);
for (const f of failed) console.log(`not read: ${f}`);
console.log(`${cg.calls} API calls. ${ATTRIBUTION}. Bank written to ${BANK_PATH}`);
