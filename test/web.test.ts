import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { answer, LINKS, page } from "../src/web.ts";

const O = "https://capduel.fly.dev";

test("the short links send people to the bot on each app", () => {
  const d = answer("GET", "/discord", O);
  assert.equal(d.status, 302);
  assert.match(d.headers.location, /^https:\/\/discord\.com\/oauth2\/authorize\?client_id=\d+&scope=bot\+applications\.commands&permissions=52224$/);
  assert.equal(answer("GET", "/telegram/", O).headers.location, LINKS["/telegram"]);
  assert.equal(answer("HEAD", "/discord?x=1", O).status, 302);
});

test("the page links to both and credits CoinGecko", () => {
  const a = answer("GET", "/", O);
  assert.equal(a.status, 200);
  assert.match(a.headers["content-type"], /text\/html/);
  for (const piece of ['href="/discord"', 'href="/telegram"', "Powered by CoinGecko API", `${O}/og.jpg`, 'src="/demo.mp4"']) assert.ok(a.body!.includes(piece), piece);
  assert.ok(!page(O).includes("—"));
});

test("only the named files are served, and each is on disk", () => {
  for (const f of ["demo.mp4", "poster.jpg", "og.jpg", "logo.png"]) {
    assert.equal(answer("GET", `/${f}`, O).file, f);
    assert.ok(existsSync(new URL(`../web/${f}`, import.meta.url)), f);
  }
  for (const path of ["/.env", "/../.env", "/src/bot.ts", "/demo.mp4/../../.env", "/nothing"]) assert.equal(answer("GET", path, O).status, 404, path);
  assert.equal(answer("POST", "/", O).status, 405);
});
