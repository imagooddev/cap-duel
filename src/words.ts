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

export const ask = (q: Question) => `Which ${q.date ? "had" : "has"} the higher ${what(q)} ${when(q)}?\n\nA: ${label(q.a)}\nB: ${label(q.b)}`;

export function reveal(q: Question): string {
  const win = q[q.answer];
  return [
    `${what(q)[0].toUpperCase()}${what(q).slice(1)} ${when(q)}:`,
    `A: ${label(q.a)} ${usd(q.values.a)}`,
    `B: ${label(q.b)} ${usd(q.values.b)}`,
    `Answer: ${win.symbol}`,
    ATTRIBUTION,
  ].join("\n");
}

export const HELP = [
  "Higher or lower, with Solana coins.",
  "",
  "/battle starts a battle in this chat. Answer the first question to get in. After that everyone still in gets the same question; a wrong answer or no answer puts you out, and the last one in wins.",
  "/solo plays alone: how many can you get in a row? Every question is on the clock.",
  "/stop ends the battle you started.",
  "",
  "Every question and answer is read from the CoinGecko API.",
].join("\n");
