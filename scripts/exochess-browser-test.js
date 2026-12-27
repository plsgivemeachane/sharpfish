// ExoChess play page: every trick and spell is visible, explains how to unlock
// it, and can be played from the Exotic moves card.
//   node scripts/exochess-browser-test.js <playwright tools dir> <page url> [screenshot dir]
"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require(path.resolve(process.argv[2], "node_modules/playwright"));
const url = process.argv[3], shots = process.argv[4];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (viewport, tokens) => {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(n => { localStorage.setItem("sharpfish-llm-tokens", n); localStorage.setItem("sharpfish-sound", "0"); }, String(tokens));
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(String(e)));
    await page.goto(url);
    await page.waitForFunction(() => typeof pos === "object" && pos && !pos.pending && document.querySelector(".power .power-state").textContent);
    return page;
  };
  const shot = (page, name) => shots && page.screenshot({ path: path.join(shots, name + ".png"), fullPage: true });
  // Load a position directly: the page has no FEN input.
  const load = (page, fen, tokens) => page.evaluate(([fen, tokens]) => {
    const s = LLMRules.parse(fen, { w: tokens, b: 0 });
    game.token++; game.moves = []; game.san = []; game.llmStates = [s];
    pos = positionOf(s); game.boards = [snapshot(pos, null)]; game.repKeys = [pos.repKey];
    cancelPower(); selected = null; render();
  }, [fen, tokens]);
  const detail = page => page.locator("#llm-detail").innerText();
  try {
    const page = await open({ width: 1440, height: 1000 }, 10);
    // Everything is on the page without opening or hovering anything.
    assert.equal(await page.locator(".power:visible").count(), 17);
    for (const state of await page.locator(".power-state").allInnerTexts()) assert.ok(state.trim());
    assert.match(await detail(page), /Tap any move below/);
    await shot(page, "start");

    // Locked: pressing it says what to do.
    await page.click('.power[data-kind="evolve"]');
    assert.match(await detail(page), /To unlock: Lose a pawn or your queen first, or Self-Capture one/);
    await shot(page, "locked");

    // Ready: the pieces glow, then their targets, then the move is played.
    await page.click('.power[data-kind="knook"]');
    assert.equal(await page.locator(".sq.power-src").count(), 2);
    await shot(page, "armed");
    await page.click('.sq[data-sq="a1"]');
    assert.equal(await page.locator(".sq.dest").count(), 1);
    // Switching to a piece that can't do it returns to ordinary chess.
    await page.click('.sq[data-sq="e2"]');
    assert.ok(await page.locator('.sq.dest[data-sq="e4"]').count());
    assert.match(await detail(page), /this pawn can also use/);
    assert.ok(await page.locator('.sq.token[data-sq="d3"] .tok-cost').innerText());
    await shot(page, "piece");
    await page.click('.chip[data-kind="air"]');
    assert.equal(await page.locator(".sq.dest").count(), 2);
    await page.click('.sq[data-sq="d3"]');
    await page.waitForFunction(() => game.moves[0] === "e2d3!air");
    await page.waitForFunction(() => game.moves.length === 2 && !pos.pending, null, { timeout: 30000 });
    assert.equal(await page.locator("#llm-count-w").innerText(), "9");

    // Skip Turn explains itself first and only then spends the token.
    await page.click('.power[data-kind="pass"]');
    assert.equal(await page.evaluate(() => game.moves.length), 2);
    await page.click('[data-act="pass"]');
    await page.waitForFunction(() => game.moves[2] === "0000");
    // Reading a card while the bot thinks survives its reply.
    await page.click('.power[data-kind="jet"]');
    await page.waitForFunction(() => game.moves.length === 4 && !pos.pending, null, { timeout: 30000 });
    assert.match(await detail(page), /Private Jet/);

    // Piece-making spells, with a piece picker.
    await page.evaluate(() => newGame("w")); await page.waitForFunction(() => pos && !pos.pending);
    await load(page, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBNR w KQkq - 0 1", 10);
    await page.click('.power[data-kind="drop"]');
    await page.click('[data-piece="P"]');
    await shot(page, "drop");
    await page.click('.sq[data-sq="e5"]');
    await page.waitForFunction(() => game.moves[0] === "P@e5");
    // Escape closes the explanation.
    await page.keyboard.press("Escape");
    assert.match(await detail(page), /Tap any move below/);

    const broke = await open({ width: 1440, height: 1000 }, 0);
    assert.match(await detail(broke), /no tokens left/);
    assert.equal(await broke.locator(".power.locked").count(), 17);

    for (const width of [320, 390]) {
      const phone = await open({ width, height: 844 }, 3);
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no overflow at " + width);
      await phone.locator('.power[data-kind="hop"]').click();
      await phone.waitForTimeout(700);
      assert.ok(await phone.evaluate(() => boardEl.getBoundingClientRect().top >= -1), "board comes back into view");
      await shot(phone, "phone-" + width);
    }
    assert.deepEqual(errors, []);
    console.log("exochess page ok");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
