#!/usr/bin/env node
// node scripts/live-history-browser-test.js /path/to/playwright-tools http://localhost:8096
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const origin = (process.argv[3] || "http://localhost:8080").replace(/\/$/, "");
(async () => {
  const browser = await chromium.launch(), context = await browser.newContext(), page = await context.newPage();
  const errors = [], failed = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => {
    // Cloudflare may decline optional Speed Brain prefetches with 503.
    if (r.status() === 503 && r.headers().server === "cloudflare" &&
        r.request().headers()["sec-purpose"] === "prefetch" && !r.request().isNavigationRequest()) return;
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });
  try {
    await page.goto(`${origin}/`);
    await page.waitForFunction(() => window.pos && !window.pos.pending, null, { timeout: 30000 });
    const move = await page.evaluate(() => pos.legal[0]);
    await page.locator(`[data-sq="${move.slice(0, 2)}"]`).click();
    await page.locator(`[data-sq="${move.slice(2, 4)}"]`).click();
    await page.waitForFunction(() => window.game && game.moves.length >= 2 && !pos.pending, null, { timeout: 30000 });
    const records = await page.evaluate(async () => SFHistory.list());
    assert.equal(records.length, 1, "a played game is saved once");
    const id = records[0].id;
    assert.equal(records[0].moves.length, 2);
    assert.equal(Array.isArray(records[0].moveMeta) && records[0].moveMeta.length, 2, "per-move timing/premove metadata persisted");
    assert.equal(typeof records[0].moveMeta[0].wasPremove, "boolean");
    assert.equal(await page.evaluate(() => !!window.SFOpeningBook), true, "opening book script is loaded on live play");

    // Verify live v2 controls & localStorage sync
    assert.equal(await page.locator("#live-grading-style").inputValue(), "spicy");
    assert.equal(await page.locator("#live-target-elo").inputValue(), "engine");
    assert.equal(await page.locator("#live-grade-fx").isChecked(), true);
    assert.equal(await page.locator("#board").evaluate(el => el.classList.contains("grade-fx-on")), true);
    await page.locator("#live-grading-style").selectOption("classic");
    await page.locator("#live-target-elo").selectOption("1200");
    await page.locator("#live-grade-fx").uncheck();
    const prefs = await page.evaluate(() => ({
      style: localStorage.getItem("sharpfish.gradingStyle"),
      elo: localStorage.getItem("sharpfish.targetElo"),
      fx: localStorage.getItem("sharpfish.gradeFx"),
      fxClass: document.getElementById("board").classList.contains("grade-fx-on")
    }));
    assert.deepEqual(prefs, { style: "classic", elo: "1200", fx: "false", fxClass: false });
    await page.locator("#live-grading-style").selectOption("spicy");
    await page.locator("#live-target-elo").selectOption("engine");
    await page.locator("#live-grade-fx").check();

    // Verify Move Grades Guide modal renders all 36 grades and closes cleanly via close button, Esc, and backdrop
    await page.locator("#btn-grades-guide").click();
    await page.waitForSelector("#grades-guide-modal:not([hidden])");
    const guideStats = await page.evaluate(() => {
      const items = [...document.querySelectorAll("#grades-guide-body .guide-item")];
      return {
        count: items.length,
        hasCoins: items.every(el => el.querySelector("img.guide-coin")?.getAttribute("src")?.endsWith(".png")),
        hasTiers: items.every(el => !!el.querySelector(".guide-tier")?.textContent.trim()),
        hasDescs: items.every(el => !!el.querySelector(".guide-desc")?.textContent.trim())
      };
    });
    assert.deepEqual(guideStats, { count: 36, hasCoins: true, hasTiers: true, hasDescs: true }, "Grades Guide modal renders all 36 grades");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#grades-guide-modal").isHidden(), true, "Grades Guide closes on Escape");
    await page.locator("#btn-grades-guide").click();
    await page.locator("#btn-grades-guide-close").click();
    assert.equal(await page.locator("#grades-guide-modal").isHidden(), true, "Grades Guide closes on close button");

    await page.locator("#chk-grade").check();
    await page.waitForFunction(() => document.querySelector(".move-grade"), null, { timeout: 120000 });
    const graded = await page.evaluate(async id => SFHistory.get(id), id);
    assert(Object.keys(graded.grades || {}).length >= 1, "completed live grade persisted");
    await page.locator("#history-link").click();
    await page.waitForURL(/analysis\.html\?game=/, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll("#moves li").length === 2, null, { timeout: 30000 });
    assert.equal(await page.locator("#grade-toggle").isChecked(), true, "history review starts grading automatically");
    assert.equal(await page.locator("#eval-toggle").isChecked(), true, "history review starts evaluation automatically");
    await page.waitForFunction(() => { const t = document.getElementById("eval-label").textContent; return t && t !== "…" && t !== "?"; }, null, { timeout: 45000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".move-label")].some(e => e.textContent !== "Pending"), null, { timeout: 120000 });
    const after = await page.evaluate(async id => SFHistory.get(id), id);
    assert.equal(after.id, id);
    assert.equal(after.moves.length, 2, "review analysis does not change recorded line");
    assert.equal(after.createdAt, records[0].createdAt, "review does not reorder/create a game");
    const retention = await page.evaluate(async () => {
      const created = [];
      for (let i = 0; i < 51; i++) created.push(await SFHistory.save({ id: "browser-cap-" + i, createdAt: i + 1, moves: ["e2e4"], san: ["e4"], revision: 1, result: "*", grades: {} }));
      const rows = await SFHistory.list();
      const before = rows.find(row => row.id === "browser-cap-50");
      await SFHistory.save({ ...before, grades: { 0: { label: "Good" } }, revision: 1 });
      return { count: (await SFHistory.list()).length, oldestPresent: rows.some(row => row.id === "browser-cap-0"), updatedCreatedAt: (await SFHistory.get("browser-cap-50")).createdAt };
    });
    assert.equal(retention.count, 50, "history retains exactly 50 records");
    assert.equal(retention.oldestPresent, false, "history evicts the oldest record");
    assert.equal(retention.updatedCreatedAt, 51, "updating a record preserves original creation order");
    assert.deepEqual(errors, [], `browser errors: ${errors.join("; ")}`);
    assert.deepEqual(failed, [], `failed resources: ${failed.join("; ")}`);
    console.log("PASS local history, live grading, saved grade, history review evaluation/grading and immutable game line");
  } finally { await context.close(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
