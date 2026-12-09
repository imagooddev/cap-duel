// Runs battles and solo games in chats. It knows the rules of a round (who
// may answer, when a round closes) and leaves scoring to game.ts, questions
// to a `Questions` source, sending to a `Chat`, and time to a `Clock`, so the
// whole flow runs in tests with no network and no waiting.

import { bold, tag } from "./marks.ts";
import { type Game, type Pick, isOver, newGame, playRound } from "./game.ts";
import type { Question } from "./questions.ts";
import type { Button, Chat, Message, Press } from "./telegram.ts";
import { HELP, ask, reveal } from "./words.ts";
import { command } from "./telegram.ts";

export interface Questions {
  next(): Promise<Question>;
}

/** Draws the picture a question is asked with. */
export interface Pictures {
  draw(q: Question): Promise<Uint8Array>;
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
  /** How long the first question stays open. Answering it is how a player gets in, so it runs longer than a round. */
  doorMs: number;
  /** How long players have to answer a round. */
  answerMs: number;
  /** Pause between a reveal and the next question. */
  gapMs: number;
  maxRounds: number;
};

export const DEFAULTS: Options = { doorMs: 20_000, answerMs: 10_000, gapMs: 4_000, maxRounds: 25 };

/** /battle was sent and its first question is being read. */
type Opening = { phase: "opening"; starter: string; cancel: () => void };
type Round = {
  phase: "round";
  starter: string;
  /** Null on the first question: whoever answers it is in, and the game is made when it closes. */
  game: Game | null;
  question: Question;
  messageId: number;
  /** Counts every question asked, replays included, so an old button cannot answer a new one. */
  asked: number;
  picks: Record<string, Pick>;
  cancel: () => void;
};
type Between = { phase: "between"; starter: string; game: Game; asked: number; cancel: () => void };
type Battle = Opening | Round | Between;

/** For a player the clock put out. Picked in turn, so a round never repeats one. */
const GONE = [
  "NAME stared at the chart too long.",
  "NAME was still typing the ticker into a search bar.",
  "NAME fell asleep on the buy button.",
  "NAME went to check the price and never came back.",
  "NAME froze. The clock did not.",
  "NAME is still doing their own research.",
  "NAME blinked.",
  "NAME was waiting for a dip to answer.",
];
/** For a player a wrong answer put out. */
const WRONG = [
  "NAME was rugged.",
  "NAME got liquidated.",
  "NAME was sandwiched.",
  "NAME bought the top.",
  "NAME got front-run.",
  "NAME was sniped.",
  "NAME was dumped on.",
  "NAME became exit liquidity.",
  "NAME aped in and was vaporised.",
  "NAME was sent to zero.",
  "NAME had their stop loss hunted.",
  "NAME sold the bottom.",
];
/** A big round names its first few casualties in full and lists the rest. */
const MAX_DEATH_LINES = 6;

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
  private pictures?: Pictures;
  private battles = new Map<number, Battle>();
  private solos = new Map<string, Solo>();
  private names = new Map<string, string>();

  constructor(chat: Chat, questions: Questions, clock: Clock = realClock, opts: Partial<Options> = {}, pictures?: Pictures) {
    this.pictures = pictures;
    this.chat = chat;
    this.questions = questions;
    this.clock = clock;
    this.opts = { ...DEFAULTS, ...opts };
  }

  /** A question's picture, or nothing when it cannot be drawn: the question is then asked in text alone. */
  private picture = async (q: Question) => (await this.pictures?.draw(q).catch(() => undefined)) ?? undefined;
  private name = (id: string) => this.names.get(id) ?? "someone";
  private list = (ids: string[]) => ids.map(this.name).join(", ");
  /** A player named so the chat tags them. Used where something happens to them, not in the closing table. */
  private tag = (id: string) => tag(id, this.name(id));
  private tags = (ids: string[]) => ids.map(this.tag).join(", ");

  async onMessage(m: Message): Promise<void> {
    const c = command(m.text);
    if (!c) return;
    const user = String(m.userId);
    this.names.set(user, m.name);
    if (c.command === "start" || c.command === "help") await this.chat.send(m.chatId, HELP);
    else if (c.command === "battle") await this.open(m.chatId, user);
    else if (c.command === "solo") await this.startSolo(m.chatId, user);
    else if (c.command === "stop") await this.stop(m.chatId, user);
  }

  async onPress(p: Press): Promise<void> {
    const user = String(p.userId);
    this.names.set(user, p.name);
    const [kind, n, pick] = p.data.split(":");
    if (kind === "p" && (pick === "a" || pick === "b")) return this.answer(p, user, Number(n), pick);
    if (kind === "s" && (pick === "a" || pick === "b")) return this.soloAnswer(p, user, Number(n), pick);
    await this.chat.ack(p.pressId);
  }

  // Battle

  /** Posts the first question straight away. There is no list of who is playing yet: answering it is how a player gets in. */
  private async open(chatId: number, starter: string) {
    if (this.battles.has(chatId)) {
      await this.chat.send(chatId, "A battle is already open in this chat.");
      return;
    }
    // Held before the first await, so two /battle messages cannot both open one.
    const opening: Opening = { phase: "opening", starter, cancel: () => {} };
    this.battles.set(chatId, opening);
    let question: Question;
    try {
      question = await this.questions.next();
    } catch {
      if (this.battles.get(chatId) === opening) this.battles.delete(chatId);
      await this.chat.send(chatId, "Could not read a question from CoinGecko, so there is no battle. Try /battle again in a moment.");
      return;
    }
    const picture = await this.picture(question);
    if (this.battles.get(chatId) !== opening) return;
    const seconds = Math.round(this.opts.doorMs / 1000);
    const text = `Battle. Answer inside ${seconds} seconds to get in: right stays in, wrong is out. First answer counts.\n\n${ask(question)}`;
    const round: Round = { phase: "round", starter, game: null, question, messageId: 0, asked: 1, picks: {}, cancel: () => {} };
    this.battles.set(chatId, round);
    round.messageId = await this.chat.send(chatId, text, picksRow(question, "p:1"), picture);
    round.cancel = this.clock.after(this.opts.doorMs, () => void this.close(chatId, 1));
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
    const picture = await this.picture(question);
    // The battle may have been stopped while the question was being read.
    if (this.battles.get(chatId) !== b) return;
    const asked = b.asked + 1;
    const seconds = Math.round(this.opts.answerMs / 1000);
    const text = `Round ${b.game.round + 1}. ${seconds} seconds, first answer counts.\nStill in: ${this.tags(b.game.alive)}\n\n${ask(question)}`;
    const round: Round = { phase: "round", starter: b.starter, game: b.game, question, messageId: 0, asked, picks: {}, cancel: () => {} };
    this.battles.set(chatId, round);
    round.messageId = await this.chat.send(chatId, text, picksRow(question, `p:${asked}`), picture);
    round.cancel = this.clock.after(this.opts.answerMs, () => void this.close(chatId, asked));
  }

  private async answer(p: Press, user: string, asked: number, pick: Pick) {
    const b = this.battles.get(p.chatId);
    if (b?.phase !== "round" || b.asked !== asked) return this.chat.ack(p.pressId, "That round is over.");
    if (b.game && !b.game.players.includes(user)) return this.chat.ack(p.pressId, "You are not in this battle.");
    if (b.game && !b.game.alive.includes(user)) return this.chat.ack(p.pressId, "You are out.");
    if (b.picks[user]) return this.chat.ack(p.pressId, `Locked: ${b.question[b.picks[user]].symbol}. First answer counts.`);
    b.picks[user] = pick;
    await this.chat.ack(p.pressId, b.game ? `Locked: ${b.question[pick].symbol}` : `You are in. Locked: ${b.question[pick].symbol}`);
    // The first question waits out its clock: nobody knows who else is coming.
    const game = b.game;
    if (game?.alive.every((id) => b.picks[id])) await this.close(p.chatId, asked);
  }

  /** Ends a round: by the clock or because everyone answered, whichever is first. */
  private async close(chatId: number, asked: number) {
    const b = this.battles.get(chatId);
    if (b?.phase !== "round" || b.asked !== asked) return;
    b.cancel();
    let before = b.game;
    if (!before) {
      const entered = Object.keys(b.picks);
      if (entered.length < 2) {
        this.battles.delete(chatId);
        const why = entered.length ? `Only ${this.tag(entered[0])} answered, so there is no battle. /battle to try again.` : "Nobody answered, so there is no battle.";
        await this.chat.edit(chatId, b.messageId, `${reveal(b.question)}\n\n${why}`);
        return;
      }
      before = newGame(entered, this.opts.maxRounds);
    }
    const { game, out, replay } = playRound(before, b.question.answer, b.picks);
    const silent = before.alive.filter((id) => !b.picks[id]);
    const wrong = out.filter((id) => b.picks[id]);
    const lines = [reveal(b.question), ""];
    if (!b.game) lines.push(`In the battle: ${this.tags(before.players)}`);
    if (replay) {
      lines.push("Nobody got it, so nobody is out.");
      if (silent.length) lines.push(`No answer: ${this.tags(silent)}`);
    } else {
      if (!out.length) lines.push("Everyone got it.");
      const deaths = [
        ...wrong.map((id, i) => ({ id, line: WRONG[(asked * 3 + i) % WRONG.length] })),
        ...silent.map((id, i) => ({ id, line: GONE[(asked + i) % GONE.length] })),
      ];
      for (const d of deaths.slice(0, MAX_DEATH_LINES)) lines.push(d.line.replace("NAME", this.tag(d.id)));
      if (deaths.length > MAX_DEATH_LINES) lines.push(`Also out: ${this.tags(deaths.slice(MAX_DEATH_LINES).map((d) => d.id))}`);
    }

    if (isOver(game)) {
      this.battles.delete(chatId);
      lines.push("", game.winner ? bold(`${this.tag(game.winner)} wins.`) : bold(`Out of rounds. Shared win: ${this.tags(game.tied ?? [])}.`), "", this.table(game));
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
    const messageId = await this.chat.send(chatId, `${head} ${seconds} seconds.\n\n${ask(question)}`, picksRow(question, `s:${n}`), await this.picture(question));
    const cancel = this.clock.after(this.opts.answerMs, () => void this.soloTimeout(chatId, user, n));
    this.solos.set(key, { question, messageId, streak, asked: n, cancel });
  }

  /** The clock ran out on a solo question: the run ends where it stood. */
  private async soloTimeout(chatId: number, user: string, asked: number) {
    const key = `${chatId}:${user}`;
    const s = this.solos.get(key);
    if (!s || s.asked !== asked) return;
    this.solos.delete(key);
    await this.chat.edit(chatId, s.messageId, `${reveal(s.question)}\n\n${bold("Out of time.")} ${this.name(user)} finished on ${s.streak} in a row. /solo to go again.`);
  }

  private async soloAnswer(p: Press, user: string, asked: number, pick: Pick) {
    const key = `${p.chatId}:${user}`;
    const s = this.solos.get(key);
    if (!s || s.asked !== asked || s.messageId !== p.messageId) return this.chat.ack(p.pressId, "That is not your question.");
    this.solos.delete(key);
    s.cancel();
    const right = pick === s.question.answer;
    await this.chat.ack(p.pressId, right ? "Right" : "Wrong", true);
    const streak = right ? s.streak + 1 : s.streak;
    const tail = right ? `${bold("Right.")} ${streak} in a row.` : `${bold("Wrong.")} ${this.name(user)} finished on ${streak} in a row. /solo to go again.`;
    await this.chat.edit(p.chatId, s.messageId, `${reveal(s.question)}\n\n${tail}`);
    if (right) await this.soloAsk(p.chatId, user, streak, asked);
  }
}
