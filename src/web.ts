// The game's one web page, and two short links that send people to the bot on
// each app. It runs beside the bot in the same process and reads nothing from
// it: a page, five files and two redirects.
// To look at the page alone, with no bot: node src/web.ts

import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { ATTRIBUTION, ATTRIBUTION_URL } from "./coingecko.ts";
import { GLYPHS } from "./letters.ts";

/** Where each short link sends people. One line to change if a bot is ever made again. */
export const LINKS = {
  "/discord": "https://discord.com/oauth2/authorize?client_id=1580077050448842936&scope=bot+applications.commands&permissions=52224",
  "/telegram": "https://t.me/capduel_bot?startgroup=true",
} as const;

const FILES: Record<string, string> = {
  "/demo.mp4": "video/mp4",
  "/poster.jpg": "image/jpeg",
  "/og.jpg": "image/jpeg",
  "/logo.png": "image/png",
};
const DIR = new URL("../web/", import.meta.url);

/** The name in the same squares as the question cards, so the page needs no font file. */
function blocks(text: string): string {
  let out = "";
  let x = 0;
  for (const ch of text.toUpperCase()) {
    // A space is half a letter wide, so two words read as one name.
    if (ch === " ") { x += 3; continue; }
    (GLYPHS[ch] ?? "").split(" ").forEach((row, r) => {
      for (let k = 0; k < 5; k++) if (row[k] === "#") out += `<rect x="${x + k}" y="${r}" width="1" height="1"/>`;
    });
    x += 6;
  }
  return `<svg viewBox="0 0 ${x - 1} 7" shape-rendering="crispEdges" fill="currentColor" role="img" aria-label="${text}">${out}</svg>`;
}

const MARK = `<svg viewBox="100 120 312 272" aria-hidden="true"><path fill="#d7f25a" stroke="#d7f25a" stroke-width="18" stroke-linejoin="round" d="M200 140 L284 284 H116 Z"/><path fill="#f2efe6" stroke="#f2efe6" stroke-width="18" stroke-linejoin="round" d="M322 372 L250 248 H394 Z"/></svg>`;

const DESCRIPTION = "Higher or lower with Solana meme coins, played in a Discord server or a Telegram group. Last one in wins.";

/** The page. `origin` is where it is being served, for the share picture's address. */
export function page(origin: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cap Duel: higher or lower with Solana meme coins</title>
<meta name="description" content="${DESCRIPTION}" />
<meta property="og:title" content="Cap Duel" />
<meta property="og:description" content="${DESCRIPTION}" />
<meta property="og:image" content="${origin}/og.jpg" />
<meta property="og:type" content="website" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/logo.png" />
<style>
  :root { --bg: #0d0e0b; --panel: #15170f; --ink: #f2efe6; --soft: #9c9e8f; --go: #d7f25a; --line: #24271e; }
  * { margin: 0; box-sizing: border-box; }
  body { background: var(--bg); color: var(--ink); font: 18px/1.55 ui-sans-serif, system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; -webkit-font-smoothing: antialiased; }
  main { max-width: 920px; margin: 0 auto; padding: 56px 24px 72px; }
  .mark { width: 76px; display: block; }
  h1 { margin-top: 26px; }
  h1 svg { display: block; width: min(100%, 560px); height: auto; }
  .lead { font-size: clamp(21px, 2.6vw, 27px); line-height: 1.32; max-width: 30em; margin-top: 26px; text-wrap: balance; }
  .go { display: flex; flex-wrap: wrap; gap: 14px; margin-top: 32px; }
  .go a { display: inline-block; padding: 15px 26px; border-radius: 12px; font-weight: 650; font-size: 18px; text-decoration: none; transition: transform 0.15s ease, background 0.15s ease; }
  .go a:active { transform: scale(0.97); }
  .go .first { background: var(--go); color: #10120b; }
  .go .first:hover { background: #e4fa78; }
  .go .second { background: var(--line); color: var(--ink); }
  .go .second:hover { background: #30342a; }
  a:focus-visible { outline: 3px solid var(--go); outline-offset: 3px; }
  video { display: block; width: 100%; aspect-ratio: 16 / 9; margin-top: 48px; border-radius: 16px; background: var(--panel); }
  h2 { font-size: 26px; line-height: 1.2; font-weight: 700; margin-top: 64px; text-wrap: balance; }
  ol { margin-top: 18px; padding-left: 0; list-style: none; counter-reset: step; max-width: 38em; }
  ol li { counter-increment: step; position: relative; padding: 9px 0 9px 2.2em; text-wrap: pretty; }
  ol li::before { content: counter(step); position: absolute; left: 0; color: var(--go); font-weight: 700; font-variant-numeric: tabular-nums; }
  p { max-width: 38em; margin-top: 14px; text-wrap: pretty; }
  p a, footer a { color: var(--ink); text-decoration-color: var(--soft); text-underline-offset: 3px; }
  p a:hover, footer a:hover { text-decoration-color: var(--go); }
  code { font: 0.92em ui-monospace, Menlo, monospace; background: var(--line); padding: 2px 7px; border-radius: 6px; white-space: nowrap; }
  footer { margin-top: 72px; color: var(--soft); font-size: 16px; }
  @media (prefers-reduced-motion: reduce) { .go a { transition: none; } }
</style>
<main>
  <div class="mark">${MARK}</div>
  <h1>${blocks("Cap Duel")}</h1>
  <p class="lead">Higher or lower with Solana meme coins. Everyone in the chat gets the same two coins, a wrong answer puts you out, and the last one in wins.</p>
  <div class="go">
    <a class="first" href="/discord">Add to Discord</a>
    <a class="second" href="/telegram">Add to Telegram</a>
  </div>

  <video controls preload="none" poster="/poster.jpg" src="/demo.mp4"></video>

  <h2>How a battle goes</h2>
  <ol>
    <li>Someone types <code>/battle</code>. The first question stays open for 20 seconds, and answering it is how you get in.</li>
    <li>Each round, everyone still in gets the same question and 10 seconds to pick A or B. Your pick stays private until the round closes.</li>
    <li>A wrong answer or no answer puts you out. If nobody gets it, nobody goes out and the round is played again.</li>
    <li>The last one in wins. <code>/solo</code> plays alone for a streak.</li>
  </ol>

  <h2>Where the numbers come from</h2>
  <p>Every question is two coins, one figure and one moment: market cap on a past day, holders on Solana, or how much of the supply the 10 biggest wallets own. Both figures were read from the CoinGecko API, every question says which day they are from, and both are shown after every round.</p>
  <p>A question whose two figures are within 15% of each other is never asked, so nothing comes down to a coin flip.</p>

  <footer><a href="${ATTRIBUTION_URL}">${ATTRIBUTION}</a></footer>
</main>
</html>
`;
}

export type Answer = { status: number; headers: Record<string, string>; body?: string; file?: string };

/** What a request gets, without touching the network or the disk. */
export function answer(method: string, path: string, origin: string): Answer {
  if (method !== "GET" && method !== "HEAD") return { status: 405, headers: { allow: "GET, HEAD" }, body: "Method not allowed" };
  const at = path.split("?")[0].replace(/\/+$/, "") || "/";
  if (at in LINKS) return { status: 302, headers: { location: LINKS[at as keyof typeof LINKS], "cache-control": "no-store" } };
  if (at === "/")
    return {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300",
        "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
      body: page(origin),
    };
  if (at in FILES) return { status: 200, headers: { "content-type": FILES[at], "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" }, file: at.slice(1) };
  return { status: 404, headers: { "content-type": "text/plain; charset=utf-8" }, body: "Not found" };
}

/** Sends a file, whole or the part a player asked for: a phone will not play a video it cannot seek in. */
function send(req: IncomingMessage, res: ServerResponse, a: Answer) {
  const url = new URL(a.file!, DIR);
  let size: number;
  try {
    size = statSync(url).size;
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
    return;
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  let start = 0;
  let end = size - 1;
  let status = a.status;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { "content-range": `bytes */${size}` }).end();
      return;
    }
    status = 206;
  }
  const headers: Record<string, string> = { ...a.headers, "accept-ranges": "bytes", "content-length": String(end - start + 1) };
  if (status === 206) headers["content-range"] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);
  if (req.method === "HEAD") return void res.end();
  createReadStream(url, { start, end }).on("error", () => res.destroy()).pipe(res);
}

/** Starts the page. A port already in use, or anything else going wrong here, is reported and never reaches the bot. */
export function serve(port = Number(process.env.PORT ?? 8080)): Server {
  const server = createServer((req, res) => {
    try {
      const host = String(req.headers.host ?? "").replace(/[^a-z0-9.:-]/gi, "");
      const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
      const a = answer(req.method ?? "GET", req.url ?? "/", `${local ? "http" : "https"}://${host || "capduel.fly.dev"}`);
      if (a.file) return send(req, res, a);
      const body = a.body ?? "";
      res.writeHead(a.status, { ...a.headers, "content-length": String(Buffer.byteLength(body)) });
      res.end(req.method === "HEAD" ? undefined : body);
    } catch {
      res.writeHead(500).end();
    }
  });
  server.on("error", (e) => console.error(`web: ${e.message}`));
  server.listen(port, "0.0.0.0");
  return server;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!) && process.argv[1].endsWith("web.ts")) {
  readFileSync(new URL("logo.png", DIR)); // fails loudly if the files are not beside the code
  serve();
  console.log(`http://localhost:${process.env.PORT ?? 8080}`);
}
