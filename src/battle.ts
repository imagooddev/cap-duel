// Runs battles and solo games in chats. It knows the rules of a round (who
// may answer, when a round closes) and leaves scoring to game.ts, questions
// to a `Questions` source, sending to a `Chat`, and time to a `Clock`, so the
// whole flow runs in tests with no network and no waiting.

import { type Game, type Pick, isOver, newGame, playRound } from "./game.ts";
import type { Question } from "./questions.ts";
import type { Button, Chat, Message, Press } from "./telegram.ts";
import { HELP, ask, reveal } from "./words.ts";
import { command } from "./telegram.ts";

export interface Questions {
  next(): Promise<Question>;
}

export interface Clock {
  /** Runs `fn` after `ms`; the returned function cancels it. */
  after(ms: number, fn: () => void): () => void;
}

export const realClock: Clock = {
  after: (ms, fn) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
};

export type Options = {
  /** How long a lobby stays open before it starts or closes on its own. */
  lobbyMs: number;
  /** How long players have to answer a round. */
  answerMs: number;
  /** Pause between a reveal and the next question. */
  gapMs: number;
  maxRounds: number;
};

export const DEFAULTS: Options = { lobbyMs: 90_000, answerMs: 10_000, gapMs: 4_000, maxRounds: 25 };

type Lobby = { phase: "lobby"; starter: string; players: string[]; messageId: number; cancel: () => void };
type Round = {
  phase: "round";
  starter: string;
  game: Game;
  question: Question;
  messageId: number;
  /** Counts every question asked, replays included, so an old button cannot answer a new one. */
  asked: number;
  picks: Record<string, Pick>;
  cancel: () => void;
};
type Between = { phase: "between"; starter: string; game: Game; asked: number; cancel: () => void };
type Battle = Lobby | Round | Between;

type Solo = { question: Question; messageId: number; streak: number; asked: number; cancel: () => void };

const picksRow = (q: Question, prefix: string): Button[][] => [
  [
    { text: `A: ${q.a.symbol}`, data: `${prefix}:a` },
    { text: `B: ${q.b.symbol}`, data: `${prefix}:b` },
  ],
];

export class Battles {
  private chat: Chat;
  private questions: Questions;
  private clock: Clock;
  private opts: Options;
  private battles = new Map<number, Battle>();
  private solos = new Map<string, Solo>();
  private names = new Map<string, string>();

  constructor(chat: Chat, questions: Questions, clock: Clock = realClock, opts: Partial<Options> = {}) {
    this.chat = chat;
    this.questions = questions;
    this.clock = clock;
    this.opts = { ...DEFAULTS, ...opts };
  }

  private name = (id: string) => this.names.get(id) ?? "someone";
  private list = (ids: string[]) => ids.map(this.name).join(", ");

  async onMessage(m: Message): Promise<void> {
    const c = command(m.text);
    if (!c) return;
    const user = String(m.userId);
    this.names.set(user, m.name);
    if (c.command === "start" || c.command === "help") await this.chat.send(m.chatId, HELP);
    else if (c.command === "battle") await this.openLobby(m.chatId, user);
    else if (c.command === "solo") await this.startSolo(m.chatId, user);
    else if (c.command === "stop") await this.stop(m.chatId, user);
  }

  async onPress(p: Press): Promise<void> {
    const user = String(p.userId);
    this.names.set(user, p.name);
    const [kind, n, pick] = p.data.split(":");
    if (kind === "j") return this.join(p, user);
    if (kind === "go") return this.go(p, user);
    if (kind === "p" && (pick === "a" || pick === "b")) return this.answer(p, user, Number(n), pick);
    if (kind === "s" && (pick === "a" || pick === "b")) return this.soloAnswer(p, user, Number(n), pick);
    await this.chat.ack(p.pressId);
  }

  // Battle

  private lobbyText(l: { players: string[] }) {
    return `Higher or lower battle.\nIn: ${this.list(l.players)}\n\nJoin, then the one who started it presses Start. It needs at least two players.`;
  }
  private lobbyButtons: Button[][] = [
    [
      { text: "Join", data: "j" },
      { text: "Start", data: "go" },
    ],
  ];

  private async openLobby(chatId: number, starter: string) {
    if (this.battles.has(chatId)) {
      await this.chat.send(chatId, "A battle is already open in this chat.");
      return;
    }
    // Held before the first await, so two /battle messages cannot both open one.
    const lobby: Lobby = { phase: "lobby", starter, players: [starter], messageId: 0, cancel: () => {} };
    this.battles.set(chatId, lobby);
    lobby.messageId = await this.chat.send(chatId, this.lobbyText(lobby), this.lobbyButtons);
    lobby.cancel = this.clock.after(this.opts.lobbyMs, () => void this.begin(chatId));
  }

  private async join(p: Press, user: string) {
    const b = this.battles.get(p.chatId);
    if (b?.phase !== "lobby") return this.chat.ack(p.pressId, "That battle has already started.");
    if (b.players.includes(user)) return this.chat.ack(p.pressId, "You are in.");
    b.players.push(user);
    await this.chat.ack(p.pressId, "You are in.");
    await this.chat.edit(p.chatId, b.messageId, this.lobbyText(b), this.lobbyButtons);
  }

  private async go(p: Press, user: string) {
    const b = this.battles.get(p.chatId);
    if (b?.phase !== "lobby") return this.chat.ack(p.pressId, "That battle has already started.");
    if (user !== b.starter) return this.chat.ack(p.pressId, `Only ${this.name(b.starter)} can start it.`);
    if (b.players.length < 2) return this.chat.ack(p.pressId, "It needs at least two players.");
    await this.chat.ack(p.pressId);
    await this.begin(p.chatId);
  }

  /** Leaves the lobby: into round one with two or more players, closed otherwise. */
  private async begin(chatId: number) {
    const b = this.battles.get(chatId);
    if (b?.phase !== "lobby") return;
    b.cancel();
    if (b.players.length < 2) {
      this.battles.delete(chatId);
      await this.chat.edit(chatId, b.messageId, "Battle closed: nobody else joined.");
      return;
    }
    const game = newGame(b.players, this.opts.maxRounds);
    const between: Between = { phase: "between", starter: b.starter, game, asked: 0, cancel: () => {} };
    this.battles.set(chatId, between);
    await this.chat.edit(chatId, b.messageId, `Battle on.\nIn: ${this.list(game.players)}`);
    await this.askRound(chatId);
  }

  private async askRound(chatId: number) {
    const b = this.battles.get(chatId);
    if (b?.phase !== "between") return;
    let question: Question;
    try {
      question = await this.questions.next();
    } catch {
      this.battles.delete(chatId);
      await this.chat.send(chatId, "Could not read a question from CoinGecko, so the battle is off. Nobody lost.");
      return;
    }
    // The battle may have been stopped while the question was being read.
    if (this.battles.get(chatId) !== b) return;
    const asked = b.asked + 1;
    const seconds = Math.round(this.opts.answerMs / 1000);
    const text = `Round ${b.game.round + 1}. ${seconds} seconds, first answer counts.\nStill in: ${this.list(b.game.alive)}\n\n${ask(question)}`;
    const round: Round = { phase: "round", starter: b.starter, game: b.game, question, messageId: 0, asked, picks: {}, cancel: () => {} };
    this.battles.set(chatId, round);
    round.messageId = await this.chat.send(chatId, text, picksRow(question, `p:${asked}`));
    round.cancel = this.clock.after(this.opts.answerMs, () => void this.close(chatId, asked));
  }

  private async answer(p: Press, user: string, asked: number, pick: Pick) {
    const b = this.battles.get(p.chatId);
    if (b?.phase !== "round" || b.asked !== asked) return this.chat.ack(p.pressId, "That round is over.");
    if (!b.game.players.includes(user)) return this.chat.ack(p.pressId, "You are not in this battle.");
    if (!b.game.alive.includes(user)) return this.chat.ack(p.pressId, "You are out.");
    if (b.picks[user]) return this.chat.ack(p.pressId, `Locked: ${b.question[b.picks[user]].symbol}. First answer counts.`);
    b.picks[user] = pick;
    await this.chat.ack(p.pressId, `Locked: ${b.question[pick].symbol}`);
    if (b.game.alive.every((id) => b.picks[id])) await this.close(p.chatId, asked);
  }

  /** Ends a round: by the clock or because everyone answered, whichever is first. */
  private async close(chatId: number, asked: number) {
    const b = this.battles.get(chatId);
    if (b?.phase !== "round" || b.asked !== asked) return;
    b.cancel();
    const { game, out, replay } = playRound(b.game, b.question.answer, b.picks);
    const silent = b.game.alive.filter((id) => !b.picks[id]);
    const lines = [reveal(b.question), ""];
    if (replay) lines.push("Nobody got it, so nobody is out.");
    else if (out.length) lines.push(`Out: ${this.list(out)}`);
    else lines.push("Everyone got it.");
    if (silent.length) lines.push(`No answer: ${this.list(silent)}`);

    if (isOver(game)) {
      this.battles.delete(chatId);
      lines.push("", game.winner ? `${this.name(game.winner)} wins.` : `Out of rounds. Shared win: ${this.list(game.tied ?? [])}.`, "", this.table(game));
      await this.chat.edit(chatId, b.messageId, lines.join("\n"));
      return;
    }
    const between: Between = { phase: "between", starter: b.starter, game, asked, cancel: () => {} };
    this.battles.set(chatId, between);
    await this.chat.edit(chatId, b.messageId, lines.join("\n"));
    between.cancel = this.clock.after(this.opts.gapMs, () => void this.askRound(chatId));
  }

  private table(g: Game) {
    const rows = [...g.players].sort((a, b) => g.survived[b] - g.survived[a]);
    return ["Rounds survived:", ...rows.map((id) => `${this.name(id)}: ${g.survived[id]}`)].join("\n");
  }

  private async stop(chatId: number, user: string) {
    const b = this.battles.get(chatId);
    if (!b) return;
    if (user !== b.starter) {
      await this.chat.send(chatId, `Only ${this.name(b.starter)} can stop this battle.`);
      return;
    }
    b.cancel();
    this.battles.delete(chatId);
    await this.chat.send(chatId, "Battle stopped. Nobody wins.");
  }

  // Solo

  private async startSolo(chatId: number, user: string) {
    await this.soloAsk(chatId, user, 0, 0);
  }

  private async soloAsk(chatId: number, user: string, streak: number, asked: number) {
    const key = `${chatId}:${user}`;
    let question: Question;
    try {
      question = await this.questions.next();
    } catch {
      this.solos.delete(key);
      await this.chat.send(chatId, "Could not read a question from CoinGecko. Try /solo again in a moment.");
      return;
    }
    const n = asked + 1;
    const seconds = Math.round(this.opts.answerMs / 1000);
    const head = streak ? `${this.name(user)}, ${streak} in a row.` : `${this.name(user)}, solo run.`;
    this.solos.get(key)?.cancel();
    const messageId = await this.chat.send(chatId, `${head} ${seconds} seconds.\n\n${ask(question)}`, picksRow(question, `s:${n}`));
    const cancel = this.clock.after(this.opts.answerMs, () => void this.soloTimeout(chatId, user, n));
    this.solos.set(key, { question, messageId, streak, asked: n, cancel });
  }

  /** The clock ran out on a solo question: the run ends where it stood. */
  private async soloTimeout(chatId: number, user: string, asked: number) {
    const key = `${chatId}:${user}`;
    const s = this.solos.get(key);
    if (!s || s.asked !== asked) return;
    this.solos.delete(key);
    await this.chat.edit(chatId, s.messageId, `${reveal(s.question)}\n\nOut of time. ${this.name(user)} finished on ${s.streak} in a row. /solo to go again.`);
  }

  private async soloAnswer(p: Press, user: string, asked: number, pick: Pick) {
    const key = `${p.chatId}:${user}`;
    const s = this.solos.get(key);
    if (!s || s.asked !== asked || s.messageId !== p.messageId) return this.chat.ack(p.pressId, "That is not your question.");
    this.solos.delete(key);
    s.cancel();
    const right = pick === s.question.answer;
    await this.chat.ack(p.pressId, right ? "Right" : "Wrong");
    const streak = right ? s.streak + 1 : s.streak;
    const tail = right ? `Right. ${streak} in a row.` : `Wrong. ${this.name(user)} finished on ${streak} in a row. /solo to go again.`;
    await this.chat.edit(p.chatId, s.messageId, `${reveal(s.question)}\n\n${tail}`);
    if (right) await this.soloAsk(p.chatId, user, streak, asked);
  }
}
