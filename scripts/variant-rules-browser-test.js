#!/usr/bin/env node
"use strict";
// Pages of variants whose rules bind both players (RULES in analysis-core.js), analyzed by their own engine.
//   node scripts/variant-rules-browser-test.js <playwright-tools> <page root with {slug}> [slug...]
//   e.g. ... http://localhost:8096/variants/{slug}
const assert = require("node:assert/strict"), path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const template = (process.argv[3] || "http://localhost:8096/variants/{slug}").replace(/\/$/, "");
const slugs = process.argv.length > 4 ? process.argv.slice(4) : ["antichess", "atomic", "courier", "crazyhouse", "remorse"];
const TITLE = { antichess: "Antichess", crazyhouse: "Crazyhouse", atomic: "Atomic Chess", courier: "Courier", remorse: "Remorse Chess" };
const OBJECTIVE = ["best", "excellent", "good", "ok", "inaccuracy", "mistake", "blunder", "disaster", "catastrophe"];
const PGN = {
  // White takes the king on move 3 and the game goes on.
  antichess: '[Variant "Antichess"]\n[White "Alice"]\n[Black "Bob"]\n\n1. e3 d6 2. Bb5 a6 3. Bxe8 Qxe8 4. Nh3 *',
  atomic: '[Variant "Atomic"]\n[White "Alice"]\n[Black "Bob"]\n\n1. Nf3 f6 2. e4 e6 3. Nd4 a6 4. Nb5 axb5 *',
  courier: '[Variant "Courier"]\n[White "Alice"]\n[Black "Bob"]\n[SetUp "1"]\n[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 courier=d2,f7"]\n\n1. Cd3 Cf6 2. Nf3 e6 3. Cd4 Cf5 4. Nc3 Nc6 *',
  remorse: '[Variant "Remorse"]\n[White "Alice"]\n[Black "Bob"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 Nf6 *',
  crazyhouse: '[Variant "Crazyhouse"]\n[White "Alice"]\n[Black "Bob"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. @e4 Nf6 *'
};
async function check(browser, slug) {
  const root = template.replace("{slug}", slug), context = await browser.newContext(), page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__workers = [];
    const Native = window.Worker;
    window.Worker = class extends Native { constructor(file, ...rest) { super(file, ...rest); window.__workers.push(String(file)); } };
  });
  const ownEngineOnly = async where => assert.deepEqual(await page.evaluate(() => __workers.filter(f => f.includes("stock-engine/"))), [], where + " never starts stock Stockfish");
  const allGraded = n => page.waitForFunction(n => { for (let i = 0; i < n; i++) if (!SFReviewHooks.displayGrade(i)) return false; return true; }, n, { timeout: 60000 });
  const keys = n => page.evaluate(n => Array.from({ length: n }, (_, i) => SFReviewHooks.displayGrade(i).key || "unavailable"), n);

  // Play page: live grades and eval bar.
  await page.goto(root + "/");
  await page.waitForFunction(() => window.pos && !pos.pending);
  assert.equal(await page.locator("#live-grading-style").isVisible(), false, "style does not apply");
  await page.locator("#chk-eval").check(); await page.locator("#chk-grade").check();
  assert.match(await page.locator("#chk-eval").evaluate(el => el.closest("label").textContent), new RegExp(TITLE[slug] + " engine"));
  await page.locator('[data-sq="e2"]').click(); await page.locator('[data-sq="e3"]').click();
  await page.waitForFunction(() => game.grades && game.grades[0], null, { timeout: 45000 });
  assert(OBJECTIVE.includes(await page.evaluate(() => game.grades[0].key)));
  assert.match(await page.locator("#evalbar").getAttribute("title"), new RegExp(TITLE[slug] + " engine"));
  await ownEngineOnly("play page");
  const id = await page.evaluate(() => game.historyId);
  await page.goto(root + "/analysis.html?game=" + encodeURIComponent(id));
  await page.waitForFunction(() => SFReviewHooks.displayGrade(0));
  assert.match(await page.locator("#analysis-context").textContent(), new RegExp(TITLE[slug] + " engine"));

  // PGN import, full grading, export.
  await page.locator("#analysis-time").selectOption("1000");
  await page.locator("#pgn-input").fill(PGN[slug]); await page.locator("#analyze").click();
  await page.waitForFunction(() => document.querySelector("#tag-bottom .tag-name").textContent === "Alice");
  const plies = slug === "antichess" ? 7 : 8;
  await allGraded(plies);
  assert((await keys(plies)).every(k => OBJECTIVE.includes(k)), "only Objective grades: " + await keys(plies));
  assert.match(await page.locator("#progress").textContent(), /All \d moves graded/);
  assert.equal(await page.locator("#special-toggle").evaluate(el => el.closest("label").hidden), true);
  await page.locator("#next").click(); await page.locator("#last").click();
  if (slug === "crazyhouse") {
    await page.waitForFunction(() => document.querySelector('#tag-bottom .pocket-piece') === null);
    for (let i = 0; i < 2; i++) await page.locator("#prev").click(); // before 4. P@e4
    const pawn = page.locator('#tag-bottom .pocket-piece[data-drop="P@"]');
    await pawn.waitFor();
    assert.equal(await page.locator("#tag-top .pocket-piece").isDisabled(), true, "not Black's turn");
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    // Explore a different drop by clicking, then answer it by dragging.
    await pawn.click();
    assert.equal(await page.locator('.sq.var-legal[data-sq="d4"]').count(), 1);
    await page.locator('[data-sq="d4"]').click();
    await page.waitForFunction(() => { const v = SFReviewHooks.state().variation; return v && v.moves[0] === "P@d4"; });
    const from = await page.locator('#tag-top .pocket-piece[data-drop="P@"]').boundingBox(), to = await page.locator('[data-sq="e6"]').boundingBox();
    await page.mouse.move(from.x + 8, from.y + 8); await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + 20, { steps: 5 }); await page.mouse.up();
    await page.waitForFunction(() => { const v = SFReviewHooks.state().variation; return v && v.moves.join(" ") === "P@d4 P@e6"; });
    await page.waitForFunction(() => SFReviewHooks.state().variation.grades.every(Boolean), null, { timeout: 30000 });
  } else if (slug === "courier") {
    assert.equal(await page.locator('[data-sq="d4"] img[src*="wC.svg"]').count(), 1);
    assert.equal(await page.locator('[data-sq="f5"] img[src*="bC.svg"]').count(), 1);
    assert.match(await page.locator("#moves").textContent(), /Cd3/);
  } else if (slug === "remorse") {
    assert.equal(await page.locator("#remorse-key").isVisible(), true);
    assert.equal(await page.locator('[data-sq="a5"].remorse-guilty').count(), 1, "the queen that captured is marked");
  } else if (slug === "atomic") {
    // 4...axb5 takes the knight and removes the pawn that took it.
    await page.waitForFunction(() => !document.querySelector('[data-sq="b5"] img:not(.move-grade-overlay)') && !document.querySelector('[data-sq="a6"] img:not(.move-grade-overlay)'), null, { timeout: 5000 });
  } else {
    assert.equal(await page.locator('#board img[src*="bQ.svg"]').count(), 1);
    // Play continues without a king (its capture fades out first).
    await page.waitForFunction(() => !document.querySelector('#board img[src*="bK.svg"]'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.querySelectorAll(".sq.check").length), 0, "no check in Antichess");
  }
  await ownEngineOnly("analysis page");

  // A new board follows the variant's rules and extends the main line.
  await page.locator("#new-board").click();
  await page.waitForFunction(() => SFReviewHooks.state().isScratch && SFReviewHooks.state().moveCount === 0);
  assert.equal(await page.locator("#board-rules").inputValue(), slug);
  const line = slug === "atomic" ? [["g1", "f3"], ["a7", "a6"], ["f3", "e5"], ["h7", "h6"], ["e5", "d7"]] : slug === "antichess" ? [["e2", "e4"], ["b7", "b5"]] : slug === "courier" ? [["g1", "f3"], ["g8", "f6"]] : slug === "remorse" ? [["e2", "e4"], ["d7", "d5"], ["e4", "d5"], ["d8", "d5"]] : [["e2", "e4"], ["d7", "d5"], ["e4", "d5"], ["d8", "d5"], ["P@", "e4"]];
  for (let i = 0; i < line.length; i++) {
    await (line[i][0] === "P@" ? page.locator('#tag-bottom .pocket-piece[data-drop="P@"]') : page.locator(`[data-sq="${line[i][0]}"]`)).click();
    await page.locator(`[data-sq="${line[i][1]}"]`).click();
    await page.waitForFunction(n => SFReviewHooks.state().moveCount === n, i + 1);
  }
  if (slug === "courier") {
    assert.equal(await page.locator('#board img[src*="C.svg"]').count(), 2, "new boards get random couriers");
  }
  if (slug === "antichess") {
    await page.locator('[data-sq="a2"]').click();
    assert.equal(await page.locator(".sq.var-legal").count(), 0, "a quiet move is illegal while a capture exists");
  }
  await allGraded(line.length);
  if (slug === "atomic") {
    assert.match(await page.locator("#moves").textContent(), /Nxd7#/, "exploding the king ends the game");
    assert.equal(await page.locator('#board img[src*="bK.svg"]').count(), 0);
  }
  assert.equal(await page.locator("#error").isVisible(), false, await page.locator("#error").textContent());
  // Ordinary PGNs still use stock Stockfish here.
  await page.locator("#pgn-input").fill("1. e4 e5 2. Nf3 *"); await page.locator("#analyze").click();
  await page.waitForFunction(() => SFReviewHooks.state().moveCount === 3 && __workers.some(f => f.includes("stock-engine/")));
  await allGraded(3);
  assert.equal(await page.locator("#special-toggle").evaluate(el => el.closest("label").hidden), false);
  // Rules picker: any rules this page has an engine for, from any variant's page.
  const kinds = await page.locator("#board-rules option").evaluateAll(all => all.map(o => o.value));
  assert(["standard", "chess960", slug].every(k => kinds.includes(k)), kinds.join());
  await page.locator("#board-rules").selectOption("chess960");
  await page.waitForFunction(() => SFReviewHooks.state().isScratch && SFReviewHooks.state().moveCount === 0 && document.getElementById("board-rules").value === "chess960");
  await page.locator("#board-rules").selectOption("standard");
  await page.waitForFunction(() => document.getElementById("board-rules").value === "standard" && document.querySelector('[data-sq="e1"] img').src.includes("wK"));
  assert.equal(await page.locator("#error").isVisible(), false);
  assert.deepEqual(errors, []);
  await context.close();
  console.log("PASS " + slug + " play grades, review, pockets/exploration, new board, PGN import with its own engine");
}
(async () => {
  const browser = await chromium.launch();
  try { await Promise.all(slugs.map(slug => check(browser, slug))); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
