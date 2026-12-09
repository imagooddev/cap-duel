// Discord, as a second `Chat`: slash commands and buttons arrive over the
// gateway socket, and everything the game says goes out over the REST API.
// No dependencies. Messages go out as plain text with mentions switched off:
// coin names and tickers are other people's words.
//
// The game counts chats, messages and players in numbers, and Discord's ids
// are too long for one, so each id gets a small number of its own here.

import { marked } from "./marks.ts";
import { type Button, type Chat, type Incoming, parts } from "./telegram.ts";

const API = "https://discord.com/api/v10";
/** Discord's limit for one message. */
export const MAX_CONTENT = 2000;
/** Shown only to the one who pressed or typed. */
const PRIVATE = 64;

/** The part of a WebSocket this code uses, so tests can stand one in. */
export type Socket = {
  send(data: string): void;
  close(code?: number): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number }) => void) | null;
  onerror: ((e: unknown) => void) | null;
};

/** Ids as the game sees them: a number each, the same number for the same id. */
class Numbers {
  private byId = new Map<string, number>();
  private byNumber = new Map<number, string>();
  private next = 1;
  private keep: number;
  constructor(keep = Infinity) {
    this.keep = keep;
  }
  of(id: string): number {
    let n = this.byId.get(id);
    if (n === undefined) {
      n = this.next++;
      this.byId.set(id, n);
      this.byNumber.set(n, id);
      if (this.byId.size > this.keep) {
        const [oldId, oldN] = this.byId.entries().next().value!;
        this.byId.delete(oldId);
        this.byNumber.delete(oldN);
      }
    }
    return n;
  }
  id(n: number): string | undefined {
    return this.byNumber.get(n);
  }
}

const rows = (buttons?: Button[][]) =>
  (buttons ?? []).map((row) => ({ type: 1, components: row.map((b) => ({ type: 2, style: 2, label: b.text.slice(0, 80), custom_id: b.data })) }));

/** Codes Discord closes with when trying again cannot help: a bad token, or settings the bot was not given. */
const FATAL = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

/**
 * Text as Discord shows it letter for letter. Discord reads its own markup in every message, so the
 * four stars in an address hint came out as bold, and a coin called _X_ would lean.
 */
const escaped = (text: string) => text.replace(/[\\*_~`|]/g, "\\$&").replace(/^(\s*)([>#-])/gm, "$1\\$2");
/** `mention` turns a tagged player into Discord's own mention, or leaves the name when it has none to give. */
export const literal = (text: string, mention?: (user: string) => string | undefined) =>
  marked(
    escaped(text),
    (s) => `**${s}**`,
    (name, user) => mention?.(user) ?? name,
  );

/** Who a message may notify: the players it names, at most 100, and never a role or everyone. */
const only = (content: string) => ({ parse: [], users: [...new Set([...content.matchAll(/<@(\d+)>/g)].map((m) => m[1]))].slice(0, 100) });

export class Discord implements Chat {
  private token: string;
  private fetcher: typeof fetch;
  private open: (url: string) => Socket;
  private wait: (ms: number) => Promise<void>;
  private channels = new Numbers();
  private users = new Numbers();
  private messages = new Numbers(5000);
  private stopped = false;
  private socket: Socket | null = null;
  private seq: number | null = null;
  private session: { id: string; url: string } | null = null;

  constructor(opts: { token?: string; fetch?: typeof fetch; socket?: (url: string) => Socket; wait?: (ms: number) => Promise<void> } = {}) {
    const token = opts.token ?? process.env.DISCORD_BOT_TOKEN;
    if (!token) throw new Error("DISCORD_BOT_TOKEN is not set.");
    this.token = token;
    this.fetcher = opts.fetch ?? fetch;
    this.open = opts.socket ?? ((url) => new WebSocket(url) as unknown as Socket);
    this.wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** One REST call. A rate limit is waited out once; any other failure throws without the token in it. */
  private async call<T>(method: string, path: string, body?: Record<string, unknown>, picture?: Uint8Array): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { authorization: `Bot ${this.token}` };
      let payload: BodyInit | undefined;
      if (picture) {
        const form = new FormData();
        form.set("payload_json", JSON.stringify({ ...body, attachments: [{ id: 0, filename: "card.jpg" }] }));
        form.set("files[0]", new Blob([picture as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }), "card.jpg");
        payload = form;
      } else if (body) {
        headers["content-type"] = "application/json";
        payload = JSON.stringify(body);
      }
      let res: Response;
      try {
        res = await this.fetcher(`${API}${path}`, { method, headers, body: payload, signal: AbortSignal.timeout(20_000) });
      } catch (e) {
        throw new Error(`Discord ${method} ${path.split("/")[1]} failed: ${e instanceof Error ? e.name : "network error"}`);
      }
      if (res.status === 204) return undefined as T;
      const json = (await res.json().catch(() => null)) as (T & { retry_after?: number; message?: string }) | null;
      if (res.ok) return json as T;
      if (res.status === 429 && json?.retry_after && attempt === 0) {
        await this.wait((json.retry_after + 0.5) * 1000);
        continue;
      }
      throw new Error(`Discord ${method} ${path.split("/")[1]} failed: ${res.status} ${json?.message ?? ""}`.trim());
    }
  }

  /** A tagged player as Discord mentions them. */
  private mention = (user: string) => {
    const id = this.users.id(Number(user));
    return id ? `<@${id}>` : undefined;
  };
  private literal = (text: string) => literal(text, this.mention);

  send(chatId: number, text: string, buttons?: Button[][], picture?: Uint8Array): Promise<number> {
    return this.post(chatId, this.literal(text), buttons, picture);
  }

  /** Sends text that is already literal. */
  private async post(chatId: number, text: string, buttons?: Button[][], picture?: Uint8Array): Promise<number> {
    const channel = this.channels.id(chatId);
    if (!channel) throw new Error("Discord send: a chat nothing has come from.");
    const chunks = parts(text, MAX_CONTENT);
    let id = 0;
    for (let i = 0; i < chunks.length; i++) {
      const last = i === chunks.length - 1;
      const body = { content: chunks[i], allowed_mentions: only(chunks[i]), components: last ? rows(buttons) : [] };
      let m: { id: string };
      try {
        m = await this.call("POST", `/channels/${channel}/messages`, body, last ? picture : undefined);
      } catch (e) {
        if (!(last && picture)) throw e;
        // The question matters more than its picture: it goes out as text.
        m = await this.call("POST", `/channels/${channel}/messages`, body);
      }
      id = this.messages.of(m.id);
    }
    return id;
  }

  /** Replaces a message's text and buttons. Its picture stays. What does not fit follows as a message of its own. */
  async edit(chatId: number, messageId: number, text: string, buttons?: Button[][]): Promise<void> {
    const channel = this.channels.id(chatId);
    const message = this.messages.id(messageId);
    if (!channel || !message) throw new Error("Discord edit: a message this bot did not send.");
    const [content, ...rest] = parts(this.literal(text), MAX_CONTENT);
    await this.call("PATCH", `/channels/${channel}/messages/${message}`, { content, allowed_mentions: only(content), components: rows(buttons) });
    if (rest.length) await this.post(chatId, rest.join("\n"));
  }

  /** Answers a press inside Discord's three seconds: with a note only the presser sees, or with nothing. */
  async ack(pressId: string, note?: string, echo?: boolean): Promise<void> {
    // A private note here is a message of its own, so one that repeats the answer is left out.
    if (echo) note = undefined;
    const [id, token] = pressId.split("/");
    const body = note ? { type: 4, data: { content: literal(note), flags: PRIVATE, allowed_mentions: { parse: [] } } } : { type: 6 };
    // A press answered too late is refused by Discord; nothing is lost by it.
    await this.call("POST", `/interactions/${id}/${token}/callback`, body).catch(() => {});
  }

  /** Sets the slash commands, for every server the bot is in. */
  async setCommands(commands: Array<{ command: string; description: string }>): Promise<string> {
    const app = await this.call<{ id: string; name: string }>("GET", "/oauth2/applications/@me");
    await this.fetchPut(`/applications/${app.id}/commands`, commands.map((c) => ({ type: 1, name: c.command, description: c.description })));
    return app.name;
  }
  /** A PUT whose body is a list, which `call` does not carry. */
  private async fetchPut(path: string, body: unknown[]): Promise<void> {
    const res = await this.fetcher(`${API}${path}`, { method: "PUT", headers: { authorization: `Bot ${this.token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`Discord PUT commands failed: ${res.status}`);
  }

  stop() {
    this.stopped = true;
    this.socket?.close(1000);
  }

  /** Shapes one interaction; null for anything this code does not handle. */
  read(d: Record<string, any>): Incoming | null {
    const user = d.member?.user ?? d.user;
    if (!user?.id || !d.channel_id || user.bot) return null;
    const name = d.member?.nick ?? user.global_name ?? user.username ?? "someone";
    const base = { chatId: this.channels.of(d.channel_id), userId: this.users.of(user.id), name };
    if (d.type === 2 && d.data?.name) return { kind: "message", ...base, text: `/${d.data.name}`, group: Boolean(d.guild_id) };
    if (d.type === 3 && d.data?.custom_id && d.message?.id) {
      return { kind: "press", ...base, data: d.data.custom_id, messageId: this.messages.of(d.message.id), pressId: `${d.id}/${d.token}` };
    }
    return null;
  }

  /**
   * Stays connected until stopped. Each interaction goes to `handle` without
   * waiting for the one before; a handler that throws is reported and the
   * connection goes on. A dropped connection is picked up where it left off.
   */
  async run(handle: (u: Incoming) => Promise<void>, onError: (e: unknown) => void = console.error): Promise<void> {
    let failures = 0;
    while (!this.stopped) {
      try {
        const code = await this.connect(handle, onError);
        if (FATAL.has(code)) throw new Error(`Discord closed the connection for good (${code}). Check the bot token.`);
        failures = 0;
      } catch (e) {
        onError(e);
        if (e instanceof Error && e.message.includes("for good")) return;
        failures++;
      }
      if (!this.stopped) await this.wait(Math.min(60_000, 2_000 * 2 ** Math.min(failures, 5)));
    }
  }

  /** One connection, from opening to its close code. */
  private async connect(handle: (u: Incoming) => Promise<void>, onError: (e: unknown) => void): Promise<number> {
    const url = this.session?.url ?? (await this.call<{ url: string }>("GET", "/gateway/bot")).url;
    const ws = this.open(`${url}/?v=10&encoding=json`);
    this.socket = ws;
    let beat: ReturnType<typeof setInterval> | undefined;
    let heard = true;
    const say = (op: number, d: unknown) => ws.send(JSON.stringify({ op, d }));
    return new Promise<number>((done) => {
      const end = (code: number) => {
        clearInterval(beat);
        if (this.socket === ws) this.socket = null;
        done(code);
      };
      ws.onclose = (e) => end(e.code);
      ws.onerror = () => ws.close(4000);
      ws.onmessage = (e) => {
        let m: { op: number; d: any; s: number | null; t: string | null };
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (m.s !== null && m.s !== undefined) this.seq = m.s;
        if (m.op === 10) {
          // Hello: keep the connection alive, then say who this is or pick up the last session.
          beat = setInterval(() => {
            // A heartbeat Discord did not answer means a dead line.
            if (!heard) return ws.close(4000);
            heard = false;
            say(1, this.seq);
          }, m.d.heartbeat_interval);
          if (this.session) say(6, { token: this.token, session_id: this.session.id, seq: this.seq });
          else say(2, { token: this.token, intents: 0, properties: { os: "linux", browser: "capduel", device: "capduel" } });
        } else if (m.op === 11) heard = true;
        else if (m.op === 1) say(1, this.seq);
        else if (m.op === 7) ws.close(4000);
        else if (m.op === 9) {
          // The session cannot be picked up: start a new one.
          if (!m.d) (this.session = null), (this.seq = null);
          ws.close(4000);
        } else if (m.op === 0 && m.t === "READY") this.session = { id: m.d.session_id, url: m.d.resume_gateway_url };
        else if (m.op === 0 && m.t === "INTERACTION_CREATE") {
          const incoming = this.read(m.d);
          if (!incoming) return;
          // A command is answered at once, privately, and the game then speaks in the channel.
          const ready = incoming.kind === "message" ? this.ack(`${m.d.id}/${m.d.token}`, "On it.") : Promise.resolve();
          ready.then(() => handle(incoming)).catch(onError);
        }
      };
    });
  }
}
