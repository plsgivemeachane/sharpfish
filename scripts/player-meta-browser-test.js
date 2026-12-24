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
  await page.locator(".player-meta-form [aria-label='Black rating']").fill("1000000001");
  await page.locator(".player-meta-form button[type=submit]").click();
  assert.match(await page.locator(".player-meta-error").textContent(), /-1000000000 to 1000000000/);
  await page.locator(".player-meta-form [aria-label='Black rating']").fill("0");
  await page.locator(".player-meta-form button[type=submit]").click();
  await page.locator(".player-meta-form").waitFor({ state: "detached" });
  assert.equal(await page.locator("#tag-top .tag-rating").textContent(), "(0)");
  assert.deepEqual(await page.evaluate(() => SFPlayerMeta.exportHeaders({ id: new URLSearchParams(location.search).get("game") })), { BlackElo: "0" });
  await page.locator("#tag-top .tag-edit").click();
  await page.locator(".player-meta-form").waitFor();
  assert.equal(await page.locator(".player-meta-form [aria-label='Black rating']").inputValue(), "0");
  await page.locator(".player-meta-form [aria-label='Black rating']").fill("-1000000000");
  await page.locator(".player-meta-form button[type=submit]").click();
  await page.locator(".player-meta-form").waitFor({ state: "detached" });
  assert.equal(await page.locator("#tag-top .tag-rating").textContent(), "(-1000000000)");
  assert.deepEqual(await page.evaluate(() => SFPlayerMeta.exportHeaders({ id: new URLSearchParams(location.search).get("game") })), { BlackElo: "-1000000000" });
  await page.locator("#tag-top .tag-edit").click();
  await page.locator(".player-meta-form").waitFor();
  await page.locator(".player-meta-form select").selectOption("FM");
  await page.locator(".player-meta-form [aria-label='Black rating']").fill("2310");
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

  // 4. Name and picture: upload, bad link, remove, history list and export.
  const form = page.locator(".player-meta-form"), field = name => form.locator(`[aria-label="Black ${name}"]`);
  const save = async () => { await form.locator("button[type=submit]").click(); await form.waitFor({ state: "detached" }); };
  const png = Buffer.from((await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 800; c.height = 500; c.getContext("2d").fillRect(0, 0, 800, 500);
    return c.toDataURL("image/png");
  })).split(",")[1], "base64");
  await page.locator("#tag-top .tag-edit").click();
  assert.equal(await field("name").inputValue(), "Bob");
  await field("name").fill("Trần Bình");
  await field("picture file").setInputFiles({ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("no") });
  await page.waitForFunction(() => /isn't a picture/.test(document.querySelector(".player-meta-error").textContent));
  await field("picture file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png });
  await form.locator(".player-meta-preview").waitFor({ state: "visible" });
  await save();
  await page.reload();
  await page.waitForFunction(() => document.querySelector("#tag-top .tag-name").textContent === "Trần Bình");
  await page.locator("#tag-top .tag-avatar").waitFor({ state: "visible" });
  assert.equal(await page.locator("#tag-top .tag-avatar").evaluate(i => i.naturalWidth), 96);
  assert.equal(await page.locator("#tag-top .tag-rating").textContent(), "(2310)");
  await page.waitForFunction(() => document.body.innerText.includes("Alice — Trần Bình"));
  const exportNow = () => page.evaluate(() => SFPlayerMeta.exportHeaders({ id: new URLSearchParams(location.search).get("game") }));
  assert.deepEqual(await exportNow(), { Black: "Trần Bình", BlackElo: "2310", BlackTitle: "FM" }, "uploads stay out of the PGN");
  await page.locator("#tag-top .tag-edit").click();
  await field("picture link").fill("javascript:alert(1)");
  await form.locator("button[type=submit]").click();
  assert.match(await page.locator(".player-meta-error").textContent(), /http/);
  await field("picture link").fill(origin + "/missing.png");
  await form.locator("button[type=submit]").click();
  await page.waitForFunction(() => /didn't load/.test(document.querySelector(".player-meta-error").textContent));
  await field("picture link").fill(origin + "/favicon.svg");
  await save();
  assert.equal((await exportNow()).BlackAvatar, origin + "/favicon.svg");
  await page.locator("#tag-top .tag-edit").click();
  await form.getByRole("button", { name: "Remove picture" }).click();
  await field("name").fill("");
  await save();
  assert.equal(await page.locator("#tag-top .tag-name").textContent(), "Bob", "an empty name returns to the PGN's");
  assert.equal(await page.locator("#tag-top .tag-avatar").count(), 0);

  // 5. A renamed Chess.com player keeps their profile picture; it can be hidden and restored.
  await page.locator("#pgn-input").fill(`[Site "Chess.com"]\n[White "x1y"]\n[Black "MagnusCarlsen"]\n\n1. d4 Nf6 *`);
  await page.locator("#analyze").click();
  await page.locator("#tag-top .tag-avatar").waitFor({ state: "visible" });
  await page.locator("#tag-top .tag-edit").click();
  await field("name").fill("Magnus");
  await save();
  assert.equal(await page.locator("#tag-top .tag-name").textContent(), "Magnus");
  await page.locator("#tag-top .tag-avatar").waitFor({ state: "visible" });
  await page.locator("#tag-top .tag-edit").click();
  await form.getByRole("button", { name: "Remove picture" }).click();
  await save();
  assert.equal(await page.locator("#tag-top .tag-avatar").count(), 0);
  await page.locator("#tag-top .tag-edit").click();
  await form.getByRole("button", { name: "Restore picture" }).click();
  await save();
  await page.locator("#tag-top .tag-avatar").waitFor({ state: "visible" });
  assert(!hits.includes("magnus"), "the new name is never looked up");
  assert.deepEqual(errors, []);
  console.log("PASS player meta");
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
