// Prints sample questions from the bank with their answers, to check what
// the game will ask before any chat wiring. Needs no key.
// Run: node src/cli.ts [count]
import { Bank } from "./bank.ts";
import { ask, reveal } from "./words.ts";

const bank = Bank.load();
const { coins, withHolders } = bank.size;
console.log(`Bank built ${bank.built}: ${coins} coins with a history, ${withHolders} with holder figures`);
for (let i = 0; i < Number(process.argv[2] ?? 6); i++) {
  const q = await bank.next();
  console.log(`\n${ask(q)}\n\n${reveal(q)}\n  ratio ${q.ratio.toFixed(2)}`);
}
