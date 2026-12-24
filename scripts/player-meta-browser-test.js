#!/usr/bin/env node
// node scripts/player-meta-browser-test.js /path/to/playwright-tools http://localhost:8080
// Ratings, titles and avatars on the analysis board: PGN tags, the Chess.com
// profile fallback (mocked), failure fallbacks, and the edit button.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const origin = (process.argv[3] || "http://localhost:8080").replace(/\/$/, "");
(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [], hits = [];
  page.on("pageerror", e => errors.push(e.message));
  await context.route("https://api.chess.com/pub/player/**", route => {
    const user = route.request().url().split("/").pop();
    hits.push(user);
    if (user === "magnuscarlsen") return route.fulfill({ status: 200, contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ avatar: origin + "/stockfish-logo.png", title: "GM" }) });
    if (user === "brokenuser") return route.abort();
    return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "{}" });
  });
  await page.goto(origin + "/analysis.html");
  // 1. PGN tags: Elo, title, avatar URL. Chess.com profile fills the missing title/avatar for Black.
  await page.locator("#pgn-input").fill(`[Site "Chess.com"]\n[White "SomeIM"]\n[Black "MagnusCarlsen"]\n[WhiteElo "2501"]\n[WhiteTitle "IM"]\n[WhiteAvatar "${origin}/favicon.svg"]\n[BlackElo "2830"]\n\n1. e4 e5 *`);
  await page.locator("#analyze").click();
  await page.waitForFunction(() => document.querySelector("#tag-bottom .tag-rating").textContent === "(2501)");
  assert.equal(await page.locator("#tag-bottom .tag-title").textContent(), "IM");
  await page.waitForFunction(() => { const i = document.querySelector("#tag-bottom .tag-avatar"); return i && !i.hidden && i.complete; });
  assert.equal(await page.locator("#tag-bottom .tag-side").isVisible(), false);
  assert.equal(await page.locator("#tag-top .tag-rating").textContent(), "(2830)");
  await page.waitForFunction(() => document.querySelector("#tag-top .tag-title").textContent === "GM");
  await page.waitForFunction(() => { const i = document.querySelector("#tag-top .tag-avatar"); return i && !i.hidden; });
  assert.deepEqual(hits, ["magnuscarlsen"], "only the PGN-named player with missing avatar is looked up");

  // 2. A failing lookup and a bad avatar URL fall back to the plain dot.
  await page.locator("#pgn-input").fill(`[Site "https://www.chess.com/game/live/1"]\n[White "brokenuser"]\n[Black "nobody_here"]\n[BlackAvatar "${origin}/missing.png"]\n\n1. d4 d5 *`);
  await page.locator("#analyze").click();
  await page.waitForFunction(() => document.querySelector("#tag-bottom .tag-name").textContent === "brokenuser");
  await page.waitForTimeout(800);
  assert.equal(await page.locator("#tag-bottom .tag-avatar").count(), 0);
  assert.equal(await page.locator("#tag-bottom .tag-side").isVisible(), true);
  assert.equal(await page.locator("#tag-top .tag-avatar").count(), 0, "broken avatar removed");
  assert.equal(await page.locator("#tag-top .tag-side").isVisible(), true);
  assert.equal(await page.locator("#tag-bottom .tag-rating").isVisible(), false);

  // 3. Non-Chess.com PGN: no lookup; edit button sets rating and title; export includes them.
  const before = hits.length;
  await page.locator("#pgn-input").fill(`[White "Alice"]\n[Black "Bob"]\n\n1. c4 e5 *`);
  await page.locator("#analyze").click();
  await page.waitForFunction(() => document.querySelector("#tag-bottom .tag-name").textContent === "Alice");
  await page.locator("#tag-top .tag-edit").click();
  await page.locator(".player-meta-form").waitFor();
  await page.locator(".player-meta-form input").fill("99");
  await page.locator(".player-meta-form button[type=submit]").click();
  assert.match(await page.locator(".player-meta-error").textContent(), /100 to 3500/);
  await page.locator(".player-meta-form select").selectOption("FM");
  await page.locator(".player-meta-form input").fill("2310");
  await page.locator(".player-meta-form button[type=submit]").click();
  await page.locator(".player-meta-form").waitFor({ state: "detached" });
  assert.equal(await page.locator("#tag-top .tag-rating").textContent(), "(2310)");
  assert.equal(await page.locator("#tag-top .tag-title").textContent(), "FM");
  assert.equal(hits.length, before, "no Chess.com lookup for other sites");
  // Persists across reload of the saved game.
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#tag-top .tag-rating") && document.querySelector("#tag-top .tag-rating").textContent === "(2310)");
  assert.equal(await page.locator("#tag-top .tag-title").textContent(), "FM");
  const exported = await page.evaluate(() => SFPlayerMeta.exportHeaders({ id: new URLSearchParams(location.search).get("game") }));
  assert.deepEqual(exported, { BlackElo: "2310", BlackTitle: "FM" });
  assert.deepEqual(errors, []);
  console.log("PASS player meta");
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
