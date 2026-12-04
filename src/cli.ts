// Prints sample questions with their answers and sources, to check the
// generator against live data before any chat wiring.
// Run: node --env-file=.env src/cli.ts [count]
import { ATTRIBUTION, CoinGecko } from "./coingecko.ts";
import { type History, type Question, loadCoins, loadHistory, pair, questionNow, questionOnDay } from "./questions.ts";

const count = Number(process.argv[2] ?? 6);
const cg = new CoinGecko();
const coins = await loadCoins(cg);
console.log(`${coins.length} coins in play`);
const histories = new Map<string, History>();
const history = async (id: string) => {
  if (!histories.has(id)) histories.set(id, await loadHistory(cg, id));
  return histories.get(id) as History;
};
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;
const show = (q: Question) => {
  const what = q.metric === "market_cap" ? "market cap" : "24h volume";
  console.log(`\nWhich had the higher ${what} ${q.date ? `on ${q.date}` : "right now"}: ${q.a.symbol} or ${q.b.symbol}?`);
  console.log(`  ${q.a.symbol} ${usd(q.values.a)}   ${q.b.symbol} ${usd(q.values.b)}   answer ${q[q.answer].symbol}   ratio ${q.ratio.toFixed(2)}`);
  for (const s of q.sources) console.log(`  source ${s}`);
};

let made = 0;
for (let tries = 0; made < count && tries < count * 10; tries++) {
  const [a, b] = pair(coins);
  const metric = tries % 2 ? "volume" : "market_cap";
  const q = made % 2 ? questionOnDay(a, await history(a.id), b, await history(b.id), metric) : questionNow(a, b, metric);
  if (!q) continue;
  show(q);
  made++;
}
console.log(`\n${cg.calls} API calls. ${ATTRIBUTION}.`);
