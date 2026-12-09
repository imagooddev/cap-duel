import assert from "node:assert/strict";
import { test } from "node:test";
import { literal } from "../src/discord.ts";
import { bold, marked, tag, unmarked } from "../src/marks.ts";

test("bold is carried as marks and shown by each chat in its own way", () => {
  const text = `Answer: A*B\n\n${bold("Wrong.")} mika finished on 3 in a row.`;
  assert.deepEqual(unmarked(text), { text: "Answer: A*B\n\nWrong. mika finished on 3 in a row.", spans: [{ offset: 13, length: 6 }] });
  assert.equal(marked(text, (s) => `<${s}>`), "Answer: A*B\n\n<Wrong.> mika finished on 3 in a row.");
  assert.equal(literal(text), "Answer: A\\*B\n\n**Wrong.** mika finished on 3 in a row.");
});

test("a mark with no partner is dropped", () => {
  assert.deepEqual(unmarked("a\u0002b"), { text: "ab", spans: [] });
  assert.deepEqual(unmarked("a\u0003b"), { text: "ab", spans: [] });
});

test("a tagged name keeps its place, inside bold or out of it", () => {
  const text = `${tag("7", "mika")} is out.\n${bold(`${tag("8", "@dex")} wins.`)}`;
  assert.deepEqual(unmarked(text), {
    text: "mika is out.\n@dex wins.",
    spans: [
      { offset: 0, length: 4, user: "7" },
      { offset: 13, length: 4, user: "8" },
      { offset: 13, length: 10 },
    ],
  });
  assert.equal(literal(text, (u) => `<@${u}>`), "<@7> is out.\n**<@8> wins.**");
  assert.equal(literal(text), "mika is out.\n**@dex wins.**");
});

test("Telegram tags a player with no username by id, and sends the words without tags when it refuses", async () => {
  const { Telegram } = await import("../src/telegram.ts");
  const bodies: Array<Record<string, any>> = [];
  let refuse = false;
  const fetcher = (async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    if (refuse && body.entities?.some((e: { type: string }) => e.type === "text_mention")) return new Response(JSON.stringify({ ok: false, description: "Bad Request: ENTITY_MENTION_USER_INVALID" }), { status: 400 });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }));
  }) as unknown as typeof fetch;
  const telegram = new Telegram({ token: "t", fetch: fetcher });
  const text = `${tag("7", "Mika K")} is out.\n${bold(`${tag("8", "@dex")} wins.`)}`;

  await telegram.send(5, text);
  assert.equal(bodies[0].text, "Mika K is out.\n@dex wins.");
  // The @username is left for Telegram to tag by itself.
  assert.deepEqual(bodies[0].entities, [
    { type: "text_mention", offset: 0, length: 6, user: { id: 7 } },
    { type: "bold", offset: 15, length: 10 },
  ]);

  refuse = true;
  await telegram.send(5, text);
  assert.deepEqual(bodies.at(-1)!.entities, [{ type: "bold", offset: 15, length: 10 }]);
  assert.equal(bodies.at(-1)!.text, "Mika K is out.\n@dex wins.");
});
