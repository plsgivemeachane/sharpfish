#!/usr/bin/env node
// node scripts/analysis-browser-test.js /path/to/playwright-tools http://localhost:8096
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
    await page.goto(`${origin}/analysis.html`);
    await page.locator("#pgn-input").fill('[Event "<unsafe>"]\n[White "Browser"]\n[Black "Test"]\n\n1. e4 e5');
    await page.locator("#analyze").click();
    await page.waitForFunction(() => document.querySelectorAll("#moves li").length === 2, null, { timeout: 30000 });
    assert.equal(await page.locator("#history-list li").count(), 1);
    assert.equal(await page.locator("body").locator("text=<unsafe>").count(), 0, "metadata must be text-safe");
    // Supported games start with grading, special probes, Spicy style, Engine Elo, FX, and evaluation on.
    assert.equal(await page.locator("#grade-toggle").isChecked(), true, "grading starts on");
    assert.equal(await page.locator("#eval-toggle").isChecked(), true, "evaluation starts on");
    assert.equal(await page.locator("#special-toggle").isChecked(), true, "special move probes start on");
    assert.equal(await page.locator("#grading-style").inputValue(), "spicy", "default grading style is spicy");
    assert.equal(await page.locator("#target-elo").inputValue(), "engine", "default target Elo is engine");
    assert.equal(await page.locator("#grade-fx-toggle").isChecked(), true, "Board Micro-FX starts on");
    assert.equal(await page.locator("#board").evaluate(e => e.classList.contains("grade-fx-on")), true, "board has grade-fx-on class");

    await page.waitForFunction(() => { const t = document.getElementById("eval-label").textContent, d = document.getElementById("eval-detail").textContent; return t && t !== "…" && t !== "?" && d && !d.endsWith("…"); }, null, { timeout: 45000 });
    await page.waitForFunction(() => { const es = [...document.querySelectorAll(".move-label")]; return es.length === 2 && es.every(e => e.textContent !== "Pending" && e.textContent !== "—"); }, null, { timeout: 120000 });
    await page.waitForFunction(() => !window.SFReviewHooks.state().grading, null, { timeout: 15000 });
    assert.notEqual(await page.locator(".move-label").first().innerText(), "Pending");

    // Zero-reanalysis instant re-grading on style & target Elo switches
    await page.locator("#grading-style").selectOption("classic");
    assert.equal(await page.evaluate(() => localStorage.getItem("sharpfish.gradingStyle")), "classic");
    assert.equal(await page.evaluate(() => window.SFReviewHooks.state().grading), false, "switching grading style must not restart Stockfish");
    await page.locator("#target-elo").selectOption("1200");
    assert.equal(await page.evaluate(() => localStorage.getItem("sharpfish.targetElo")), "1200");
    assert.equal(await page.evaluate(() => window.SFReviewHooks.state().grading), false, "switching target Elo must not restart Stockfish");
    await page.locator("#grading-style").selectOption("spicy");
    await page.locator("#target-elo").selectOption("engine");

    // Board Micro-FX toggle persists and updates board class
    await page.locator("#grade-fx-toggle").uncheck();
    assert.equal(await page.evaluate(() => localStorage.getItem("sharpfish.gradeFx")), "0");
    assert.equal(await page.locator("#board").evaluate(e => e.classList.contains("grade-fx-on")), false);
    await page.locator("#grade-fx-toggle").check();
    assert.equal(await page.locator("#board").evaluate(e => e.classList.contains("grade-fx-on")), true);

    await page.locator("#grade-toggle").uncheck();
    assert.equal(await page.locator(".move-label").evaluateAll(es => es.every(e => e.textContent === "—")), true, "disabled grading hides labels");
    await page.locator("#grade-toggle").check();
    assert.equal(await page.locator("#cancel").isEnabled(), false, "completed cached grades need no running job");
    await page.locator("#next").click();
    assert.match(await page.locator("#position-label").innerText(), /Position 1/);

    // Move Grades Guide modal: opens from button & detail grade chip, filters, searches, and closes on Esc
    await page.locator("#grades-guide-btn").click();
    assert.equal(await page.locator("#grades-guide-modal").isVisible(), true, "grades guide modal opens");
    assert.equal(await page.locator("#guide-body .guide-card").count(), 36, "all 36 grades are rendered dynamically");
    await page.locator('.guide-filter[data-style="classic"]').click();
    const classicCount = await page.locator("#guide-body .guide-card").count();
    assert(classicCount > 0 && classicCount < 36, "classic style filter narrows grade cards");
    await page.locator('.guide-filter[data-style="all"]').click();
    await page.locator("#guide-search").fill("blorn");
    assert.equal(await page.locator('#guide-body .guide-card[data-grade-key="blorn"]').count(), 1, "search finds Blorn");
    assert.equal(await page.locator('#guide-body .guide-card[data-grade-key="double_blorn"]').count(), 1, "search finds Double Blorn");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#grades-guide-modal").isHidden(), true, "Escape closes grades guide");

    // Clicking the grade badge chip in the detail card opens the modal highlighted to that exact grade
    const detailChip = page.locator("#move-detail .detail-grade-btn");
    assert.equal(await detailChip.count(), 1, "rich coaching card has clickable grade badge button");
    const chipKey = await detailChip.getAttribute("data-grade-key");
    await detailChip.click();
    assert.equal(await page.locator("#grades-guide-modal").isVisible(), true);
    assert.equal(await page.locator(`#guide-body .guide-card.highlighted[data-grade-key="${chipKey}"]`).count(), 1, "modal highlights the selected move grade");
    await page.locator("#guide-modal-close").click();
    assert.equal(await page.locator("#grades-guide-modal").isHidden(), true);

    assert.equal(await page.locator("#eval-toggle").isChecked(), true);
    await page.locator("#eval-toggle").uncheck();
    assert.equal(await page.locator("#evalbar").evaluate(e => e.classList.contains("off")), true, "evaluation can be turned off");
    assert.equal(await page.locator("#eval-readout").evaluate(e => e.classList.contains("off")), true, "score readout hides with evaluation");
    await page.setViewportSize({ width: 320, height: 800 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator("#pgn-input").fill("1. e4 e5 2. NotAMove *");
    await page.locator("#analyze").click();
    await page.waitForFunction(() => document.getElementById("error").textContent.length > 0, null, { timeout: 30000 });
    assert.equal(await page.locator("#history-list li").count(), 1);
    assert.deepEqual(errors, [], `browser errors: ${errors.join("; ")}`);
    assert.deepEqual(failed, [], `failed resources: ${failed.join("; ")}`);
    console.log("PASS PGN import, XSS-safe metadata, v2 controls, zero-reanalysis style/Elo switches, Grades Guide modal, evaluation/grading toggles, replay, malformed PGN and mobile layout");
  } finally { await context.close(); await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
