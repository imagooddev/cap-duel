// The picture a question is asked with: both coins' logos side by side, each
// under its letter and over its ticker. It shows what the question text
// already says and nothing more, so it can never give the answer away.

import sharp from "sharp";
import { GLYPHS } from "./letters.ts";
import type { Coin, Question } from "./questions.ts";

const W = 1200;
const H = 630;
const LOGO = 280;
const BG = "#0d0e0b";
const INK = "#f2efe6";
const SOFT = "#8d8f80";
const GO = "#d7f25a";
const RING = "#24271e";
/** Where each coin's logo is centred. */
const AT = { a: 300, b: 900 } as const;
const LOGO_TOP = 150;

/** Text as squares. A character the grid lacks is left out, so somebody else's ticker can never break the card. */
function letters(text: string, cx: number, y: number, cell: number, fill: string): string {
  const chars = [...text.toUpperCase()].filter((ch) => GLYPHS[ch]);
  const x0 = cx - ((chars.length * 6 - 1) * cell) / 2;
  let out = "";
  chars.forEach((ch, i) => {
    GLYPHS[ch].split(" ").forEach((row, r) => {
      for (let k = 0; k < 5; k++) if (row[k] === "#") out += `<rect x="${x0 + (i * 6 + k) * cell}" y="${y + r * cell}" width="${cell}" height="${cell}"/>`;
    });
  });
  return `<g fill="${fill}">${out}</g>`;
}
/** The largest cell, up to `max`, at which `text` fits in `width`. */
const fit = (text: string, width: number, max: number) => Math.max(3, Math.min(max, Math.floor(width / Math.max(1, [...text].length * 6 - 1))));

const CIRCLE = Buffer.from(`<svg width="${LOGO}" height="${LOGO}"><circle cx="${LOGO / 2}" cy="${LOGO / 2}" r="${LOGO / 2}"/></svg>`);

export type Fetcher = (url: string) => Promise<Uint8Array>;
const overHttp: Fetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(6_000) });
  if (!res.ok) throw new Error(`logo ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

export class Cards {
  private get: Fetcher;
  /** Logos already cut to a circle, by address of the picture. A logo does not change, and the same coins come round again. */
  private logos = new Map<string, Promise<Buffer | null>>();
  private keep: number;

  constructor(opts: { fetch?: Fetcher; keep?: number } = {}) {
    this.get = opts.fetch ?? overHttp;
    this.keep = opts.keep ?? 300;
  }

  /** A coin's logo as a circle, or null when it has none or it cannot be read: the card then shows its first letter. */
  private logo(coin: Coin): Promise<Buffer | null> {
    if (!coin.image) return Promise.resolve(null);
    let made = this.logos.get(coin.image);
    if (!made) {
      made = this.get(coin.image)
        .then((raw) => sharp(raw).resize(LOGO, LOGO, { fit: "cover" }).flatten({ background: RING }).composite([{ input: CIRCLE, blend: "dest-in" }]).png().toBuffer())
        .catch(() => null);
      if (this.logos.size >= this.keep) this.logos.delete(this.logos.keys().next().value!);
      this.logos.set(coin.image, made);
    }
    return made;
  }

  /** The card for a question, as a JPEG. */
  async draw(q: Question): Promise<Uint8Array> {
    const [a, b] = await Promise.all([this.logo(q.a), this.logo(q.b)]);
    const side = (k: "a" | "b", coin: Coin, logo: Buffer | null) => {
      const cx = AT[k];
      const cell = fit(coin.symbol, 480, 11);
      return [
        letters(k, cx, 56, 9, GO),
        `<circle cx="${cx}" cy="${LOGO_TOP + LOGO / 2}" r="${LOGO / 2 + 8}" fill="${RING}"/>`,
        logo ? "" : letters(coin.symbol.replace(/[^a-z0-9]/gi, "").slice(0, 1) || "?", cx, LOGO_TOP + LOGO / 2 - 63, 18, SOFT),
        letters(coin.symbol, cx, 478 + (77 - cell * 7) / 2, cell, INK),
      ].join("");
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" shape-rendering="crispEdges"><rect width="${W}" height="${H}" fill="${BG}"/>${side("a", q.a, a)}${side("b", q.b, b)}${letters("or", W / 2, LOGO_TOP + LOGO / 2 - 21, 6, SOFT)}</svg>`;
    const logos = [
      { k: "a" as const, input: a },
      { k: "b" as const, input: b },
    ].flatMap((l) => (l.input ? [{ input: l.input, left: AT[l.k] - LOGO / 2, top: LOGO_TOP }] : []));
    return sharp(Buffer.from(svg)).composite(logos).jpeg({ quality: 88 }).toBuffer();
  }
}
