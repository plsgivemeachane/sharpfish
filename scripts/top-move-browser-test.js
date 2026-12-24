#!/usr/bin/env node
"use strict";
// Browser regression for the review page's "Top move" button.
//
//   node scripts/top-move-browser-test.js /path/to/playwright-tools http://localhost:8080
const assert = require("node:assert/strict");
const path = require("node:path");

const [toolsDir, baseArg] = process.argv.slice(2);
if (!toolsDir || !baseArg) { console.error("usage: top-move-browser-test.js <playwright-tools-dir> <base-url>"); process.exit(2); }
const { chromium } = require(path.resolve(toolsDir, "node_modules", "playwright"));
const base = baseArg.replace(/\/$/, "") + "/";

const finalTop = page => page.waitForFunction(() => {
  const t = window.SFReviewHooks.state().topLine;
  return t && !t.partial && t.move;
}, null, { timeout: 30000 });
const arrow = page => page.evaluate(() => {
  const g = document.querySelector('#shapes [data-kind="top-move"]');
  return g ? g.getAttribute("data-shape") : null;
});

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(base + "analysis.html");
    await page.selectOption("#analysis-time", "1000");
    // Scholar's-mate setup: White to move has Qxf7# on the board.
    await page.fill("#pgn-input", "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6");
    await page.click("#analyze");
    await page.waitForFunction(() => window.SFReviewHooks && window.SFReviewHooks.state().moveCount === 6, null, { timeout: 30000 });
    await page.keyboard.press("End");

    assert.equal(await page.isEnabled("#top-move"), true);
    assert.equal(await arrow(page), null, "off by default");
    assert.equal(await page.isHidden("#top-move-status"), true);

    await page.click("#top-move");
    await finalTop(page);
    assert.equal(await page.getAttribute("#top-move", "aria-pressed"), "true");
    assert.equal(await arrow(page), "h5f7", "arrow shows Qxf7#");
    assert.match(await page.textContent("#top-move-status"), /Top move: Qxf7 \(M1, depth \d+\)/);

    // Navigation recomputes for the new position; works with the eval bar switched off.
    await page.uncheck("#eval-toggle");
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press("ArrowLeft");
    assert.equal(await page.evaluate(() => window.SFReviewHooks.state().ply), 5, "stepped back to Black's move");
    await finalTop(page);
    const black = await page.evaluate(() => window.SFReviewHooks.state().topLine);
    assert.ok(black.move && black.move !== "h5f7" && (await arrow(page)) === black.move.slice(0, 4), "arrow follows the shown position");
    assert.equal(await page.isHidden("#eval-readout") || await page.evaluate(() => document.querySelector("#eval-readout").classList.contains("off")), true, "eval bar stays off");

    // Keyboard shortcut hides it; preference persists across reloads.
    await page.keyboard.press("t");
    assert.equal(await arrow(page), null);
    assert.equal(await page.isHidden("#top-move-status"), true);
    await page.keyboard.press("t");
    await page.reload();
    await page.waitForFunction(() => window.SFReviewHooks && window.SFReviewHooks.state().moveCount > 0, null, { timeout: 30000 }).catch(() => {});
    assert.equal(await page.getAttribute("#top-move", "aria-pressed"), "true", "preference persists");
    assert.deepEqual(errors, []);
    console.log("PASS top move: default off, Qxf7# arrow + line, follows navigation with eval bar off, T shortcut, persisted preference");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
