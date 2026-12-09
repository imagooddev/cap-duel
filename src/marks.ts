// Bold and tags, said once and shown by each chat in its own way. The game writes plain text
// with marks around what should stand out and around each player it names; Telegram gets them
// as entities, so nothing needs escaping, and Discord gets its own stars and mentions.

const ON = "\u0002";
const OFF = "\u0003";
const TAG = "\u0004";
const MID = "\u0005";
const END = "\u0006";
const STRAY = /[\u0002-\u0006]/g;

/** Marks a piece of a message to stand out. */
export const bold = (s: string) => `${ON}${s}${OFF}`;
/** Names a player so the chat can tag them: the user as the chat knows them, and the name to fall back on. */
export const tag = (user: string, name: string) => `${TAG}${user}${MID}${name.replace(STRAY, "")}${END}`;

export interface Span {
  offset: number;
  length: number;
  /** Set on a tag: whose name this is. Without it the span is bold. */
  user?: string;
}

/** The text without its marks, and where the bold pieces and the tagged names sit in it (UTF-16 units, as Telegram counts). A mark with no partner is dropped. */
export function unmarked(text: string): { text: string; spans: Span[] } {
  let out = "";
  const spans: Span[] = [];
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ON) open = out.length;
    else if (ch === OFF) {
      if (open >= 0 && out.length > open) spans.push({ offset: open, length: out.length - open });
      open = -1;
    } else if (ch === TAG) {
      const mid = text.indexOf(MID, i);
      const end = text.indexOf(END, i);
      if (mid < 0 || end < mid) continue;
      const name = text.slice(mid + 1, end);
      if (name) spans.push({ offset: out.length, length: name.length, user: text.slice(i + 1, mid) });
      out += name;
      i = end;
    } else if (ch !== MID && ch !== END) out += ch;
  }
  return { text: out, spans };
}

/** The text with each bold piece and each tagged name rewritten, for a chat with markup of its own. */
export function marked(text: string, strong: (s: string) => string, named: (name: string, user: string) => string = (n) => n): string {
  return text
    .replace(/\u0004([^\u0004-\u0006]*)\u0005([^\u0004-\u0006]*)\u0006/g, (_, user: string, name: string) => named(name, user))
    .replace(/\u0002([^\u0002\u0003]+)\u0003/g, (_, s: string) => strong(s))
    .replace(STRAY, "");
}
