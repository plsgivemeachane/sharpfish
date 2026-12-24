#!/usr/bin/env node
"use strict";
// The analysis page's top engine lines.
//   node scripts/engine-lines-browser-test.js <playwright-tools> <page root, may hold {slug}> [slug...]
//   e.g. ... http://localhost:8096/variants/{slug} classic stylefish antichess crazyhouse
const assert = require("node:assert/strict"), path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const template = (process.argv[3] || "http://localhost:8096/variants/{slug}").replace(/\/$/, "");
const slugs = process.argv.length > 4 ? process.argv.slice(4) : ["classic"];
const PGN = {
  antichess: ['[Variant "Antichess"]\n\n1. e3 d6 *', 2],
  // White has a pawn in hand here.
  crazyhouse: ['[Variant "Crazyhouse"]\n\n1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 *', 6]
};
async function check(browser, slug) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } }), page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    window.__commands = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (command, ...rest) { window.__commands.push(String(command)); return send.call(this, command, ...rest); };
  });
  const rows = page.locator("#lines-list .line-row"), card = page.locator("#engine-lines"), st = () => page.evaluate(() => SFReviewHooks.state());
  const lines = n => page.waitForFunction(n => document.querySelectorAll("#lines-list .line-row").length === n, n, { timeout: 20000 });
  const settled = async n => { await page.waitForFunction(() => /· depth \d+$/.test(document.getElementById("eval-detail").textContent), null, { timeout: 20000 }); await lines(n); };
  await page.goto(template.replace("{slug}", slug) + "/analysis.html");
  await page.locator("#analysis-time").selectOption("2000");
  const [pgn, plies] = PGN[slug] || ["1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 *", 6];
  await page.locator("#pgn-input").fill(pgn); await page.locator("#analyze").click();
  await page.waitForFunction(n => SFReviewHooks.state().moveCount === n, plies);
  await page.locator("#grade-toggle").uncheck();
  await page.locator("#last").click();
  // Lines show up while the engine is still thinking.
  await lines(3);
  assert.match(await page.locator("#eval-detail").innerText(), /…$/, "updates live");
  await settled(3);
  const first = await rows.locator(".line-move:first-child").evaluateAll(all => all.map(b => b.textContent));
  assert.equal(new Set(first).size, 3, "three different moves: " + first);
  assert.equal(await rows.first().locator(".line-score").innerText(), await page.locator("#eval-label").innerText(), "top line agrees with the eval bar");
  assert.match(await page.locator("#lines-depth").innerText(), /^depth \d+$/);
  assert.match(first[0], new RegExp("^" + (plies / 2 + 1) + "\\."), "numbered from the shown position");
  for (const box of await rows.evaluateAll(all => all.map(el => [el.getBoundingClientRect().height, el.scrollWidth - el.clientWidth]))) assert(box[0] <= 31 && box[1] <= 1, "one row per line");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace("{slug}", slug) });
  // Hovering points at the move; leaving clears it.
  const arrow = page.locator('#shapes [data-kind="line"]');
  await rows.nth(1).hover(); assert.equal(await arrow.count(), 1);
  await page.mouse.move(5, 5); assert.equal(await arrow.count(), 0);
  // Clicking the third move of a line explores three plies; the game is untouched.
  const wanted = await rows.nth(1).locator(".line-move").evaluateAll(all => all.slice(0, 3).map(b => (b.lastChild.textContent)));
  await rows.nth(1).locator(".line-move").nth(2).click();
  await page.waitForFunction(() => { const v = SFReviewHooks.state().variation; return v && v.moves.length === 3; });
  const after = await st();
  assert.deepEqual(after.variation.san.map(s => s.replace(/[+#]/, "")), wanted.map(s => s.replace(/[+#]/, "")));
  assert.equal(after.moveCount, plies, "the game itself is unchanged");
  // The new position gets its own lines; Antichess may force a capture there.
  await page.waitForFunction(() => /· depth \d+$/.test(document.getElementById("eval-detail").textContent) && document.querySelector("#lines-list .line-row"), null, { timeout: 20000 });
  await rows.first().locator(".line-move").first().focus(); assert.equal(await arrow.count(), 1);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => SFReviewHooks.state().variation.moves.length === 4);
  // Fewer lines, none, and the choice survives a reload.
  await page.locator("#lines-count").selectOption("1"); await settled(1);
  assert(await page.evaluate(() => __commands.includes("setoption name MultiPV value 1")));
  await page.locator("#lines-count").selectOption("0");
  await page.waitForFunction(() => !document.querySelector("#lines-list .line-row"));
  assert(await page.locator("#lines-count").isVisible(), "can be switched back on");
  await page.reload();
  assert.equal(await page.locator("#lines-count").inputValue(), "0");
  await page.locator("#lines-count").selectOption("3");
  // Hidden while editing a position or without the eval bar.
  await page.locator("#setup-position").click(); assert.equal(await card.isVisible(), false);
  await page.locator("#editor-cancel").click(); await card.waitFor();
  await page.locator("#eval-toggle").uncheck(); assert.equal(await card.isVisible(), false);
  await page.locator("#eval-toggle").check(); await card.waitFor();
  if (!PGN[slug]) {
    // Finished game, and mate for Black.
    await page.locator("#pgn-input").fill("1. f3 e5 2. g4 Qh4# 0-1"); await page.locator("#analyze").click();
    await page.waitForFunction(() => SFReviewHooks.state().moveCount === 4);
    await page.locator("#last").click();
    await page.waitForFunction(() => document.querySelector("#lines-list .lines-empty")?.textContent === "Checkmate");
    await page.locator("#prev").click(); await lines(3);
    await page.waitForFunction(() => document.querySelector(".line-move").textContent === "2…Qh4#");
    assert.equal(await page.locator(".line-score").first().innerText(), "−M1");
    // No lines while practising mistakes: they would give the answer away.
    await page.locator("#pgn-input").fill("1. e4 e5 2. Qh5 Ke7 3. Qxe5# 1-0"); await page.locator("#grade-toggle").check(); await page.locator("#analyze").click();
    await page.locator("#retry-mistakes:not([disabled])").click({ timeout: 60000 });
    assert.equal(await card.isVisible(), false);
  }
  await page.setViewportSize({ width: 360, height: 760 });
  if (PGN[slug]) await lines(3);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling on a phone");
  assert.deepEqual(errors, []);
  await context.close();
  console.log("PASS " + slug + " engine lines: live, clickable, hover arrow, settings, hidden states, mobile");
}
(async () => {
  const browser = await chromium.launch();
  try { await Promise.all(slugs.map(slug => check(browser, slug))); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
