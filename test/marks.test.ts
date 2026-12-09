import assert from "node:assert/strict";
import { test } from "node:test";
import { literal } from "../src/discord.ts";
import { bold, marked, unmarked } from "../src/marks.ts";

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
