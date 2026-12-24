#!/usr/bin/env node
// node scripts/delete-move-browser-test.js /path/to/playwright-tools http://localhost:8096/variants/classic [screenshot-dir]
// Deleting a move with everything after it: right-click menu, keyboard, long
// press, Undo, and that the saved game keeps every move.
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const origin = (process.argv[3] || "http://localhost:8096/variants/classic").replace(/\/$/, "");
const shots = process.argv[4] || null;

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true });
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(e.message));
    const menu = page.locator("#move-menu"), undo = page.locator("#moves-undo");
    const mains = () => page.locator("#moves li.move-cell[data-ply]").evaluateAll(els => els.filter(e => Number(e.dataset.ply) > 0).length);
    const main = ply => page.locator(`#moves li.move-cell[data-ply="${ply}"]`);
    const vars = () => page.locator("#moves .var-move").count();
    const state = () => page.evaluate(() => SFReviewHooks.state());
    const click = sq => page.locator(`#board .sq[data-sq="${sq}"]`).click();
    const ready = () => page.waitForFunction(() => document.getElementById("board").classList.contains("interactive-ready"));
    const play = async (from, to) => {
      const n = await vars();
      await ready(); await click(from); await click(to);
      await page.waitForFunction(n => document.querySelectorAll("#moves .var-move").length === n + 1, n);
    };

    await page.goto(origin + "/analysis.html");
    await page.locator("#pgn-input").fill('[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 d6 4. Ng5 Qd7 1-0');
    await page.locator("#analyze").click();
    await main(8).waitFor();
    const url = page.url();

    // Branches: 2. Nc3 Nf6 replaces 2. Nf3; 4. d3 replaces 4. Ng5.
    await main(2).click();
    await play("b1", "c3"); await play("g8", "f6"); await play("g1", "f3");
    await main(6).click();
    await play("d2", "d3");
    assert.equal(await vars(), 4);

    // Right-click one branch move: it and what follows go, the rest stays.
    await page.locator("#moves .var-move").nth(1).click({ button: "right" });
    assert.match(await menu.textContent(), /2… Nf6/);
    assert.equal(await menu.getByRole("menuitem").count(), 2);
    if (shots) await page.screenshot({ path: path.join(shots, "move-menu.png") });
    await menu.getByRole("menuitem", { name: /Delete from here/ }).click();
    assert.equal(await vars(), 2);
    assert.match(await undo.textContent(), /Deleted 2… Nf6 and the move after it\./);
    await undo.getByRole("button").click();
    assert.equal(await vars(), 4);
    assert.equal(await undo.isVisible(), false);

    // "Delete whole variation" from its last move.
    await page.locator("#moves .var-move").nth(2).click({ button: "right" });
    await menu.getByRole("menuitem", { name: "Delete whole variation" }).click();
    assert.equal(await vars(), 1);
    await page.keyboard.press("Control+z");
    assert.equal(await vars(), 4);

    // Main line: 3. Bc4 and later go, with the branch hanging off a deleted move.
    await main(8).click();
    await main(5).click({ button: "right" });
    assert.match(await menu.textContent(), /3\. Bc4.*\+ 3 after/);
    await menu.getByRole("menuitem").first().click();
    assert.equal(await mains(), 4); assert.equal(await vars(), 3);
    assert.equal((await state()).ply, 4, "the board steps back to the last remaining move");
    assert.match(await undo.textContent(), /Your saved game keeps every move/);
    // The board shows 2... Nc6: every piece White and Black moved later is back home.
    await page.waitForFunction(() => {
      const has = sq => [...document.querySelectorAll(`#board .sq[data-sq="${sq}"] .piece`)].some(p => !p.classList.contains("captured"));
      return has("f1") && has("f3") && has("d8") && has("d7") && !has("c4") && !has("g5") && !has("d6");
    }, null, { timeout: 5000 });
    await page.waitForTimeout(400);
    if (shots) await page.screenshot({ path: path.join(shots, "move-deleted.png") });
    // Analysis and play carry on from the shortened game.
    await page.waitForFunction(() => document.querySelectorAll("#moves li.move-cell .move-grade, #moves li.move-cell img, #moves li.move-cell svg").length >= 4, null, { timeout: 60000 });
    await page.keyboard.press("Control+z");
    assert.equal(await mains(), 8); assert.equal(await vars(), 4);
    assert.equal((await state()).ply, 8);

    // The Delete key removes the current move; a new move retires Undo.
    await main(4).click();
    await page.keyboard.press("Delete");
    assert.equal(await mains(), 3); assert.equal(await vars(), 3);
    await play("b8", "a6");
    assert.equal(await undo.isVisible(), false, "Undo ends at the next change");
    await page.keyboard.press("Control+z");
    assert.equal(await mains(), 3);

    // Delete the first move, down to an empty board, then undo.
    await main(1).click({ button: "right" });
    await menu.getByRole("menuitem").first().click();
    assert.equal(await mains(), 0); assert.equal((await state()).ply, 0);
    await undo.getByRole("button").click();
    assert.equal(await mains(), 3);

    // The menu closes with Escape and an outside click, and changes nothing.
    await main(2).click({ button: "right" });
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape");
    assert.equal(await menu.isVisible(), false);
    await main(2).click({ button: "right" });
    await page.locator("#position-label").click({ force: true });
    assert.equal(await menu.isVisible(), false);
    assert.equal(await mains(), 3);

    // Long press opens it on touch screens, without also selecting the move.
    const before = (await state()).ply;
    const box = await main(1).boundingBox();
    const cdp = await context.newCDPSession(page);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await menu.waitFor({ state: "visible" });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(300);
    assert(await menu.isVisible(), "the menu survives lifting the finger");
    assert.equal((await state()).ply, before);
    await page.keyboard.press("Escape");

    // The saved game is untouched.
    await page.goto(url);
    await main(8).waitFor();
    assert.equal(await mains(), 8);
    assert.deepEqual(errors, []);
    console.log("PASS delete move, right-click menu, long press and undo");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
