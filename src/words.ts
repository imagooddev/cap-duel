// What the game says. Pure text from a question, so it can be tested and
// reads the same in a battle and in solo play.

import { ATTRIBUTION } from "./coingecko.ts";
import type { Question } from "./questions.ts";

/** Dollars at three significant figures: $1.23M, $45.6K, $812. */
export function usd(v: number): string {
  const units: Array<[number, string]> = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [size, letter] of units) if (v >= size) return `$${Number((v / size).toPrecision(3))}${letter}`;
  return `$${Number(v.toPrecision(3))}`;
}

const what = (q: Question) => (q.metric === "market_cap" ? "market cap" : "24h volume");
const whole = (v: number) => Math.round(v).toLocaleString("en-US");
/** A value as the answer shows it: dollars, a count of wallets, or a share. */
const shown = (q: Question, v: number) => (q.metric === "holders" ? whole(v) : q.metric === "top10" ? `${Number(v.toFixed(1))}%` : usd(v));
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-10-10" as "October 10, 2026". */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}
/** A hint, not the address: enough to tell a coin from a copy of it, too little to look it up with. */
export const peek = (address: string) => (address.length > 8 ? `${address.slice(0, 4)}****${address.slice(-4)}` : address);

const when = (q: Question) => (q.date ? `on ${longDate(q.date)}` : "right now");
const label = (c: { symbol: string; name: string; address?: string }) => `${c.symbol} (${c.name})${c.address ? ` ${peek(c.address)}` : ""}`;

const asked = (q: Question) =>
  q.metric === "holders"
    ? `Which ${q.date ? "had" : "has"} more holders on Solana ${when(q)}?`
    : q.metric === "top10"
      ? q.date
        ? `In which coin did the 10 biggest holders own more of the supply ${when(q)}?`
        : "In which coin do the 10 biggest holders own more of the supply?"
      : `Which ${q.date ? "had" : "has"} the higher ${what(q)} ${when(q)}?`;
const told = (q: Question) =>
  q.metric === "holders"
    ? `Holders on Solana ${when(q)}`
    : q.metric === "top10"
      ? q.date
        ? `Share of the supply the 10 biggest holders owned on Solana, ${longDate(q.date)}`
        : "Share of the supply the 10 biggest holders own, on Solana"
      : `${what(q)[0].toUpperCase()}${what(q).slice(1)} ${when(q)}`;

export const ask = (q: Question) => `${asked(q)}\n\nA: ${label(q.a)}\nB: ${label(q.b)}`;

/** One side of the answer: the coin and its figure, with a tick on the one that was right. */
const side = (q: Question, k: "a" | "b") => `${k.toUpperCase()}: ${q[k].symbol} (${q[k].name}) · ${shown(q, q.values[k])}${q.answer === k ? " ✅" : ""}`;

/** The answer, in blocks with a line between them: what was measured, the two figures, the answer, the credit. */
export function reveal(q: Question): string {
  return [told(q), "", side(q, "a"), side(q, "b"), "", `Answer: ${q[q.answer].symbol}`, "", ATTRIBUTION].join("\n");
}

export const HELP = [
  "Higher or lower, with Solana coins.",
  "",
  "/battle starts a battle in this chat. Answer the first question to get in. After that everyone still in gets the same question; a wrong answer or no answer puts you out, and the last one in wins.",
  "/solo plays alone: how many can you get in a row? Every question is on the clock.",
  "/stop ends the battle you started.",
  "",
  "Questions are about market cap, holders on Solana, and how much the 10 biggest holders own.",
  "Every figure was read from the CoinGecko API and is asked with its date; the holder figures are Solana on-chain data.",
].join("\n");
