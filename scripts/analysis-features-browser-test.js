#!/usr/bin/env node
// node scripts/analysis-features-browser-test.js /path/to/playwright-tools http://localhost:8080
// Covers:
// 1. Playable analysis board from the start (both sides), pickup/drag ghost animation, same colors as play page
// 2. 2-column move list (White | Black side-by-side)
// 3. Multiple branching & nested sub-variations (never deletes sibling/sub-moves)
// 4. "From position" interactive board editor + FEN sync + validation + custom play
// 5. Dedicated Move Guide Book page (guide.html): all 36 moves, verified mini-board examples, replay & Open-in-Analysis
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const origin = (process.argv[3] || "http://localhost:8080").replace(/\/$/, "");

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "no-preference" });
  const page = await context.newPage();
  const errors = [], failed = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("response", r => { if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`); });

  try {
    // ------------------------------------------------------------ 1. Compare play page & analysis page board colors
    await page.goto(`${origin}/`);
    await page.waitForSelector("#board .sq");
    const playTokens = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return ["--sq-light", "--sq-dark", "--last-move", "--selected", "--dot", "--dot-hover"].map(k => s.getPropertyValue(k).trim());
    });

    await page.goto(`${origin}/analysis.html`);
    await page.waitForFunction(() => document.getElementById("board").classList.contains("interactive-ready"));
    const analysisTokens = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return ["--sq-light", "--sq-dark", "--last-move", "--selected", "--dot", "--dot-hover"].map(k => s.getPropertyValue(k).trim());
    });
    assert.deepEqual(analysisTokens, playTokens, "analysis board colors match play page tokens exactly");

    // ------------------------------------------------------------ 2. Playable from start (both sides) + Pickup/drag ghost
    const box = sq => page.locator(`#board .sq[data-sq="${sq}"]`).boundingBox();
    const click = sq => page.locator(`#board .sq[data-sq="${sq}"]`).click();

    const e2 = await box("e2"), e4 = await box("e4");
    await page.mouse.move(e2.x + e2.width / 2, e2.y + e2.height / 2);
    await page.mouse.down();
    assert.equal(await page.locator("img.ghost").count(), 1, "picking up piece spawns drag ghost");
    assert.equal(await page.evaluate(() => document.body.classList.contains("grabbing")), true, "grabbing cursor active");
    assert.equal(await page.locator('#board .sq[data-sq="e2"] .piece.dragging').count(), 1, "source piece dimmed while dragging");
    await page.mouse.move(e4.x + e4.width / 2, e4.y + e4.height / 2, { steps: 5 });
    assert.equal(await page.locator('#board .sq[data-sq="e4"].drag-over').count(), 1, "hovered target square gets drag-over highlight");
    await page.mouse.up();
    assert.equal(await page.locator("img.ghost").count(), 0, "ghost removed on drop");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().moveCount), 1, "1. e4 played from start");

    // Play Black's move (1... e5) via click-click!
    await click("e7");
    assert.equal(await page.locator("#board .sq.var-selected").count(), 1);
    await click("e5");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().moveCount), 2, "1... e5 played for Black");

    // Second click deselects
    await click("g1");
    assert.equal(await page.locator("#board .sq.var-selected").count(), 1);
    await click("g1");
    assert.equal(await page.locator("#board .sq.var-selected").count(), 0, "second click deselects piece");

    // Play 2. Nf3
    await click("g1"); await click("f3");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().moveCount), 3);

    // Up / Down arrow keys jump to first position / last move
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().ply), 0, "ArrowUp returns to first position");
    await page.keyboard.press("ArrowDown");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().ply), 3, "ArrowDown jumps to last move");

    // ------------------------------------------------------------ 3. 2-column move list verification
    assert.equal(await page.locator("#moves-col-head").isVisible(), true, "White | Black column header visible");
    const cells = await page.locator("#moves li[data-ply]").evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect();
      return { ply: Number(el.dataset.ply), x: r.x, y: r.y, text: el.textContent };
    }));
    assert.equal(cells.length, 3);
    assert(Math.abs(cells[0].y - cells[1].y) < 2, "White move 1 and Black move 1 sit on the same row");
    assert(cells[1].x > cells[0].x + 40, "Black move sits in column 2 to the right of White");
    assert(cells[2].y > cells[0].y + 10 && Math.abs(cells[2].x - cells[0].x) < 1, "White move 2 sits below White move 1 in column 1");

    // ------------------------------------------------------------ 4. Multiple branching & nested sub-variations
    // Go back to ply 2 (after 1. e4 e5) and play Branch 1: 2. d4 exd4 3. Qxd4
    await page.locator('#moves li[data-ply="2"]').click();
    await click("d2"); await click("d4");
    await click("e5"); await click("d4");
    await click("d1"); await click("d4");
    let st = await page.evaluate(() => SFReviewHooks.state());
    assert.equal(st.branchCount, 1);
    assert.equal(st.moveCount, 3, "main line 2. Nf3 preserved");

    // Go back to 2. d4 inside Branch 1 and play nested sub-branch: 2... d6
    await page.locator('#moves .var-move', { hasText: "d4" }).first().click();
    await click("d7"); await click("d6");
    st = await page.evaluate(() => SFReviewHooks.state());
    assert.equal(st.branchCount, 2, "nested sub-branch added without deleting 2...exd4 3.Qxd4");
    assert.equal(await page.locator("#moves .variation-sub-branches .var-move", { hasText: "d6" }).count(), 1, "nested sub-branch rendered");
    assert.equal(await page.locator("#moves .var-move", { hasText: "Qxd4" }).count(), 1, "original continuation Qxd4 preserved");

    // Go back to ply 2 on main line and play sibling Branch 2: 2. Bc4
    await page.locator('#moves li[data-ply="2"]').click();
    await click("f1"); await click("c4");
    st = await page.evaluate(() => SFReviewHooks.state());
    assert.equal(st.branchCount, 3, "sibling branch 2. Bc4 added alongside Branch 1 and its sub-branch");
    assert.equal(await page.locator("#moves .var-move", { hasText: "Bc4" }).count(), 1);
    assert.equal(await page.locator("#moves .var-move", { hasText: "Qxd4" }).count(), 1);
    assert.equal(await page.locator("#moves .var-move", { hasText: "d6" }).count(), 1);

    // Delete ONLY the nested sub-branch 2...d6
    await page.locator("#moves .variation-sub-branches .var-clear").click();
    st = await page.evaluate(() => SFReviewHooks.state());
    assert.equal(st.branchCount, 2, "deleting one sub-branch keeps sibling & parent branches intact");
    assert.equal(await page.locator("#moves .var-move", { hasText: "Qxd4" }).count(), 1);
    assert.equal(await page.locator("#moves .var-move", { hasText: "Bc4" }).count(), 1);

    // ------------------------------------------------------------ 5. "From position" Board Editor
    await page.locator("#setup-position").click();
    assert.equal(await page.locator("#position-editor").isVisible(), true, "board editor opens");
    assert.equal(await page.locator("#board.editor-active").count(), 1);
    await page.locator("#editor-clear").click();
    assert.equal(await page.locator("#editor-apply").isDisabled(), true, "empty board rejected");
    assert.equal(await page.locator("#editor-error").isVisible(), true, "validation error shown");

    // Place kings + pawn using palette click
    await page.locator('#position-editor .palette-btn[data-tool="K"]').click();
    await click("c1");
    await page.locator('#position-editor .palette-btn[data-tool="k"]').click();
    await click("a1");
    await page.locator('#position-editor .palette-btn[data-tool="P"]').click();
    await click("g7");
    assert.equal(await page.locator("#editor-apply").isDisabled(), false, "valid custom position enabled");
    assert.equal(await page.locator("#editor-fen").inputValue(), "8/6P1/8/8/8/8/8/k1K5 w - - 0 1");

    // Apply custom position & play underpromotion g7-g8=R
    await page.locator("#editor-apply").click();
    assert.equal(await page.locator("#position-editor").isHidden(), true, "editor closes on apply");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().startFen), "8/6P1/8/8/8/8/8/k1K5 w - - 0 1");
    await click("g7"); await click("g8");
    await page.locator('.puzzle-promo-btn[aria-label="Promote to rook"]').click();
    assert.equal(await page.locator('#moves li[data-ply="1"]').textContent().then(t => t.includes("g8=R")), true, "underpromotion played from custom position");

    // Editor warns cleanly on Stockfish-unsupported piece counts (e.g. 3 Queens + 8 pawns) & still plays without hanging
    await page.locator("#setup-position").click();
    await page.locator("#editor-fen").fill("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNQQKQNR w KQkq - 0 1");
    assert.equal(await page.locator("#editor-warning").isVisible(), true, "Stockfish piece-count warning shown in editor");
    assert.match(await page.locator("#editor-apply").textContent(), /no engine/i);
    await page.locator("#editor-apply").click();
    assert.equal(await page.locator("#evalbar").evaluate(e => e.classList.contains("off")), true, "eval bar cleanly hidden instead of hanging");
    await click("f2"); await click("f4");
    assert.equal(await page.evaluate(() => SFReviewHooks.state().moveCount), 1, "custom non-Stockfish board remains playable");
    assert.notEqual(await page.locator('#moves li[data-ply="1"] .move-label').textContent(), "Pending", "moves never stick on Pending");

    // ------------------------------------------------------------ 6. Dedicated Move Guide Book page (guide.html)
    await page.locator("#header-guide-btn").click();
    await page.waitForURL(/\/guide\.html$/);
    await page.waitForSelector(".entry-card");
    assert.equal(await page.locator(".entry-card").count(), 36, "Guide Book displays all 36 moves");
    assert.equal(await page.locator(".entry-card .mini-board").count(), 36, "every single move grade has a verified mini-board example");
    assert.equal(await page.locator(".entry-card .acquire-text").count(), 36, "every single move grade has How to acquire rules");

    // Step through Before -> Play on Galaxy Brain card
    const gbCard = page.locator('#grade-galaxy_brain');
    assert.equal(await gbCard.locator(".mini-badge").count(), 1, "target move badge shown on destination square");
    await gbCard.locator(".example-controls button", { hasText: "Before" }).click();
    assert.equal(await gbCard.locator(".mini-badge").count(), 0, "Before hides target badge");
    await gbCard.locator(".example-controls button", { hasText: "Play" }).click();
    assert.equal(await gbCard.locator(".mini-badge").count(), 1, "Play replays move and restores badge");

    // Search filter
    await page.locator("#guide-search").fill("Underpromotion");
    assert.equal(await page.locator(".entry-card").count(), 1, "search filters down to Underpromotion");
    await page.locator(".entry-card a", { hasText: "Open in Analysis" }).click();
    await page.waitForURL(/\/analysis\.html\?fen=/);
    await page.waitForSelector('#moves li[data-ply="1"]');
    assert.match(await page.locator('#moves li[data-ply="1"]').textContent(), /g8=R/, "Open in Analysis loads exact verified example");

    assert.deepEqual(errors, [], `no page errors: ${errors.join("; ")}`);
    assert.deepEqual(failed, [], `no failed requests: ${failed.join("; ")}`);
    console.log("PASS analysis features: playable start + drag ghost + same colors, 2-column moves, multi-branch tree, From position editor, and 36-move Guide Book page");
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
