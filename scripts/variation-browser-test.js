#!/usr/bin/env node
// node scripts/variation-browser-test.js /path/to/playwright-tools http://localhost:8096/variants/classic [screenshot-dir]
// Interactive analysis: moving a piece on the review board branches a graded
// variation beside the move list without changing the saved game, and clicking
// a recorded move returns to the main line. Also checks the material display.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const origin = (process.argv[3] || "http://localhost:8096/variants/classic").replace(/\/$/, "");
const shots = process.argv[4] || null;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  try {
    await page.goto(origin + "/analysis.html");
    await page.locator("#pgn-input").fill("1. e4 e5 2. Nf3 Nc6 3. Bc4 d6 4. Ng5 Qd7 *");
    await page.locator("#analyze").click();
    await page.waitForFunction(() => document.querySelectorAll("#moves li[data-ply]").length >= 8 || document.querySelectorAll("#moves li").length >= 8, null, { timeout: 30000 });
    const state = () => page.evaluate(() => SFReviewHooks.state());
    const click = sq => page.locator(`#board .sq[data-sq="${sq}"]`).click();

    // Go to the position after 3...d6 and play 4. Bxf7+ instead of Ng5.
    await page.evaluate(() => { const b = document.getElementById("first"); b.click(); });
    for (let i = 0; i < 6; i++) await page.locator("#next").click();
    assert.equal((await state()).ply, 6);
    await page.waitForFunction(() => document.getElementById("board").classList.contains("interactive-ready"));
    await click("c4");
    assert.equal(await page.locator("#board .sq.var-selected").count(), 1, "selected square marked");
    assert(await page.locator("#board .sq.var-legal").count() >= 3, "legal targets marked");
    await click("f7");
    await page.waitForFunction(() => { const v = SFReviewHooks.state().variation; return v && v.moves.length === 1; });
    let s = await state();
    assert.equal(s.variation.branchPly, 6); assert.deepEqual(s.variation.moves, ["c4f7"]);
    assert.equal(s.variation.san[0], "Bxf7+"); assert(s.variation.active);
    assert.match(await page.locator("#position-label").textContent(), /Variation 1 \/ 1/);
    assert.equal(await page.locator("#board .sq[data-sq=f7] .piece").count() >= 1, true, "bishop on f7");

    // Black replies by dragging; the branch grows and both moves are graded.
    const box = sq => page.locator(`#board .sq[data-sq="${sq}"]`).boundingBox();
    const a = await box("e8"), b = await box("f7");
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction(() => SFReviewHooks.state().variation.moves.length === 2);
    await page.waitForFunction(() => SFReviewHooks.state().variation.grades.every(Boolean), null, { timeout: 60000 });
    s = await state();
    assert.equal(s.variation.san[1], "Kxf7");
    assert.equal(await page.locator("#moves .var-move").count(), 2, "branch listed in the move list");
    assert.equal(await page.locator("#moves .var-move .var-grade-icon").count(), 2, "branch moves graded");
    // Material: White gave a bishop for a pawn, so Black is +2.
    const topMat = await page.locator("#tag-top .tag-material .mat-diff").textContent();
    assert.equal(topMat, "+2", "black material lead shown");
    if (shots) await page.screenshot({ path: path.join(shots, "variation.png") });

    // Arrow keys walk the branch, then back to the branch point on the main line.
    await page.keyboard.press("ArrowLeft");
    assert.equal((await state()).variation.cursor, 1);
    await page.keyboard.press("ArrowLeft");
    s = await state();
    assert.equal(s.variation.active, false); assert.equal(s.ply, 6);
    await page.keyboard.press("ArrowRight"); // main line continues with the game move
    assert.equal((await state()).ply, 7);
    assert.equal((await state()).variation.active, false);

    // Clicking a branch move re-enters it; clicking a recorded move leaves it.
    await page.locator("#moves .var-move").nth(1).click();
    s = await state(); assert(s.variation.active); assert.equal(s.variation.cursor, 2);
    await page.locator("#moves li.move-row, #moves li").filter({ hasText: "Ng5" }).first().click();
    s = await state(); assert.equal(s.variation.active, false);
    // The saved game is unchanged.
    const sans = await page.evaluate(() => [...document.querySelectorAll("#moves li")].map(li => li.textContent).join(" "));
    assert.match(sans, /Ng5/); assert.match(sans, /Qd7/);

    // Replaying the game move from the branch point follows the main line.
    await page.evaluate(() => document.getElementById("first").click());
    for (let i = 0; i < 6; i++) await page.locator("#next").click();
    await click("f3"); await click("g5");
    s = await state(); assert.equal(s.ply, 7); assert.equal(s.variation.active, false, "game move stays on the main line");

    // Removing the branch.
    await page.locator("#moves .var-clear").click();
    assert.equal((await state()).variation, null);
    assert.deepEqual(errors, [], "no page errors");
    console.log("PASS interactive variations: click/drag branch, SAN, grading, material, keyboard and move-list navigation, main-line replay, clearing");
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
