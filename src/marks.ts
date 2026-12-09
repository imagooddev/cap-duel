// Bold, said once and shown by each chat in its own way. The game writes plain text with a
// pair of marks around what should stand out; Telegram gets the spans as entities, so nothing
// needs escaping, and Discord gets its own stars.

const ON = "\u0002";
const OFF = "\u0003";

/** Marks a piece of a message to stand out. */
export const bold = (s: string) => `${ON}${s}${OFF}`;

export interface Span {
  offset: number;
  length: number;
}

/** The text without its marks, and where the bold pieces sit in it (UTF-16 units, as Telegram counts). A mark with no partner is dropped. */
export function unmarked(text: string): { text: string; spans: Span[] } {
  let out = "";
  const spans: Span[] = [];
  let open = -1;
  for (const ch of text) {
    if (ch === ON) open = out.length;
    else if (ch === OFF) {
      if (open >= 0 && out.length > open) spans.push({ offset: open, length: out.length - open });
      open = -1;
    } else out += ch;
  }
  return { text: out, spans };
}

/** The text with each bold piece wrapped by `wrap`, for a chat with markup of its own. */
export function marked(text: string, wrap: (s: string) => string): string {
  const { text: plain, spans } = unmarked(text);
  let out = "";
  let at = 0;
  for (const s of spans) {
    out += plain.slice(at, s.offset) + wrap(plain.slice(s.offset, s.offset + s.length));
    at = s.offset + s.length;
  }
  return out + plain.slice(at);
}
