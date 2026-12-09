// The Telegram Bot API over fetch, by long polling. No dependencies. The rest
// of the code talks to the `Chat` interface, so tests run against a fake one.
// Messages go out as plain text: coin names and tickers are other people's
// words and are never parsed as markup. A message may carry one picture, and
// its text is then the picture's caption.

import { unmarked } from "./marks.ts";

/**
 * A message as Telegram takes it: plain text, with the bold pieces and the tags as entities.
 * A name that is already an @username is left alone, since Telegram tags that by itself.
 */
function shaped(text: string, tags = true) {
  const { text: plain, spans } = unmarked(text);
  const entities = spans.flatMap((x) => {
    if (!x.user) return [{ type: "bold", offset: x.offset, length: x.length }];
    if (!tags || plain[x.offset] === "@" || !Number(x.user)) return [];
    return [{ type: "text_mention", offset: x.offset, length: x.length, user: { id: Number(x.user) } }];
  });
  return { text: plain, entities: entities.length ? entities : undefined };
}

export type Button = { text: string; data: string };

export type Message = {
  kind: "message";
  chatId: number;
  userId: number;
  name: string;
  text: string;
  /** True in a group or supergroup, false in a private chat. */
  group: boolean;
};

export type Press = {
  kind: "press";
  chatId: number;
  userId: number;
  name: string;
  data: string;
  messageId: number;
  pressId: string;
};

export type Incoming = Message | Press;

export interface Chat {
  /** Sends a message and returns its id. With a picture, the text goes under it. */
  send(chatId: number, text: string, buttons?: Button[][], picture?: Uint8Array): Promise<number>;
  /** Replaces a message's text; buttons left out are removed. */
  edit(chatId: number, messageId: number, text: string, buttons?: Button[][]): Promise<void>;
  /** Answers a button press, with a short note only the presser sees. */
  /** Answers a button press. `echo` marks a note that only repeats what the message is about to say. */
  ack(pressId: string, note?: string, echo?: boolean): Promise<void>;
}

/** Telegram's limit for one message. */
export const MAX_TEXT = 4096;
/** Telegram's limit for the text under a picture. */
export const MAX_CAPTION = 1024;

/** Splits long text at line ends so each part fits one message. */
export function parts(text: string, max = MAX_TEXT): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = rest.lastIndexOf("\n", max);
    const at = cut > max / 2 ? cut : max;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n/, "");
  }
  if (rest.length) out.push(rest);
  return out;
}

/** "/battle@some_bot 5" becomes { command: "battle", rest: "5" }; null for ordinary text. */
export function command(text: string): { command: string; rest: string } | null {
  const m = /^\/([a-z0-9_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return m ? { command: m[1].toLowerCase(), rest: (m[2] ?? "").trim() } : null;
}

const keyboard = (buttons?: Button[][]) =>
  buttons?.length ? { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } : undefined;

const displayName = (u: Record<string, any> | undefined) =>
  u?.username ? `@${u.username}` : [u?.first_name, u?.last_name].filter(Boolean).join(" ") || "someone";

export class Telegram implements Chat {
  private base: string;
  private fetcher: typeof fetch;
  private offset = 0;
  private stopped = false;
  /** Messages sent as pictures, newest last: their text is a caption, and Telegram edits a caption by another method. */
  private pictures = new Set<string>();

  constructor(opts: { token?: string; fetch?: typeof fetch } = {}) {
    const token = opts.token ?? process.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set.");
    this.base = `https://api.telegram.org/bot${token}`;
    this.fetcher = opts.fetch ?? fetch;
  }

  /** One Bot API call. A flood wait is honoured once; any other failure throws without the token in it. */
  private async call<T>(method: string, body: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetcher(`${this.base}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (e) {
        throw new Error(`Telegram ${method} failed: ${e instanceof Error ? e.name : "network error"}`);
      }
      const json = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string; parameters?: { retry_after?: number } } | null;
      if (json?.ok) return json.result as T;
      const wait = json?.parameters?.retry_after;
      if (res.status === 429 && wait && attempt === 0) {
        await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
        continue;
      }
      throw new Error(`Telegram ${method} failed: ${res.status} ${json?.description ?? ""}`.trim());
    }
  }

  /** A call that carries text. Telegram refuses a tag of someone it will not let a bot name, so the text then goes without tags. */
  private async say<T>(method: string, body: Record<string, unknown>, text: string, as: "text" | "caption"): Promise<T> {
    const put = (tags: boolean) => {
      const t = shaped(text, tags);
      return as === "text" ? { ...body, text: t.text, entities: t.entities } : { ...body, caption: t.text, caption_entities: t.entities };
    };
    try {
      return await this.call<T>(method, put(true));
    } catch (e) {
      if (!(e instanceof Error && /entit|mention/i.test(e.message))) throw e;
      return this.call<T>(method, put(false));
    }
  }

  /** A call that carries a file, sent as a form. Not retried: a picture is never worth a second wait. */
  private async upload<T>(method: string, fields: Record<string, string | undefined>, name: string, file: Uint8Array): Promise<T> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.set(k, v);
    form.set(name, new Blob([file as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }), "card.jpg");
    let res: Response;
    try {
      res = await this.fetcher(`${this.base}/${method}`, { method: "POST", body: form, signal: AbortSignal.timeout(20_000) });
    } catch (e) {
      throw new Error(`Telegram ${method} failed: ${e instanceof Error ? e.name : "network error"}`);
    }
    const json = (await res.json().catch(() => null)) as { ok: boolean; result?: T; description?: string } | null;
    if (json?.ok) return json.result as T;
    throw new Error(`Telegram ${method} failed: ${res.status} ${json?.description ?? ""}`.trim());
  }

  async send(chatId: number, text: string, buttons?: Button[][], picture?: Uint8Array): Promise<number> {
    if (picture && text.length <= MAX_CAPTION) {
      try {
        const m = await this.upload<{ message_id: number }>("sendPhoto", { chat_id: String(chatId), caption: shaped(text).text, caption_entities: shaped(text).entities && JSON.stringify(shaped(text).entities), reply_markup: buttons?.length ? JSON.stringify(keyboard(buttons)) : undefined }, "photo", picture);
        if (this.pictures.size >= 500) this.pictures.delete(this.pictures.values().next().value!);
        this.pictures.add(`${chatId}:${m.message_id}`);
        return m.message_id;
      } catch {
        // The question matters more than its picture: it goes out as text.
      }
    }
    const chunks = parts(text);
    let id = 0;
    for (let i = 0; i < chunks.length; i++) {
      const last = i === chunks.length - 1;
      const m = await this.say<{ message_id: number }>("sendMessage", { chat_id: chatId, link_preview_options: { is_disabled: true }, reply_markup: last ? keyboard(buttons) : undefined }, chunks[i], "text");
      id = m.message_id;
    }
    return id;
  }

  async edit(chatId: number, messageId: number, text: string, buttons?: Button[][]): Promise<void> {
    if (this.pictures.has(`${chatId}:${messageId}`)) return this.editCaption(chatId, messageId, text, buttons);
    try {
      await this.say("editMessageText", { chat_id: chatId, message_id: messageId, link_preview_options: { is_disabled: true }, reply_markup: keyboard(buttons) }, text.slice(0, MAX_TEXT), "text");
    } catch (e) {
      // Telegram refuses an edit that changes nothing. That is not a failure.
      if (!(e instanceof Error && e.message.includes("not modified"))) throw e;
    }
  }

  /** A caption holds less than a message, so what does not fit under the picture follows as a message of its own. */
  private async editCaption(chatId: number, messageId: number, text: string, buttons?: Button[][]): Promise<void> {
    const [caption, ...rest] = parts(text, MAX_CAPTION);
    try {
      await this.say("editMessageCaption", { chat_id: chatId, message_id: messageId, reply_markup: keyboard(buttons) }, caption, "caption");
    } catch (e) {
      if (!(e instanceof Error && e.message.includes("not modified"))) throw e;
    }
    if (rest.length) await this.send(chatId, rest.join("\n"));
  }

  async ack(pressId: string, note?: string): Promise<void> {
    // A press answered too late is refused by Telegram; nothing is lost by it.
    await this.call("answerCallbackQuery", { callback_query_id: pressId, text: note && unmarked(note).text }).catch(() => {});
  }

  /** The bot's own account, to check the token before polling. */
  me(): Promise<{ id: number; username: string }> {
    return this.call("getMe", {});
  }

  /** Sets the commands Telegram shows in its menu. */
  async setCommands(commands: Array<{ command: string; description: string }>): Promise<void> {
    await this.call("setMyCommands", { commands });
  }

  stop() {
    this.stopped = true;
  }

  /**
   * Long-polls until stopped. Each update goes to `handle` without waiting
   * for the one before, so one slow answer never holds up another chat; a
   * handler that throws is reported and the loop goes on.
   */
  async poll(handle: (u: Incoming) => Promise<void>, onError: (e: unknown) => void = console.error): Promise<void> {
    while (!this.stopped) {
      let updates: Array<Record<string, any>>;
      try {
        updates = await this.call("getUpdates", { offset: this.offset, timeout: 50, allowed_updates: ["message", "callback_query"] }, 65_000);
      } catch (e) {
        onError(e);
        await new Promise((r) => setTimeout(r, 3_000));
        continue;
      }
      for (const u of updates) {
        this.offset = u.update_id + 1;
        const incoming = read(u);
        if (incoming) handle(incoming).catch(onError);
      }
    }
  }
}

/** Shapes one Bot API update; null for anything this code does not handle. */
export function read(u: Record<string, any>): Incoming | null {
  const m = u.message;
  if (m?.text && m.from && !m.from.is_bot) {
    return { kind: "message", chatId: m.chat.id, userId: m.from.id, name: displayName(m.from), text: m.text, group: m.chat.type !== "private" };
  }
  const c = u.callback_query;
  if (c?.data && c.message) {
    return { kind: "press", chatId: c.message.chat.id, userId: c.from.id, name: displayName(c.from), data: c.data, messageId: c.message.message_id, pressId: c.id };
  }
  return null;
}
